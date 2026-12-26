/**
 * Unified API helper for test setup, data retrieval, and reporting to third-party
 * platforms. QA calls named endpoints or ad-hoc URLs through one entrance:
 *
 *   await t.api.call('backend.getUser', { params: { userId: '42' } });
 *   await t.api.post('reporting.submitResult', { body: { status: 'passed' } });
 *   await t.api.get('https://example.com/health');   // ad-hoc URL also supported
 *
 * Secrets are never stored in config: `${ENV_VAR}` placeholders are resolved from
 * process.env at call time. Session auth logs in once and caches the token.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApiConfig, ApiEndpointConfig, ApiPathConfig } from './types.ts';
import { projectRoot } from '../config/index.ts';

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: T;
  headers: Headers;
}

export interface ApiCallOptions {
  /** Override HTTP method (useful for ad-hoc URLs; named endpoints use their configured method) */
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path/query parameters substituted into ${var} placeholders */
  params?: Record<string, string | number>;
  /** JSON request body */
  body?: unknown;
  /** Extra headers merged on top of configured headers */
  headers?: Record<string, string>;
  /** Override timeout for this call */
  timeoutMs?: number;
  /** Override retries for this call */
  retries?: number;
  /** Allow retrying non-idempotent POST/PATCH (default false to prevent duplicate writes) */
  retryUnsafeMethods?: boolean;
}

/** Registry of resolved secret values, used to redact them from error messages. */
const knownSecrets = new Set<string>();

/** Resolve ${VAR} placeholders from environment variables (throws if missing). */
export function resolveSecret(value: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
    const v = process.env[name];
    if (v === undefined || v === '') {
      throw new Error(`Missing environment variable "${name}" referenced in API config.`);
    }
    if (v.length >= 4) knownSecrets.add(v);
    return v;
  });
}

/** Redact known secrets and sensitive URL query values from a string before logging. */
function redact(text: string): string {
  let out = text.replace(/([?&](?:token|api_key|apikey|access_token|key|password)=)[^&\s"']+/gi, '$1***');
  for (const s of knownSecrets) {
    if (s.length >= 4) out = out.split(s).join('***');
  }
  return out;
}

/** Substitute ${var} placeholders in a URL path or body from provided params. */
function interpolate(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name: string) => {
    const v = params[name];
    return v !== undefined ? encodeURIComponent(String(v)) : match;
  });
}

function interpolateDeep(value: unknown, params: Record<string, string | number> = {}): unknown {
  if (typeof value === 'string') return interpolate(value, params);
  if (Array.isArray(value)) return value.map((v) => interpolateDeep(v, params));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, interpolateDeep(v, params)]),
    );
  }
  return value;
}

/** Read dot-separated path from a JSON object (e.g. "data.token"). */
function getByPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((cur, key) => {
    if (cur && typeof cur === 'object' && key in cur) {
      return (cur as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

export class ApiClient {
  private config: ApiConfig;
  private sessionTokens = new Map<string, string>();

  constructor(config?: ApiConfig) {
    this.config = config ?? ApiClient.loadConfig();
  }

  /** Load config/api.json from projectRoot(); missing file yields an empty registry. */
  static loadConfig(): ApiConfig {
    const path = resolve(projectRoot(), 'config', 'api.json');
    if (!existsSync(path)) return { endpoints: {} };
    const text = readFileSync(path, 'utf-8').trim();
    if (!text) return { endpoints: {} };
    const raw = JSON.parse(text) as ApiConfig;
    return {
      defaultTimeoutMs: raw.defaultTimeoutMs ?? 15000,
      defaultRetries: raw.defaultRetries ?? 1,
      endpoints: raw.endpoints ?? {},
    };
  }

  /** List available named endpoints (for doctor / docs). */
  listEndpoints(): string[] {
    const out: string[] = [];
    for (const [group, cfg] of Object.entries(this.config.endpoints)) {
      for (const name of Object.keys(cfg.paths ?? {})) out.push(`${group}.${name}`);
    }
    return out.sort();
  }

  /**
   * Unified entrance: call a named endpoint ("group.path") or an ad-hoc URL.
   * Returns the parsed JSON response (or text when not JSON) plus status.
   */
  async call(
    target: string,
    options: ApiCallOptions = {},
  ): Promise<ApiResponse> {
    const resolved = this.resolveTarget(target, options.method, options.params);
    const { group, groupCfg, method: defaultMethod, url } = resolved;
    const method = options.method ?? defaultMethod;
    const params = options.params ?? {};
    const body = options.body !== undefined ? interpolateDeep(options.body, params) : undefined;
    const retries = options.retries ?? this.config.defaultRetries ?? 1;
    const timeoutMs = options.timeoutMs ?? this.config.defaultTimeoutMs ?? 15000;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(groupCfg?.headers ?? {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    };
    if (groupCfg?.auth) {
      Object.assign(headers, await this.authHeaders(group, groupCfg, timeoutMs));
    }

    const idempotent = method === 'GET' || method === 'HEAD' || method === 'PUT' || method === 'DELETE';
    const canRetry = (attempt: number, transient: boolean): boolean =>
      attempt < retries && transient && (idempotent || options.retryUnsafeMethods === true);

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let transient = false;
      try {
        const response = await fetch(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const text = await response.text();
        let data: unknown = text;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          // non-JSON response returned as text
        }
        if (!response.ok) {
          // Transient: 429 rate limit and 5xx server errors. 4xx are permanent.
          transient = response.status === 429 || response.status >= 500;
          // Session token may have expired — clear cache so the next call re-authenticates
          if (response.status === 401 && groupCfg?.auth?.type === 'session') {
            this.sessionTokens.delete(group);
          }
          throw new Error(
            redact(`API ${method} ${url} failed (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`),
          );
        }
        return { status: response.status, ok: true, data, headers: response.headers };
      } catch (error) {
        // Network errors / timeouts are transient, unless aborted by an explicit caller
        if (!transient) transient = !(error instanceof Error && error.name === 'AbortError' && timeoutMs <= 0);
        lastError = error;
        if (canRetry(attempt, transient)) {
          await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
        } else {
          break;
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(redact(lastError instanceof Error ? lastError.message : String(lastError)));
  }

  /** Convenience methods */
  get(target: string, options: Omit<ApiCallOptions, 'body'> = {}) {
    return this.call(target, { ...options, body: undefined });
  }
  post(target: string, body?: unknown, options: Omit<ApiCallOptions, 'body'> = {}) {
    return this.call(target, { ...options, body });
  }
  put(target: string, body?: unknown, options: Omit<ApiCallOptions, 'body'> = {}) {
    return this.call(target, { ...options, body });
  }
  delete(target: string, options: Omit<ApiCallOptions, 'body'> = {}) {
    return this.call(target, { ...options, body: undefined });
  }

  /** Clear cached session tokens (e.g. after logout) */
  clearSession(group?: string): void {
    if (group) this.sessionTokens.delete(group);
    else this.sessionTokens.clear();
  }

  private resolveTarget(
    target: string,
    methodOverride?: string,
    params: Record<string, string | number> = {},
  ): {
    group: string;
    groupCfg?: ApiEndpointConfig;
    method: string;
    url: string;
  } {
    // Ad-hoc absolute URL
    if (/^https?:\/\//i.test(target)) {
      return { group: '', method: methodOverride ?? 'GET', url: interpolate(target, params) };
    }
    const [group, pathName] = target.split('.');
    const groupCfg = this.config.endpoints[group];
    if (!groupCfg) {
      throw new Error(`Unknown API group "${group}". Available: ${Object.keys(this.config.endpoints).join(', ') || '(none)'}.`);
    }
    if (pathName) {
      const pathCfg = groupCfg.paths?.[pathName];
      if (!pathCfg) {
        throw new Error(`Unknown API path "${target}". Available in "${group}": ${Object.keys(groupCfg.paths ?? {}).join(', ')}.`);
      }
      return {
        group,
        groupCfg,
        method: pathCfg.method,
        url: `${groupCfg.baseUrl.replace(/\/$/, '')}${interpolate(pathCfg.path, params)}`,
      };
    }
    // Group name alone → GET baseUrl (e.g. health check)
    return { group, groupCfg, method: 'GET', url: interpolate(groupCfg.baseUrl, params) };
  }

  private async authHeaders(
    group: string,
    cfg: ApiEndpointConfig,
    timeoutMs: number,
  ): Promise<Record<string, string>> {
    const auth = cfg.auth!;
    switch (auth.type) {
      case 'none':
        return {};
      case 'apiKey':
        return { [auth.headerName]: resolveSecret(auth.apiKey) };
      case 'bearer':
        return { Authorization: `Bearer ${resolveSecret(auth.token)}` };
      case 'session': {
        let token = this.sessionTokens.get(group);
        if (!token) {
          const loginUrl = `${cfg.baseUrl.replace(/\/$/, '')}${auth.loginPath}`;
          const loginBody = auth.loginBody
            ? JSON.parse(JSON.stringify(interpolateDeep(auth.loginBody))) // resolve ${ENV_VAR}
            : {};
          // Resolve ${ENV_VAR} in string values from loginBody
          for (const [k, v] of Object.entries(loginBody)) {
            if (typeof v === 'string') loginBody[k] = resolveSecret(v);
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          try {
            const res = await fetch(loginUrl, {
              method: auth.loginMethod ?? 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(loginBody),
              signal: controller.signal,
            });
            if (!res.ok) {
              throw new Error(redact(`API session login failed (${res.status}): ${await res.text()}`));
            }
            const json = (await res.json()) as unknown;
            const extracted = getByPath(json, auth.tokenPath ?? 'token');
            if (typeof extracted !== 'string' || !extracted) {
              throw new Error(`Session login response has no token at "${auth.tokenPath ?? 'token'}".`);
            }
            token = extracted;
            this.sessionTokens.set(group, token);
          } finally {
            clearTimeout(timer);
          }
        }
        return {
          [auth.tokenHeader ?? 'Authorization']: `${auth.tokenPrefix ?? 'Bearer '}${token}`,
        };
      }
    }
  }
}
