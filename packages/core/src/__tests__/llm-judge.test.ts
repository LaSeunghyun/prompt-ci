import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runEval } from '../runner/executor.js';
import { evaluateWithJudge } from '../assertions/llm-judge.js';
import type {
  Assertion,
  ChatRequest,
  PromptCIConfig,
  PromptFile,
  ProviderAdapter,
} from '../types.js';

// llm-judge assertions resolve their judge per assertion
// (assertion.judge > config.judge > run defaults), and the model's response and
// the criteria reach the judge as data: `$&`, `$'`, `$`` or `$$` in the text,
// or a literal `{{response}}` inside the criteria, must not be rewritten by
// String.prototype.replace.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface RecordedCall {
  url: string;
  body: any;
}

/** Stub fetch: records every request and answers in the shape of the API it hit. */
function stubProviders(): RecordedCall[] {
  const calls: RecordedCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? '{}'));
      calls.push({ url: target, body });
      const verdict = JSON.stringify({ score: 1, reasoning: 'ok' });
      if (target.includes('api.anthropic.com')) {
        return jsonResponse({
          content: [{ type: 'text', text: verdict }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 5, output_tokens: 5 },
        });
      }
      return jsonResponse({
        choices: [{ message: { content: verdict }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }),
  );
  return calls;
}

const allProviders: PromptCIConfig['providers'] = { openai: {}, anthropic: {} };

beforeEach(() => {
  process.env.OPENAI_API_KEY = 'sk-test-key';
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key';
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
});

describe('llm-judge judge resolution', () => {
  it("uses each llm-judge assertion's own judge instead of the first assertion's", async () => {
    const calls = stubProviders();
    const prompt: PromptFile = {
      name: 'multi-judge',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        {
          name: 'two-judges',
          vars: {},
          assertions: [
            { type: 'llm-judge', value: 'clear', judge: { provider: 'openai', model: 'gpt-4o' } },
            {
              type: 'llm-judge',
              value: 'polite',
              judge: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
            },
          ],
        },
      ],
    };

    const run = await runEval([prompt], { providers: allProviders }, {});

    expect(run.results[0]?.passed).toBe(true);
    // call 0 is the prompt itself; calls 1 and 2 are the two judge calls
    const judges = calls.slice(1);
    expect(judges).toHaveLength(2);
    expect(judges[0]?.url).toContain('api.openai.com');
    expect(judges[0]?.body.model).toBe('gpt-4o');
    expect(judges[1]?.url).toContain('api.anthropic.com');
    expect(judges[1]?.body.model).toBe('claude-haiku-4-5-20251001');
  });

  it('falls back to config.judge for an assertion without its own judge block', async () => {
    const calls = stubProviders();
    const prompt: PromptFile = {
      name: 'config-judge-then-override',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        {
          name: 'default-then-override',
          vars: {},
          assertions: [
            { type: 'llm-judge', value: 'first uses config.judge' },
            {
              type: 'llm-judge',
              value: 'second overrides the judge',
              judge: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
            },
          ],
        },
      ],
    };

    const run = await runEval(
      [prompt],
      { providers: allProviders, judge: { provider: 'openai', model: 'gpt-4o' } },
      {},
    );

    expect(run.results[0]?.passed).toBe(true);
    const judges = calls.slice(1);
    expect(judges).toHaveLength(2);
    expect(judges[0]?.body.model).toBe('gpt-4o');
    expect(judges[1]?.url).toContain('api.anthropic.com');
    expect(judges[1]?.body.model).toBe('claude-haiku-4-5-20251001');
  });

  it('lets a partial per-assertion judge inherit the remaining field from config.judge', async () => {
    const calls = stubProviders();
    const prompt: PromptFile = {
      name: 'partial-judge',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        {
          name: 'model-only-override',
          vars: {},
          assertions: [
            {
              type: 'llm-judge',
              value: 'clear',
              judge: { model: 'claude-sonnet-4-20250514' },
            },
          ],
        },
      ],
    };

    const run = await runEval(
      [prompt],
      {
        providers: allProviders,
        judge: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
      },
      {},
    );

    expect(run.results[0]?.passed).toBe(true);
    const [judge] = calls.slice(1);
    expect(judge?.url).toContain('api.anthropic.com');
    expect(judge?.body.model).toBe('claude-sonnet-4-20250514');
  });

  it('sends a llm-judge assertion to the configured judge model even when no assertion overrides it', async () => {
    const calls = stubProviders();
    const prompt: PromptFile = {
      name: 'judge-model-override',
      model: 'gpt-4o-mini',
      template: 'Hi',
      tests: [
        {
          name: 'uses-config-judge',
          vars: {},
          assertions: [{ type: 'llm-judge', value: 'clear' }],
        },
      ],
    };

    const run = await runEval(
      [prompt],
      { providers: allProviders, judge: { provider: 'openai', model: 'gpt-4o' } },
      {},
    );

    expect(run.results[0]?.passed).toBe(true);
    expect(calls[0]?.body.model).toBe('gpt-4o-mini'); // the prompt's own call
    expect(calls[1]?.body.model).toBe('gpt-4o'); // the judge call
  });
});

describe('evaluateWithJudge prompt construction', () => {
  function recordingJudge() {
    const calls: ChatRequest[] = [];
    const adapter: ProviderAdapter = {
      name: 'fake-judge',
      async chat(request: ChatRequest) {
        calls.push(request);
        return {
          content: '{"score": 1, "reasoning": "ok"}',
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          finishReason: 'stop',
        };
      },
      estimateCost: () => 0,
    };
    return { adapter, calls };
  }

  const assertion: Assertion = { type: 'llm-judge', value: 'checks the response' };

  it('inserts a response containing $-patterns literally', async () => {
    const { adapter, calls } = recordingJudge();
    const content = "Run s.replace(/a/, '$&') and use `$` with $$5; the price is $50.";

    const result = await evaluateWithJudge(content, 'criteria', adapter, 'judge-model', assertion, 1);

    expect(result.passed).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.userMessage).toContain(`Response to evaluate:\n${content}`);
  });

  it('inserts criteria containing a literal {{response}} without substituting it', async () => {
    const { adapter, calls } = recordingJudge();
    const criteria = 'The answer must mention the literal token {{response}} exactly once.';
    const content = 'It mentions {{response}} once.';

    const result = await evaluateWithJudge(content, criteria, adapter, 'judge-model', assertion, 1);

    expect(result.passed).toBe(true);
    expect(calls[0]?.userMessage).toContain(`Criteria:\n${criteria}`);
    expect(calls[0]?.userMessage).toContain(`Response to evaluate:\n${content}`);
  });
});
