import type { CallToolResult, Tool } from "@modelcontextprotocol/client";
import type { ToolSpec } from "./llm.js";

export const MAX_TOOL_OUTPUT = 6000;

function cleanSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return { type: "object", properties: {} };
  const { $schema: _ignored, ...rest } = schema as Record<string, unknown>;
  return { type: "object", properties: {}, ...rest };
}

export function toToolSpecs(tools: Tool[]): ToolSpec[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: (tool.description ?? tool.title ?? tool.name).slice(0, 1024),
      parameters: cleanSchema(tool.inputSchema),
    },
  }));
}

export function needsApproval(tool: Tool | undefined): boolean {
  if (!tool) return true;
  const hints = tool.annotations ?? {};
  if (hints.readOnlyHint === true) return false;
  return hints.destructiveHint !== false;
}

export function renderToolResult(result: CallToolResult): string {
  const parts: string[] = [];
  for (const block of result.content ?? []) {
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "resource" && "text" in block.resource) parts.push(String(block.resource.text));
    else parts.push(`[${block.type} content omitted]`);
  }
  let text = parts.join("\n").trim() || (result.structuredContent ? JSON.stringify(result.structuredContent) : "(empty result)");
  if (text.length > MAX_TOOL_OUTPUT) text = `${text.slice(0, MAX_TOOL_OUTPUT)}\n[truncated ${text.length - MAX_TOOL_OUTPUT} characters]`;
  return result.isError ? `ERROR: ${text}` : text;
}
