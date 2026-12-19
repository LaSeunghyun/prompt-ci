import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Assertion, AssertionResult, CustomFn, PromptResponse } from '../types.js';

const ALLOWED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);

/** A numeric return value passes when it reaches this score. */
const PASS_THRESHOLD = 0.5;

function fail(assertion: Assertion, message: string, durationMs: number): AssertionResult {
  return {
    assertion,
    passed: false,
    message,
    score: 0,
    durationMs,
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name;
  }
  return String(err);
}

function isValidScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function fromBoolean(value: boolean, assertion: Assertion, durationMs: number): AssertionResult {
  return {
    assertion,
    passed: value,
    message: value ? 'Custom function returned true' : 'Custom function returned false',
    score: value ? 1 : 0,
    durationMs,
  };
}

function fromNumber(score: number, assertion: Assertion, durationMs: number): AssertionResult {
  const passed = score >= PASS_THRESHOLD;
  const formatted = Number(score.toFixed(3));
  const message = passed
    ? `Custom function score ${formatted} meets threshold ${PASS_THRESHOLD}`
    : `Custom function score ${formatted} is below threshold ${PASS_THRESHOLD}`;
  return {
    assertion,
    passed,
    message,
    score,
    durationMs,
  };
}

function fromObject(
  value: Record<string, unknown>,
  assertion: Assertion,
  durationMs: number,
): AssertionResult {
  if (typeof value.passed !== 'boolean') {
    return fail(
      assertion,
      'custom-fn function must return a boolean, a number between 0 and 1, or an object with a boolean "passed" field',
      durationMs,
    );
  }

  const passed = value.passed;
  let score: number;
  if (value.score === undefined) {
    score = passed ? 1 : 0;
  } else if (isValidScore(value.score)) {
    score = value.score;
  } else {
    return fail(
      assertion,
      `custom-fn function returned an invalid score (${String(value.score)}); expected a number between 0 and 1`,
      durationMs,
    );
  }

  const message =
    typeof value.message === 'string' && value.message.length > 0
      ? value.message
      : passed
        ? 'Custom function passed'
        : 'Custom function failed';

  return {
    assertion,
    passed,
    message,
    score,
    durationMs,
  };
}

/**
 * Evaluate a custom-fn assertion by loading a user-provided JS module.
 *
 * The module path comes from `assertion.fn`, or from `assertion.value` when it
 * is a string, and is resolved against `process.cwd()`. Only `.js`, `.mjs` and
 * `.cjs` files are loaded. The module must export a function as `default`,
 * `fn`, or `check`; it is called with `(content, response)` and may return
 * (or resolve to) a boolean, a number between 0 and 1, or an object of the
 * form `{ passed, score?, message? }`.
 *
 * Any problem — missing path, unsupported extension, missing file, load
 * failure, non-function export, or a thrown error — is reported as a failed
 * assertion with a readable message instead of throwing.
 */
export async function evaluateCustomFn(
  content: string,
  assertion: Assertion,
  durationMs: number,
  response: PromptResponse,
): Promise<AssertionResult> {
  const rawPath =
    assertion.fn ?? (typeof assertion.value === 'string' ? assertion.value : undefined);

  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return fail(
      assertion,
      'custom-fn assertion requires a function path in "fn" (or a string "value")',
      durationMs,
    );
  }

  const absPath = resolve(process.cwd(), rawPath);
  const ext = extname(absPath).toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return fail(
      assertion,
      `custom-fn function must be a .js, .mjs, or .cjs file (got "${rawPath}")`,
      durationMs,
    );
  }

  if (!existsSync(absPath)) {
    return fail(assertion, `custom-fn function file not found: ${absPath}`, durationMs);
  }

  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(absPath).href)) as Record<string, unknown>;
  } catch (err) {
    return fail(
      assertion,
      `Failed to load custom-fn function from ${absPath}: ${errorMessage(err)}`,
      durationMs,
    );
  }

  const candidate = mod.default ?? mod.fn ?? mod.check;
  if (typeof candidate !== 'function') {
    return fail(
      assertion,
      `custom-fn module ${absPath} must export a function as default, fn, or check`,
      durationMs,
    );
  }

  let returned: unknown;
  try {
    returned = await (candidate as CustomFn)(content, response);
  } catch (err) {
    return fail(assertion, `custom-fn function threw: ${errorMessage(err)}`, durationMs);
  }

  if (typeof returned === 'boolean') {
    return fromBoolean(returned, assertion, durationMs);
  }

  if (typeof returned === 'number') {
    if (!isValidScore(returned)) {
      return fail(
        assertion,
        `custom-fn function returned an invalid score (${String(returned)}); expected a number between 0 and 1`,
        durationMs,
      );
    }
    return fromNumber(returned, assertion, durationMs);
  }

  if (returned !== null && typeof returned === 'object' && !Array.isArray(returned)) {
    return fromObject(returned as Record<string, unknown>, assertion, durationMs);
  }

  return fail(
    assertion,
    `custom-fn function returned an unsupported value (${returned === null ? 'null' : Array.isArray(returned) ? 'array' : typeof returned}); expected a boolean, a number between 0 and 1, or { passed, score?, message? }`,
    durationMs,
  );
}
