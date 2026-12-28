import { describe, it, expect, vi, afterEach } from 'vitest';
import { OpenAIAdapter } from '../providers/openai.js';
import { AnthropicAdapter } from '../providers/anthropic.js';
import { ProviderError } from '../providers/base.js';

// Provider error bodies end up in the run output and in CI logs. Both adapters
// redact API keys from that text, so a key that a provider or proxy echoes back
// must never appear in the ProviderError message.

function errorResponse(body: string, status = 401): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function caught(promise: Promise<unknown>): Promise<ProviderError> {
  const err = await promise.then(
    () => {
      throw new Error('expected the provider call to reject');
    },
    (e) => e,
  );
  expect(err).toBeInstanceOf(ProviderError);
  return err as ProviderError;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AZURE_OPENAI_API_KEY;
});

describe('provider error redaction', () => {
  it('redacts OpenAI project keys containing hyphens and underscores', async () => {
    const key = 'sk-proj-AbCdEf_1234567890-XyZ_secret';
    process.env.OPENAI_API_KEY = key;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(`Incorrect API key provided: ${key}`)),
    );

    const err = await caught(
      new OpenAIAdapter().chat({ model: 'gpt-4o-mini', userMessage: 'hi' }),
    );

    expect(err.statusCode).toBe(401);
    expect(err.message).toContain('OpenAI API error 401');
    expect(err.message).toContain('[REDACTED]');
    expect(err.message).not.toContain('sk-proj');
    expect(err.message).not.toContain('XyZ_secret');
  });

  it('redacts Anthropic keys containing hyphens', async () => {
    const key = 'sk-ant-api03-AbCdEf_1234567890-XyZ_secret';
    process.env.ANTHROPIC_API_KEY = key;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(`{"error":"invalid x-api-key: ${key}"}`)),
    );

    const err = await caught(
      new AnthropicAdapter().chat({ model: 'claude-haiku-4-5-20251001', userMessage: 'hi' }),
    );

    expect(err.statusCode).toBe(401);
    expect(err.message).toContain('Anthropic API error 401');
    expect(err.message).toContain('[REDACTED]');
    expect(err.message).not.toContain('sk-ant');
    expect(err.message).not.toContain('XyZ_secret');
  });

  it('redacts a configured key that has no sk- prefix (e.g. an Azure or proxy key)', async () => {
    const key = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';
    process.env.AZURE_OPENAI_API_KEY = key;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(`Unauthorized: api key ${key} is expired`)),
    );

    const err = await caught(
      new OpenAIAdapter({ apiKeyEnv: 'AZURE_OPENAI_API_KEY' }).chat({
        model: 'gpt-4o-mini',
        userMessage: 'hi',
      }),
    );

    expect(err.message).toContain('[REDACTED]');
    expect(err.message).not.toContain(key);
  });

  it('redacts an sk- token from the error body even when it is not the configured key', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        errorResponse('upstream proxy rejected key sk-other-Key_9876-abcdef before forwarding'),
      ),
    );

    const err = await caught(
      new OpenAIAdapter().chat({ model: 'gpt-4o-mini', userMessage: 'hi' }),
    );

    expect(err.message).not.toContain('sk-other');
    expect(err.message).not.toContain('abcdef');
    expect(err.message).toContain('[REDACTED]');
  });

  it('redacts the whole key before cutting the message to 200 characters', async () => {
    const key = 'sk-proj-' + 'A'.repeat(60);
    process.env.OPENAI_API_KEY = key;
    const body = 'x'.repeat(180) + key + 'tail';
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse(body)));

    const err = await caught(
      new OpenAIAdapter().chat({ model: 'gpt-4o-mini', userMessage: 'hi' }),
    );

    expect(err.message).toContain('[REDACTED]');
    expect(err.message).not.toContain('AAAAAAAAAAAA');
    expect(err.message.length).toBeLessThanOrEqual('OpenAI API error 401: '.length + 200);
  });

  it('leaves non-secret error text intact', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse('{"error":{"message":"rate limit reached"}}', 429)),
    );

    const err = await caught(
      new OpenAIAdapter().chat({ model: 'gpt-4o-mini', userMessage: 'hi' }),
    );

    expect(err.message).toBe(
      'OpenAI API error 429: {"error":{"message":"rate limit reached"}}',
    );
  });
});
