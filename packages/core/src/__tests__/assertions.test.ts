import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { evaluateContains } from '../assertions/contains.js';
import { evaluateRegex } from '../assertions/regex.js';
import { evaluateCustomFn } from '../assertions/custom-fn.js';
import { evaluateAssertion } from '../assertions/engine.js';
import type { Assertion, PromptResponse } from '../types.js';

// Minimal assertion fixture
function makeAssertion(overrides: Partial<Assertion> = {}): Assertion {
  return { type: 'contains', value: 'test', ...overrides };
}

// -----------------------------------------------------------------------
// contains / not-contains
// -----------------------------------------------------------------------

describe('evaluateContains', () => {
  it('returns passed=true when the response contains the needle', () => {
    const result = evaluateContains(
      'Hello World',
      'World',
      false,
      makeAssertion(),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('returns passed=false when the response does not contain the needle', () => {
    const result = evaluateContains(
      'Hello World',
      'missing',
      false,
      makeAssertion(),
      10,
    );
    expect(result.passed).toBe(false);
  });

  it('performs case-insensitive match when value starts with ~', () => {
    const result = evaluateContains(
      'Hello World',
      '~WORLD',
      false,
      makeAssertion(),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('strips the ~ prefix before comparing', () => {
    const result = evaluateContains(
      'Hello World',
      '~hello',
      false,
      makeAssertion(),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('negate=true passes when needle is NOT found', () => {
    const result = evaluateContains(
      'Hello World',
      'missing',
      true,
      makeAssertion({ type: 'not-contains' }),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('negate=true fails when needle IS found', () => {
    const result = evaluateContains(
      'Hello World',
      'World',
      true,
      makeAssertion({ type: 'not-contains' }),
      10,
    );
    expect(result.passed).toBe(false);
  });

  it('score is 1 when assertion passes', () => {
    const result = evaluateContains('abc', 'a', false, makeAssertion(), 5);
    expect(result.score).toBe(1);
  });

  it('score is 0 when assertion fails', () => {
    const result = evaluateContains('abc', 'z', false, makeAssertion(), 5);
    expect(result.score).toBe(0);
  });

  it('returns the provided durationMs on the result', () => {
    const result = evaluateContains('abc', 'a', false, makeAssertion(), 42);
    expect(result.durationMs).toBe(42);
  });
});

// -----------------------------------------------------------------------
// regex / not-regex
// -----------------------------------------------------------------------

describe('evaluateRegex', () => {
  it('passes when pattern matches the response', () => {
    const result = evaluateRegex(
      'The price is $10',
      '\\$\\d+',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('fails when pattern does not match', () => {
    const result = evaluateRegex(
      'Hello',
      '\\d+',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.passed).toBe(false);
  });

  it('negate=true passes when pattern does NOT match', () => {
    const result = evaluateRegex(
      'Hello',
      '\\d+',
      true,
      makeAssertion({ type: 'not-regex' }),
      10,
    );
    expect(result.passed).toBe(true);
  });

  it('negate=true fails when pattern DOES match', () => {
    const result = evaluateRegex(
      'abc123',
      '\\d+',
      true,
      makeAssertion({ type: 'not-regex' }),
      10,
    );
    expect(result.passed).toBe(false);
  });

  it('returns passed=false and score=0 for an invalid regex pattern', () => {
    const result = evaluateRegex(
      'anything',
      '[invalid',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
  });

  it('includes "Invalid regex" in the message for a bad pattern', () => {
    const result = evaluateRegex(
      'anything',
      '[invalid',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.message).toMatch(/Invalid regex/i);
  });

  it('rejects the ReDoS pattern (a+)+b and returns passed=false', () => {
    const result = evaluateRegex(
      'aaaa',
      '(a+)+b',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
  });

  it('mentions "ReDoS" in the rejection message', () => {
    const result = evaluateRegex(
      'aaaa',
      '(a+)+b',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.message).toMatch(/ReDoS/i);
  });

  it('truncates input longer than 100K characters before matching', () => {
    // Build a string of 200K 'a's then append 'TARGET' at position 150K
    // Because input is truncated to 100K, 'TARGET' at 150K will not be found
    const longInput = 'a'.repeat(100_001) + 'TARGET';
    const result = evaluateRegex(
      longInput,
      'TARGET',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.passed).toBe(false);
  });

  it('score is 1 on a passing regex match', () => {
    const result = evaluateRegex(
      'hello',
      'hel+o',
      false,
      makeAssertion({ type: 'regex' }),
      10,
    );
    expect(result.score).toBe(1);
  });
});

// -----------------------------------------------------------------------
// custom-fn
// -----------------------------------------------------------------------

// Path relative to process.cwd(), because evaluateCustomFn resolves `fn` against process.cwd()
const fixture = (name: string) =>
  relative(
    process.cwd(),
    fileURLToPath(new URL(`./fixtures/custom-fn/${name}`, import.meta.url)),
  );

const customResponse: PromptResponse = {
  content: 'hello',
  model: 'test-model',
  provider: 'test',
  usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
  cost: 0,
  latencyMs: 5,
  finishReason: 'stop',
};

function makeCustomAssertion(overrides: Partial<Assertion> = {}): Assertion {
  return { type: 'custom-fn', value: null, ...overrides };
}

describe('evaluateCustomFn', () => {
  it('passes when the default-exported function returns true', async () => {
    const assertion = makeCustomAssertion({ fn: fixture('pass.mjs') });
    const result = await evaluateCustomFn('a great answer', assertion, 7, customResponse);
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.message).toBe('Custom function returned true');
    expect(result.durationMs).toBe(7);
    expect(result.assertion).toBe(assertion);
  });

  it('fails when the function returns false', async () => {
    const result = await evaluateCustomFn(
      'anything',
      makeCustomAssertion({ fn: fixture('fail.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toBe('Custom function returned false');
  });

  it('accepts a named `fn` export', async () => {
    const fn = fixture('named-fn.mjs');
    const passing = await evaluateCustomFn(
      'OK: done',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    const failing = await evaluateCustomFn(
      'nope',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    expect(passing.passed).toBe(true);
    expect(failing.passed).toBe(false);
  });

  it('accepts an async named `check` export', async () => {
    const result = await evaluateCustomFn(
      'async-ok result',
      makeCustomAssertion({ fn: fixture('named-check.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
  });

  it('maps a numeric score to passed using the 0.5 threshold', async () => {
    const fn = fixture('number.mjs');
    const high = await evaluateCustomFn(
      'good',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    expect(high.passed).toBe(true);
    expect(high.score).toBe(0.9);
    expect(high.message).toMatch(/meets threshold/);

    const low = await evaluateCustomFn(
      'bad',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    expect(low.passed).toBe(false);
    expect(low.score).toBe(0.2);
    expect(low.message).toMatch(/below threshold/);
  });

  it('uses a result object: passed, score, and custom message', async () => {
    const fn = fixture('object.mjs');
    const passing = await evaluateCustomFn(
      'good text',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    expect(passing.passed).toBe(true);
    expect(passing.score).toBe(0.8);
    expect(passing.message).toBe('text is long enough');

    const failing = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn }),
      10,
      customResponse,
    );
    expect(failing.passed).toBe(false);
    expect(failing.score).toBe(0.1);
    expect(failing.message).toBe('text is too short');
  });

  it('defaults the score to 1 or 0 when a result object omits it', async () => {
    const fn = fixture('uses-response.mjs');
    const passing = await evaluateCustomFn('hello', makeCustomAssertion({ fn }), 10, customResponse);
    expect(passing.passed).toBe(true);
    expect(passing.score).toBe(1);
    expect(passing.message).toBe('model=test-model finish=stop');

    const failing = await evaluateCustomFn('bye', makeCustomAssertion({ fn }), 10, customResponse);
    expect(failing.passed).toBe(false);
    expect(failing.score).toBe(0);
  });

  it('passes the prompt response as the second argument', async () => {
    const result = await evaluateCustomFn(
      'hello',
      makeCustomAssertion({ fn: fixture('uses-response.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(true);
    expect(result.message).toContain('model=test-model');
  });

  it('falls back to a string `value` when `fn` is not set', async () => {
    const result = await evaluateCustomFn(
      'a great answer',
      makeCustomAssertion({ value: fixture('pass.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(true);
  });

  it('returns a failed result when no function path is given', async () => {
    const missing = await evaluateCustomFn('x', makeCustomAssertion(), 10, customResponse);
    expect(missing.passed).toBe(false);
    expect(missing.score).toBe(0);
    expect(missing.message).toMatch(/requires a function path/i);

    const empty = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ value: '   ' }),
      10,
      customResponse,
    );
    expect(empty.passed).toBe(false);
    expect(empty.message).toMatch(/requires a function path/i);
  });

  it('rejects unsupported extensions without loading the file', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('custom-check.ts') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/\.js, \.mjs, or \.cjs/);
  });

  it('returns a failed result when the file does not exist', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('missing.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/not found/i);
    expect(result.message).toContain('missing.mjs');
  });

  it('returns a failed result when the module fails to load', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('load-error.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/Failed to load/i);
    expect(result.message).toContain('broken module');
  });

  it('returns a failed result when the module exports no function', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('not-a-function.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/must export a function/i);
  });

  it('returns a failed result when the function throws', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('throws.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/threw/i);
    expect(result.message).toContain('boom from custom fn');
  });

  it('rejects an out-of-range or non-finite numeric score', async () => {
    const outOfRange = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('bad-score.mjs') }),
      10,
      customResponse,
    );
    expect(outOfRange.passed).toBe(false);
    expect(outOfRange.score).toBe(0);
    expect(outOfRange.message).toMatch(/invalid score/i);

    const nan = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('nan.mjs') }),
      10,
      customResponse,
    );
    expect(nan.passed).toBe(false);
    expect(nan.score).toBe(0);
    expect(nan.message).toMatch(/invalid score/i);
  });

  it('rejects an invalid score in a result object', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('object-bad-score.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/invalid score/i);
  });

  it('rejects a result object without a boolean `passed`', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('object-missing-passed.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/boolean "passed"/);
  });

  it('returns a failed result for an unsupported return type', async () => {
    const result = await evaluateCustomFn(
      'x',
      makeCustomAssertion({ fn: fixture('unsupported.mjs') }),
      10,
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toMatch(/unsupported value/i);
  });
});

describe('evaluateAssertion with custom-fn', () => {
  it('dispatches custom-fn to evaluateCustomFn instead of the stub', async () => {
    const result = await evaluateAssertion(
      makeCustomAssertion({ fn: fixture('pass.mjs') }),
      { ...customResponse, content: 'a great answer' },
    );
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
    expect(result.message).not.toMatch(/must be evaluated by the caller/);
  });

  it('reports a thrown error as a failed assertion with score 0', async () => {
    const result = await evaluateAssertion(
      makeCustomAssertion({ fn: fixture('throws.mjs') }),
      customResponse,
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toContain('boom from custom fn');
  });
});
