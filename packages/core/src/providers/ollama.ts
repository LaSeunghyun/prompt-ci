import type { ProviderAdapter, ChatRequest, ChatResponse } from '../types.js';
import { ProviderError } from './base.js';

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

// Request body for Ollama's OpenAI-compatible endpoint (/v1/chat/completions).
// Its fields are the OpenAI ones — temperature, top_p and max_tokens belong at
// the top level. (`options` / `num_predict` are only read by the native /api/chat.)
interface OllamaRequest {
  model: string;
  messages: OllamaMessage[];
  stream: false;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
}

interface OllamaResponse {
  choices: Array<{
    message: { content: string };
    finish_reason: string;
  }>;
  // Some Ollama versions omit usage on the OpenAI-compatible endpoint.
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export interface OllamaAdapterOptions {
  baseUrl?: string;
}

const DEFAULT_BASE_URL = 'http://localhost:11434';

/**
 * OLLAMA_HOST is documented as host:port without a scheme, while a config
 * baseUrl usually carries http://. Accept both and drop trailing slashes.
 */
function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_BASE_URL;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export class OllamaAdapter implements ProviderAdapter {
  readonly name = 'ollama';

  private readonly baseUrl: string;

  constructor(options: OllamaAdapterOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const messages: OllamaMessage[] = [];

    if (request.system) {
      messages.push({ role: 'system', content: request.system });
    }
    messages.push({ role: 'user', content: request.userMessage });

    const body: OllamaRequest = {
      model: request.model,
      messages,
      stream: false,
    };

    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.topP !== undefined) body.top_p = request.topP;
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;

    const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new ProviderError(
        `Ollama API error ${response.status}: ${text}`,
        this.name,
        response.status,
      );
    }

    const data = (await response.json()) as OllamaResponse;
    const choice = data.choices?.[0];
    const usage = data.usage;
    const promptTokens = usage?.prompt_tokens ?? 0;
    const completionTokens = usage?.completion_tokens ?? 0;

    return {
      content: choice?.message?.content ?? '',
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: usage?.total_tokens ?? promptTokens + completionTokens,
      },
      finishReason: choice?.finish_reason ?? 'unknown',
    };
  }

  estimateCost(_model: string, _inputTokens: number, _outputTokens: number): number {
    // Ollama runs locally - no cost
    return 0;
  }
}
