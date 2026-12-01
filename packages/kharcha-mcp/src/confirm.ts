import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type ClientCapabilities,
  type InputRequiredResult,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";

export type Confirmation =
  | { status: "confirmed" }
  | { status: "declined" }
  | { status: "unavailable" }
  | { status: "pending"; result: InputRequiredResult };

const confirmSchema = z.object({ confirm: z.boolean().meta({ title: "Yes, delete it" }) });

function modernCapabilities(ctx: ServerContext): ClientCapabilities | undefined {
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  return envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
}

export async function confirmWithUser(
  server: McpServer,
  ctx: ServerContext,
  era: "legacy" | "modern",
  message: string,
): Promise<Confirmation> {
  if (era === "modern") {
    const view = inputResponse(ctx.mcpReq.inputResponses, "confirm");
    if (view.kind === "elicit") {
      const answer = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmSchema);
      return answer?.confirm === true ? { status: "confirmed" } : { status: "declined" };
    }
    if (!modernCapabilities(ctx)?.elicitation) return { status: "unavailable" };
    return {
      status: "pending",
      result: inputRequired({ inputRequests: { confirm: inputRequired.elicit({ message, requestedSchema: confirmSchema }) } }),
    };
  }
  if (!server.server.getClientCapabilities()?.elicitation) return { status: "unavailable" };
  try {
    const answer = await ctx.mcpReq.elicitInput(
      {
        mode: "form",
        message,
        requestedSchema: {
          type: "object",
          properties: { confirm: { type: "boolean", title: "Yes, delete it" } },
          required: ["confirm"],
        },
      },
      { timeout: 120_000 },
    );
    return answer.action === "accept" && answer.content?.confirm === true ? { status: "confirmed" } : { status: "declined" };
  } catch {
    return { status: "declined" };
  }
}
