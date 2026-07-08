import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Provider-agnostic LLM access. One interface, three providers (plan §6):
 *   AI_PROVIDER = anthropic (default) | openai | gemini
 *   AI_API_KEY  = provider key
 *   AI_MODEL    = optional model override
 *   AI_BASE_URL = optional endpoint override (used by tests to run a mock)
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(private readonly config: ConfigService) {}

  get configured(): boolean {
    return !!this.config.get<string>('AI_API_KEY');
  }

  private assertConfigured() {
    if (!this.configured) {
      throw new ServiceUnavailableException(
        'AI is not configured. Set AI_API_KEY (and optionally AI_PROVIDER/AI_MODEL) in apps/backend/.env',
      );
    }
  }

  /** Single-turn completion. */
  async complete(system: string, user: string, maxTokens = 1024): Promise<string> {
    this.assertConfigured();
    const provider = this.config.get<string>('AI_PROVIDER') ?? 'anthropic';
    switch (provider) {
      case 'openai':
        return this.openai(system, user, maxTokens);
      case 'gemini':
        return this.gemini(system, user, maxTokens);
      default:
        return this.anthropic(system, user, maxTokens);
    }
  }

  /**
   * Completion that must return JSON matching the caller's expectations.
   * Falls back to `fallback` if the model returns unparseable output.
   */
  async completeJson<T>(system: string, user: string, fallback: T, maxTokens = 1024): Promise<T> {
    const raw = await this.complete(
      system + '\nRespond with ONLY a valid JSON object. No prose, no code fences.',
      user,
      maxTokens,
    );
    try {
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start === -1 || end === -1) return fallback;
      return JSON.parse(raw.slice(start, end + 1)) as T;
    } catch {
      this.logger.warn(`LLM returned unparseable JSON: ${raw.slice(0, 200)}`);
      return fallback;
    }
  }

  private async anthropic(system: string, user: string, maxTokens: number): Promise<string> {
    const baseUrl = this.config.get<string>('AI_BASE_URL') ?? 'https://api.anthropic.com';
    const model = this.config.get<string>('AI_MODEL') ?? 'claude-haiku-4-5-20251001';
    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.config.getOrThrow<string>('AI_API_KEY'),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`Anthropic error ${res.status}: ${body.slice(0, 300)}`);
      throw new ServiceUnavailableException('AI provider request failed');
    }
    const data = (await res.json()) as { content: Array<{ type: string; text?: string }> };
    return data.content?.find((c) => c.type === 'text')?.text ?? '';
  }

  private async gemini(system: string, user: string, maxTokens: number): Promise<string> {
    const baseUrl =
      this.config.get<string>('AI_BASE_URL') ?? 'https://generativelanguage.googleapis.com';
    const model = this.config.get<string>('AI_MODEL') ?? 'gemini-2.5-flash';
    const key = this.config.getOrThrow<string>('AI_API_KEY');
    const res = await fetch(
      `${baseUrl}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      },
    );
    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`Gemini error ${res.status}: ${body.slice(0, 300)}`);
      throw new ServiceUnavailableException('AI provider request failed');
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    );
  }

  private async openai(system: string, user: string, maxTokens: number): Promise<string> {
    const baseUrl = this.config.get<string>('AI_BASE_URL') ?? 'https://api.openai.com';
    const model = this.config.get<string>('AI_MODEL') ?? 'gpt-4o-mini';
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.getOrThrow<string>('AI_API_KEY')}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`OpenAI error ${res.status}: ${body.slice(0, 300)}`);
      throw new ServiceUnavailableException('AI provider request failed');
    }
    const data = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }
}
