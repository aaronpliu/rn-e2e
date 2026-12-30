/**
 * Chunked screen recording for long scenarios.
 *
 * Android's `screenrecord` is capped at 180s per clip, and Appium's own merge of
 * multiple chunks requires `ffmpeg` on the host. To support arbitrarily long
 * recordings we rotate chunks ourselves (stop + start a new clip before the cap),
 * keep every chunk, and then:
 *   - merge them into one mp4 with ffmpeg when it is available; or
 *   - keep the ordered chunk files + a playlist when ffmpeg is missing.
 *
 * Requires an Engine with optional `startVideo`/`stopVideo` methods.
 */
import { existsSync, mkdirSync, writeFileSync, statSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Engine, StepResult, VideoChunkInfo } from './types.ts';

export interface ChunkedRecorderOptions {
  /** Chunk length in seconds. Must stay below 180 (Android screenrecord cap). Default 150. */
  chunkSec?: number;
  /** Optional overall limit in seconds (0 = unlimited). Default 0. */
  timeLimitSec?: number;
}

export class ChunkedVideoRecorder {
  private engine: Engine;
  private basePath: string;
  private chunkSec: number;
  private timeLimitSec: number;
  private stopRequested = false;
  private loopPromise?: Promise<void>;
  private chunks: Array<{ path: string; startedAt: number; endedAt: number }> = [];
  private startEpoch = 0;

  constructor(engine: Engine, basePath: string, options: ChunkedRecorderOptions = {}) {
    this.engine = engine;
    this.basePath = basePath;
    this.chunkSec = Math.max(3, Math.min(150, options.chunkSec ?? 150));
    this.timeLimitSec = Math.max(0, options.timeLimitSec ?? 0);
  }

  get available(): boolean {
    return Boolean(this.engine.startVideo && this.engine.stopVideo);
  }

  /** Start recording chunks in the background. Returns the recording start epoch (ms). */
  async start(): Promise<number> {
    this.startEpoch = Date.now();
    if (!this.available) return this.startEpoch;
    mkdirSync(dirname(this.basePath), { recursive: true });
    this.loopPromise = this.loop();
    return this.startEpoch;
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
  }

  /** Wait for `ms`, waking early when stop is requested. */
  private async waitChunk(ms: number): Promise<void> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline && !this.stopRequested) {
      await this.sleep(Math.min(200, Math.max(0, deadline - Date.now())));
    }
  }

  private async loop(): Promise<void> {
    while (!this.stopRequested) {
      // Overall time limit (0 = unlimited)
      let chunkMs = this.chunkSec * 1000;
      if (this.timeLimitSec > 0) {
        const remaining = this.timeLimitSec * 1000 - (Date.now() - this.startEpoch);
        if (remaining <= 0) break;
        chunkMs = Math.min(chunkMs, remaining);
      }
      const index = this.chunks.length + 1;
      const path = `${this.basePath}-part${index}.mp4`;
      const startedAt = Date.now();
      try {
        await this.engine.startVideo!({ timeLimitSec: Math.ceil(chunkMs / 1000) + 5 });
      } catch {
        break; // recording unsupported/failed — do not break the scenario
      }
      await this.waitChunk(chunkMs);
      try {
        await this.engine.stopVideo!(path);
        this.chunks.push({ path, startedAt, endedAt: Date.now() });
      } catch {
        // save failure: skip this chunk
      }
      if (this.timeLimitSec > 0 && Date.now() - this.startEpoch >= this.timeLimitSec * 1000) break;
    }
  }

  /**
   * Stop recording and return the result. Merges chunks with ffmpeg when available;
   * otherwise returns the ordered chunk list (playlist) as the recording.
   */
  async stop(): Promise<{ video?: string; chunks: VideoChunkInfo[]; merged: boolean }> {
    this.stopRequested = true;
    await this.loopPromise;
    const chunkInfo: VideoChunkInfo[] = this.chunks.map((c) => ({
      path: c.path,
      startMs: c.startedAt - this.startEpoch,
      endMs: c.endedAt - this.startEpoch,
      durationMs: mp4DurationMs(c.path),
    }));
    if (chunkInfo.length === 0) return { chunks: [], merged: false };

    let video: string | undefined;
    let merged = false;
    if (chunkInfo.length === 1) {
      // Single clip: normalise the name to <scenario>.mp4 (as before chunking)
      const single = `${this.basePath}.mp4`;
      try {
        if (chunkInfo[0].path !== single) { renameSync(chunkInfo[0].path, single); chunkInfo[0].path = single; }
        video = single;
      } catch {
        video = chunkInfo[0].path;
      }
      merged = true;
    } else {
      const mergedPath = mergeChunksWithFfmpeg(chunkInfo.map((c) => c.path), `${this.basePath}.mp4`);
      if (mergedPath) {
        video = mergedPath;
        merged = true;
      }
    }
    // Write a playlist for chunked (unmerged) recordings so QA can replay the full sequence
    const playlistPath = `${this.basePath}.playlist.json`;
    const fromDir = dirname(playlistPath);
    writeFileSync(playlistPath, JSON.stringify({
      chunks: chunkInfo.map((c) => ({ ...c, path: relative(fromDir, c.path).replace(/\\/g, '/') })),
      merged: Boolean(merged),
      video: video ? relative(fromDir, video).replace(/\\/g, '/') : null,
      generatedAt: new Date().toISOString(),
    }, null, 2));
    return { video, chunks: chunkInfo, merged };
  }
}

/** True when an ffmpeg binary is runnable on this host. */
export function hasFfmpeg(bin = process.env.FFMPEG ?? 'ffmpeg'): boolean {
  try {
    const r = spawnSync(bin, ['-version'], { stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
}

/**
 * Concatenate mp4 chunks with ffmpeg (stream copy, no re-encode).
 * Returns the merged path, or undefined when ffmpeg is unavailable/failed.
 */
export function mergeChunksWithFfmpeg(chunkPaths: string[], outPath: string, bin = process.env.FFMPEG ?? 'ffmpeg'): string | undefined {
  if (chunkPaths.length < 2 || !hasFfmpeg(bin)) return undefined;
  const listPath = `${outPath}.concat.txt`;
  try {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(listPath, chunkPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    const r = spawnSync(bin, ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outPath], {
      stdio: 'ignore',
    });
    try { rmSync(listPath, { force: true }); } catch { /* ignore */ }
    if (r.status === 0 && existsSync(outPath) && statSync(outPath).size > 0) return outPath;
  } catch {
    try { rmSync(listPath, { force: true }); } catch { /* ignore */ }
    // fall through — caller keeps chunk playlist
  }
  return undefined;
}

/**
 * Read the media duration (ms) from an MP4 file's `mvhd` box (no external tools).
 * Returns undefined if the file is missing or has no usable duration.
 */
export function mp4DurationMs(path: string): number | undefined {
  try {
    const buf = readFileSync(path);
    const idx = buf.indexOf(Buffer.from('mvhd'));
    if (idx < 0) return undefined;
    const version = buf[idx + 4];
    let timescale: number;
    let duration: number;
    if (version === 1) {
      timescale = buf.readUInt32BE(idx + 4 + 4 + 16);
      duration = Number(buf.readBigUInt64BE(idx + 4 + 4 + 20));
    } else {
      timescale = buf.readUInt32BE(idx + 4 + 4 + 8);
      duration = buf.readUInt32BE(idx + 4 + 4 + 12);
    }
    if (!timescale || !duration) return undefined;
    return (duration / timescale) * 1000;
  } catch {
    return undefined;
  }
}

/**
 * Map wall-clock step offsets (relative to recording start) onto the media timeline
 * of the concatenated chunks. Chunk stop/start gaps collapse, so jump-to-step stays
 * accurate when videos are merged or played in sequence.
 */
export function remapStepsToMediaTimeline(steps: StepResult[], chunks: VideoChunkInfo[]): void {
  if (chunks.length === 0) return;
  // Cumulative media offsets per chunk (fallback: wall-clock span when duration is unknown)
  const mediaStart: number[] = [];
  const mediaLen: number[] = [];
  let acc = 0;
  for (const c of chunks) {
    mediaStart.push(acc);
    const len = c.durationMs ?? (c.endMs - c.startMs);
    mediaLen.push(len);
    acc += len;
  }
  const total = acc;
  const map = (wall: number): number => {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (wall <= c.endMs) {
        const local = Math.max(0, Math.min(mediaLen[i], wall - c.startMs));
        return Math.round(mediaStart[i] + local);
      }
    }
    return Math.round(total);
  };
  for (const s of steps) {
    if (s.videoStartMs !== undefined) s.videoStartMs = map(s.videoStartMs);
    if (s.videoEndMs !== undefined) s.videoEndMs = map(s.videoEndMs);
  }
}
