import { z } from 'zod';
import { AiProviderError, LlmProvider, LlmRequest, LlmResponse } from './types';

const responseSchema = z.object({
  content: z.array(z.object({
    type: z.string(), text: z.string().optional(), name: z.string().optional(),
    input: z.record(z.unknown()).optional(),
  })).default([]),
  usage: z.object({
    input_tokens: z.number().int().nonnegative().safe(),
    output_tokens: z.number().int().nonnegative().safe(),
  }).optional(),
  stop_reason: z.string().nullish(),
});

export function parseAnthropicResponse(body: unknown): LlmResponse {
  const parsed = responseSchema.parse(body);
  return {
    text: parsed.content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('').trim(),
    toolCalls: parsed.content.flatMap((block) => block.type === 'tool_use' && block.name
      ? [{ name: block.name, input: block.input ?? {} }] : []),
    inputTokens: parsed.usage?.input_tokens ?? 0,
    outputTokens: parsed.usage?.output_tokens ?? 0,
    stopReason: parsed.stop_reason ?? null,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AnthropicProvider implements LlmProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl = 'https://api.anthropic.com',
  ) {}

  private input(req: LlmRequest) {
    return {
      model: this.model,
      system: req.system,
      messages: req.messages,
      ...(req.tools?.length ? { tools: req.tools } : {}),
    };
  }

  async countInputTokens(req: LlmRequest): Promise<number> {
    const response = await fetch(`${this.baseUrl}/v1/messages/count_tokens`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(this.input(req)),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new AiProviderError(`Anthropic token count failed (${response.status})`, response.status);
    const data: { input_tokens?: unknown } = await response.json();
    const count = data?.input_tokens;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
      throw new AiProviderError('Invalid Anthropic token count');
    }
    return count;
  }

  private headers() {
    return { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  }

  async chat(req: LlmRequest): Promise<LlmResponse> {
    const body = JSON.stringify({ ...this.input(req), max_tokens: req.maxTokens, temperature: req.temperature });
    let lastErr: Error | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl}/v1/messages`, {
          method: 'POST',
          headers: this.headers(),
          body,
          signal: AbortSignal.timeout(30000),
        });
        if (res.ok) {
          const data: unknown = await res.json();
          const parsed = responseSchema.required({ usage: true }).parse(data);
          return parseAnthropicResponse(parsed);
        }
        const retryable = res.status === 429 || res.status >= 500;
        throw new AiProviderError(`Anthropic API error ${res.status}`, res.status, retryable);
      } catch (e) {
        lastErr = e as Error;
        const retryable = e instanceof AiProviderError ? e.retryable : (e as Error).name === 'TimeoutError';
        if (!retryable || attempt === 1) break;
        await sleep(800);
      }
    }
    throw lastErr ?? new AiProviderError('Unknown AI error');
  }
}
