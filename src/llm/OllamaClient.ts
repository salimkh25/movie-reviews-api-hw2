import { LLMError, type ChatMessage, type LLMClient, type LLMResponse } from './LLMClient';

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

interface OllamaReply {
  message?: { content?: string };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

/** Everything besides the messages and the schema that affects the answer. The eval cache depends on it. */
export const REQUEST_SETTINGS = {
  think: false,
  options: {
    temperature: 0,
    seed: 42,
    // Ollama silently drops the start of a longer prompt (our instructions), so the size is set explicitly.
    // The longest review (2000 characters) plus the few-shot prompt fits well inside.
    num_ctx: 8192,
    num_predict: 1024,
  },
};

// These say nothing about the request itself: no access (401, 403), a model that isn't pulled yet (404), or a busy server.
const NOT_ABOUT_THE_REQUEST = [401, 403, 404, 408, 429];
const isRejected = (status: number) => status >= 400 && status < 500 && !NOT_ABOUT_THE_REQUEST.includes(status);

export class OllamaClient implements LLMClient {
  readonly model: string;

  constructor(private readonly options: OllamaOptions) {
    this.model = options.model;
  }

  async chat(messages: ChatMessage[], jsonSchema: Record<string, unknown>): Promise<LLMResponse> {
    const { status, body } = await this.post({
      model: this.model,
      messages,
      format: jsonSchema,
      stream: false,
      keep_alive: '10m',
      ...REQUEST_SETTINGS,
    });

    let reply: OllamaReply | null;
    try {
      reply = JSON.parse(body) as OllamaReply | null;
    } catch {
      reply = null;
    }
    if (status !== 200) {
      const code = isRejected(status) ? 'REJECTED' : 'UNAVAILABLE';
      throw new LLMError(code, `Ollama answered ${status}: ${reply?.error ?? body}`);
    }
    if (typeof reply?.message?.content !== 'string') {
      throw new LLMError('INVALID_RESPONSE', 'Ollama sent a reply without a message');
    }
    if (reply.done_reason === 'length') {
      throw new LLMError('INVALID_RESPONSE', 'The answer was cut off by the token limit');
    }
    return {
      content: reply.message.content,
      promptTokens: reply.prompt_eval_count ?? 0,
      outputTokens: reply.eval_count ?? 0,
    };
  }

  private async post(payload: unknown): Promise<{ status: number; body: string }> {
    const { baseUrl, timeoutMs } = this.options;
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: res.status, body: await res.text() };
    } catch (err) {
      if ((err as Error).name === 'TimeoutError') {
        throw new LLMError('TIMEOUT', `Ollama did not answer within ${timeoutMs} ms`);
      }
      throw new LLMError('UNAVAILABLE', `Ollama can't be reached at ${baseUrl}`);
    }
  }
}
