import { describe, it, expect, vi, afterEach } from 'vitest';
import { OllamaAdapter } from '../providers/ollama.js';
import { ProviderError } from '../providers/base.js';

// The Ollama adapter talks to Ollama's OpenAI-compatible endpoint
// (/v1/chat/completions). These tests pin the request shape that endpoint reads
// and the response handling.

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function okBody(usage?: unknown): { choices: unknown[]; usage?: unknown } {
  return {
    choices: [{ message: { content: 'Hello from Ollama' }, finish_reason: 'stop' }],
    usage: usage === undefined ? { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } : usage,
  };
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentRequest(fetchMock: ReturnType<typeof stubFetch>): { url: string; init: RequestInit; body: any } {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('OllamaAdapter', () => {
  it('sends temperature, topP and maxTokens as top-level OpenAI-compatible fields', async () => {
    const fetchMock = stubFetch(jsonResponse(okBody()));
    const adapter = new OllamaAdapter({ baseUrl: 'http://localhost:11434' });

    const result = await adapter.chat({
      model: 'llama3.2',
      system: 'You are concise.',
      userMessage: 'Say hello',
      temperature: 0.2,
      topP: 0.9,
      maxTokens: 64,
    });

    const { url, init, body } = sentRequest(fetchMock);
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(body).toEqual({
      model: 'llama3.2',
      messages: [
        { role: 'system', content: 'You are concise.' },
        { role: 'user', content: 'Say hello' },
      ],
      stream: false,
      temperature: 0.2,
      top_p: 0.9,
      max_tokens: 64,
    });
    // `options` only exists on Ollama's native /api/chat endpoint; the OpenAI-compatible one ignores it.
    expect(body).not.toHaveProperty('options');

    expect(result).toEqual({
      content: 'Hello from Ollama',
      usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
      finishReason: 'stop',
    });
  });

  it('omits sampling fields that the request does not set', async () => {
    const fetchMock = stubFetch(jsonResponse(okBody()));
    const adapter = new OllamaAdapter();

    await adapter.chat({ model: 'llama3.2', userMessage: 'Say hello' });

    const { url, body } = sentRequest(fetchMock);
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(body).toEqual({
      model: 'llama3.2',
      messages: [{ role: 'user', content: 'Say hello' }],
      stream: false,
    });
  });

  it('accepts an OLLAMA_HOST value without a scheme or with a trailing slash', async () => {
    const noScheme = stubFetch(jsonResponse(okBody()));
    await new OllamaAdapter({ baseUrl: '127.0.0.1:11434' }).chat({
      model: 'llama3.2',
      userMessage: 'hi',
    });
    expect(sentRequest(noScheme).url).toBe('http://127.0.0.1:11434/v1/chat/completions');

    vi.unstubAllGlobals();
    const trailingSlash = stubFetch(jsonResponse(okBody()));
    await new OllamaAdapter({ baseUrl: 'http://localhost:11434/' }).chat({
      model: 'llama3.2',
      userMessage: 'hi',
    });
    expect(sentRequest(trailingSlash).url).toBe('http://localhost:11434/v1/chat/completions');
  });

  it('reports zero usage when the response carries no usage block', async () => {
    const withoutUsage = okBody();
    delete withoutUsage.usage;
    stubFetch(jsonResponse(withoutUsage));
    const adapter = new OllamaAdapter();

    const result = await adapter.chat({ model: 'llama3.2', userMessage: 'hi' });

    expect(result.content).toBe('Hello from Ollama');
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
    expect(result.finishReason).toBe('stop');
  });

  it('throws a ProviderError carrying the status code when Ollama answers with an error', async () => {
    stubFetch(new Response('model "llama3.2" not found', { status: 404 }));
    const adapter = new OllamaAdapter();

    const err = await adapter.chat({ model: 'llama3.2', userMessage: 'hi' }).catch((e) => e);

    expect(err).toBeInstanceOf(ProviderError);
    expect(err.provider).toBe('ollama');
    expect(err.statusCode).toBe(404);
    expect(err.message).toContain('Ollama API error 404');
  });

  it('runs locally at no cost', () => {
    expect(new OllamaAdapter().estimateCost('llama3.2', 1000, 1000)).toBe(0);
  });
});
