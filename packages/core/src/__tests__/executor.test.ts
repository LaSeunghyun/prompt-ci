import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runEval } from '../runner/executor.js';
import { evaluateAssertion } from '../assertions/engine.js';
import type { Assertion, PromptCIConfig, PromptFile, PromptResponse } from '../types.js';

// The executor has no other tests; these cover the rule that a problem in one
// test case fails that test only and never aborts the rest of the run.

const config: PromptCIConfig = { providers: { openai: {} } };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Stub fetch with a successful OpenAI chat completion response. */
function stubProvider(content: string): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      jsonResponse({
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    ),
  );
}

function makeResponse(overrides: Partial<PromptResponse> = {}): PromptResponse {
  return {
    content: 'Hello Ada',
    model: 'gpt-4o-mini',
    provider: 'openai',
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    cost: 0,
    latencyMs: 1,
    finishReason: 'stop',
    ...overrides,
  };
}

beforeEach(() => {
  process.env.OPENAI_API_KEY = 'sk-test-key';
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
});

describe('runEval per-test error isolation', () => {
  it('fails only the tests with an unresolved placeholder or missing variable', async () => {
    stubProvider('Hello Ada');

    const typoPrompt: PromptFile = {
      name: 'typo-template',
      model: 'gpt-4o-mini',
      template: 'Hello {{nmae}}',
      variables: { name: { required: true } },
      tests: [
        {
          name: 'unresolved-placeholder',
          vars: { name: 'Ada' },
          assertions: [{ type: 'contains', value: 'Ada' }],
        },
      ],
    };
    const greetingPrompt: PromptFile = {
      name: 'greeting',
      model: 'gpt-4o-mini',
      template: 'Hello {{name}}',
      variables: { name: { required: true } },
      tests: [
        {
          name: 'missing-required',
          vars: {},
          assertions: [{ type: 'contains', value: 'Ada' }],
        },
        {
          name: 'ok',
          vars: { name: 'Ada' },
          assertions: [{ type: 'contains', value: 'Ada' }],
        },
      ],
    };

    const run = await runEval([typoPrompt, greetingPrompt], config, {});
    const byName = new Map(run.results.map((r) => [r.testCase.name, r]));

    expect(run.results).toHaveLength(3);

    const unresolved = byName.get('unresolved-placeholder')!;
    expect(unresolved.passed).toBe(false);
    expect(unresolved.score).toBe(0);
    expect(unresolved.response.finishReason).toBe('error');
    expect(unresolved.assertions[0]?.message).toContain(
      'Test setup failed: Unresolved variable "{{nmae}}"',
    );

    const missing = byName.get('missing-required')!;
    expect(missing.passed).toBe(false);
    expect(missing.score).toBe(0);
    expect(missing.assertions[0]?.message).toBe(
      'Test setup failed: Missing required variable(s): name',
    );

    const ok = byName.get('ok')!;
    expect(ok.passed).toBe(true);
    expect(ok.response.content).toBe('Hello Ada');

    expect(run.summary).toMatchObject({ totalTests: 3, passed: 1, failed: 2 });
    // Only the healthy test reached the provider.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('records a provider error as a failed test, even when it declares no assertions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { message: 'Incorrect API key' } }, 401)),
    );

    const prompt: PromptFile = {
      name: 'zero-assertions',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        { name: 'no-assertions', vars: {}, assertions: [] },
        {
          name: 'with-assertion',
          vars: {},
          assertions: [{ type: 'contains', value: 'Ada' }],
        },
      ],
    };

    const run = await runEval([prompt], config, {});

    expect(run.results).toHaveLength(2);
    for (const result of run.results) {
      expect(result.passed).toBe(false);
      expect(result.score).toBe(0);
      expect(result.response.finishReason).toBe('error');
    }
    expect(run.results[1]?.assertions[0]?.message).toContain(
      'Provider error: OpenAI API error 401',
    );
    expect(run.summary).toMatchObject({ totalTests: 2, passed: 0, failed: 2 });
  });

  it('fails the test when its provider has no adapter instead of aborting the run', async () => {
    delete process.env.OPENAI_API_KEY;

    const prompt: PromptFile = {
      name: 'writer',
      model: 'claude-sonnet-4-20250514',
      provider: 'anthropic',
      template: 'Hi',
      tests: [
        { name: 'first', vars: {}, assertions: [{ type: 'contains', value: 'Ada' }] },
        { name: 'second', vars: {}, assertions: [{ type: 'contains', value: 'Ada' }] },
      ],
    };

    const run = await runEval([prompt], { providers: {}, defaultProvider: 'anthropic' }, {});

    expect(run.results).toHaveLength(2);
    expect(run.results[0]?.passed).toBe(false);
    expect(run.results[0]?.score).toBe(0);
    expect(run.results[0]?.assertions[0]?.message).toContain(
      'Provider "anthropic" is not configured',
    );
    expect(run.summary).toMatchObject({ totalTests: 2, passed: 0, failed: 2 });
  });
});

describe('evaluateAssertion error handling', () => {
  it('reports a json-schema assertion with a missing schema as a failed assertion', async () => {
    const result = await evaluateAssertion(
      { type: 'json-schema', value: undefined },
      makeResponse({ content: '{"ok":true}' }),
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toContain('json-schema assertion requires a JSON Schema in "value"');
  });

  it('reports an invalid JSON Schema as a failed assertion instead of throwing from Ajv', async () => {
    const result = await evaluateAssertion(
      { type: 'json-schema', value: { type: 123 } },
      makeResponse({ content: '{"ok":true}' }),
    );
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toContain('Invalid JSON Schema in "value"');
  });

  it('still validates a valid json-schema assertion', async () => {
    const result = await evaluateAssertion(
      { type: 'json-schema', value: { type: 'object', required: ['ok'] } },
      makeResponse({ content: '{"ok":true}' }),
    );
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
  });

  it('evaluates the other assertions when one of them is malformed', async () => {
    stubProvider('{"msg":"Hello Ada"}');

    const prompt: PromptFile = {
      name: 'mixed',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        {
          name: 'mixed-assertions',
          vars: {},
          assertions: [
            { type: 'json-schema', value: { type: 123 } },
            { type: 'contains', value: 'Ada' },
          ],
        },
      ],
    };

    const run = await runEval([prompt], config, {});
    expect(run.results).toHaveLength(1);

    const result = run.results[0]!;
    expect(result.assertions[0]?.passed).toBe(false);
    expect(result.assertions[0]?.message).toContain('Invalid JSON Schema in "value"');
    expect(result.assertions[1]?.passed).toBe(true);
    expect(result.passed).toBe(false);
  });

  it('turns an exception thrown by an assertion evaluator into a failed assertion', async () => {
    const hostile = {
      value: 'x',
      get type(): string {
        throw new Error('boom');
      },
    } as unknown as Assertion;

    const result = await evaluateAssertion(hostile, makeResponse());
    expect(result.passed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.message).toBe('Assertion could not be evaluated: boom');
  });
});
