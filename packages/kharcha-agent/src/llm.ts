export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmReply {
  content: string | null;
  toolCalls: ToolCall[];
  usage: Usage;
  model: string;
}

export interface Llm {
  readonly model: string;
  chat(messages: ChatMessage[], tools: ToolSpec[]): Promise<LlmReply>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface OpenAICompatibleOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  temperature?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(response: Response, attempt: number): number {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, 60_000);
  return Math.min(2 ** attempt * 1000, 20_000);
}

export class OpenAICompatibleLlm implements Llm {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly temperature: number;
  private readonly maxRetries: number;
  private readonly fetcher: typeof fetch;

  constructor(options: OpenAICompatibleOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.baseUrl = (options.baseUrl ?? "https://api.groq.com/openai/v1").replace(/\/$/, "");
    this.temperature = options.temperature ?? 0.1;
    this.maxRetries = options.maxRetries ?? 6;
    this.fetcher = options.fetch ?? fetch;
  }

  async chat(messages: ChatMessage[], tools: ToolSpec[]): Promise<LlmReply> {
    const body = JSON.stringify({
      model: this.model,
      messages,
      temperature: this.temperature,
      ...(tools.length ? { tools, tool_choice: "auto" } : {}),
    });
    for (let attempt = 0; ; attempt++) {
      const response = await this.fetcher(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          model?: string;
          choices: { message: { content: string | null; tool_calls?: ToolCall[] } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const message = data.choices[0]?.message ?? { content: null };
        return {
          content: message.content ?? null,
          toolCalls: message.tool_calls ?? [],
          usage: { promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0 },
          model: data.model ?? this.model,
        };
      }
      const text = await response.text();
      const dailyLimit = /per day|TPD|RPD/i.test(text);
      const retryable = (response.status === 429 && !dailyLimit) || response.status >= 500 || /tool_use_failed/.test(text);
      if (!retryable || attempt >= this.maxRetries) {
        throw new LlmError(`LLM request failed with ${response.status}: ${text.slice(0, 300)}`, response.status, retryable);
      }
      await sleep(retryDelay(response, attempt));
    }
  }
}
