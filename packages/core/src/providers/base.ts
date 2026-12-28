export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/**
 * Strip secrets from provider error text before it reaches the run output or
 * CI logs.
 *
 * The configured API key is removed verbatim, whatever its format — OpenAI
 * keys start with `sk-`, but Azure and proxy keys often have no prefix. Any
 * remaining `sk-...` token is masked as well. Real keys contain hyphens and
 * underscores (`sk-proj-...`, `sk-ant-api03-...`), so those characters are
 * part of the token; the leading `\b` keeps ordinary words like `task-force`
 * from being masked.
 */
export function redactSecrets(text: string, apiKey?: string): string {
  let redacted = text;
  if (apiKey) {
    redacted = redacted.split(apiKey).join('[REDACTED]');
  }
  return redacted.replace(/\bsk-[A-Za-z0-9_-]+/g, '[REDACTED]');
}

/**
 * Infer the provider name from a model string.
 */
export function inferProvider(model: string): string {
  if (model.startsWith('gpt-') || model.startsWith('o1') || model.startsWith('o3') || model.startsWith('o4')) {
    return 'openai';
  }
  if (model.startsWith('claude-')) {
    return 'anthropic';
  }
  if (model.startsWith('gemini-') || model.startsWith('palm-')) {
    return 'google';
  }
  // Fall back to ollama for unknown/local models
  return 'ollama';
}
