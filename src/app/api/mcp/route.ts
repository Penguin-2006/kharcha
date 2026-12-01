import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { createKharchaServer } from "kharcha-mcp";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { MCP_RESOURCE, SCOPES } from "@/lib/env";
import { PostgresStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const mcpHandler = createMcpHandler((ctx) => {
  const userId = ctx.authInfo?.extra?.userId;
  if (typeof userId !== "string" || !userId) throw new Error("Missing user id on an authenticated request");
  return createKharchaServer({
    store: new PostgresStore(db, userId),
    scopes: SCOPES,
    era: ctx.era,
    onError: (error) => console.error("kharcha tool error", error),
  });
});

function toAuthInfo(token: string, claims: Record<string, unknown>): AuthInfo {
  const scope = typeof claims.scope === "string" ? claims.scope : "";
  return {
    token,
    clientId: String(claims.azp ?? claims.client_id ?? "unknown"),
    scopes: scope.split(" ").filter(Boolean),
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    resource: new URL(MCP_RESOURCE),
    extra: { userId: claims.sub },
  };
}

const protectedHandler = requireMcpAuth(
  auth,
  (request, claims) => {
    if (typeof claims.sub !== "string") {
      return Response.json({ error: "invalid_token", error_description: "Token has no user" }, { status: 401 });
    }
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    return mcpHandler.fetch(request, { authInfo: toAuthInfo(token, claims) });
  },
  { resource: MCP_RESOURCE, challengeScopes: [SCOPES.read, SCOPES.write] },
);

export function POST(request: Request) {
  return protectedHandler(request);
}

function methodNotAllowed() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}

export { methodNotAllowed as GET, methodNotAllowed as DELETE };
