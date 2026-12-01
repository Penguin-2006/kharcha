import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type TraceEvent =
  | { type: "session_start"; transport: string; server: string; model: string; tools: string[] }
  | { type: "user"; text: string }
  | { type: "llm"; step: number; ms: number; promptTokens: number; completionTokens: number; toolCalls: string[]; text: string | null }
  | { type: "tool_call"; step: number; name: string; args: unknown }
  | { type: "tool_result"; step: number; name: string; ms: number; isError: boolean; preview: string }
  | { type: "approval"; name: string; approved: boolean }
  | { type: "elicitation"; message: string; action: string }
  | { type: "turn_end"; steps: number; promptTokens: number; completionTokens: number; reason: string }
  | { type: "error"; message: string };

export interface Tracer {
  readonly file?: string;
  record(event: TraceEvent): void;
}

export const noopTracer: Tracer = { record: () => undefined };

export function defaultTraceDir(): string {
  return process.env.KHARCHA_TRACE_DIR || join(homedir(), ".kharcha", "traces");
}

export class JsonlTracer implements Tracer {
  readonly file: string;
  private readonly sessionId: string;

  constructor(directory = defaultTraceDir()) {
    mkdirSync(directory, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.sessionId = stamp;
    this.file = join(directory, `${stamp}.jsonl`);
  }

  record(event: TraceEvent): void {
    try {
      appendFileSync(this.file, `${JSON.stringify({ ts: new Date().toISOString(), session: this.sessionId, ...event })}\n`);
    } catch {
      return;
    }
  }
}
