# Verify the arena page and start a Chinese match

> Plain-language spec. QA edits this file only. The matching
> `lexue-arena-generated.spec.ts` is generated from it and is what CI runs.

App: lexue
Feature: lexue/arena
Tags: smoke, arena

## Steps

1. Log in as a student: select the Student role, verify the account and password are filled in, then tap Login.
2. Verify the home page greeting is visible.
3. Open the Arena (ranked match) tab.
4. Verify the arena page title is visible.
5. Tap the Chinese 1v1 battle button.
6. Verify the Chinese match screen is shown.
