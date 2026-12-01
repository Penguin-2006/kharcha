import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectHttp, FileOAuthProvider, type McpConnection } from "kharcha-agent";

const base = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const mcpUrl = `${base}/api/mcp`;
const authDir = mkdtempSync(join(tmpdir(), "kharcha-e2e-"));

function cookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function json(response: Response): Promise<{ url?: string; redirect?: boolean }> {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`Expected JSON from ${response.url} but got ${response.status}: ${body.slice(0, 200)}`);
  }
}

async function actAsBrowser(authorizeUrl: URL, email: string, scope: string | undefined) {
  const start = await fetch(authorizeUrl, { redirect: "manual", headers: { accept: "text/html" } });
  const signIn = new URL(start.status === 302 ? (start.headers.get("location") ?? "") : ((await json(start)).url ?? ""), base);
  assert.equal(signIn.pathname, "/sign-in", "authorize should send a signed-out user to /sign-in");
  const signUp = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email, password: "password-123", name: email.split("@")[0], oauth_query: signIn.search.slice(1) }),
  });
  const cookie = cookieHeader(signUp);
  const consent = new URL((await json(signUp)).url ?? "", base);
  assert.equal(consent.pathname, "/consent", "sign-up should continue to the consent page");
  const page = await fetch(consent, { headers: { cookie } });
  assert.match(await page.text(), /to Kharcha\?/, "consent page should render");
  const decision = await fetch(`${base}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, cookie },
    body: JSON.stringify({ accept: true, scope, oauth_query: consent.search.slice(1) }),
  });
  const decided = await json(decision);
  const callback = decided.url;
  if (!callback?.startsWith("http://127.0.0.1:")) {
    throw new Error(`Consent should redirect to the loopback callback, got ${decision.status} ${JSON.stringify(decided)}`);
  }
  await fetch(callback);
}

async function connectAs(label: string, scope?: string): Promise<{ connection: McpConnection; provider: FileOAuthProvider }> {
  const email = `${label}-${Date.now()}@example.com`;
  let flow: Promise<unknown> = Promise.resolve();
  const provider = new FileOAuthProvider({
    serverUrl: mcpUrl,
    file: join(authDir, `${label}.json`),
    port: 8790 + Math.floor(Math.random() * 100),
    onAuthorizationUrl: (url) => {
      flow = actAsBrowser(url, email, scope).catch((error: unknown) => {
        console.error("browser step failed:", error);
        return error;
      });
    },
  });
  const connection = await connectHttp({
    url: mcpUrl,
    authProvider: provider,
    onElicit: async () => ({ action: "accept", content: { confirm: true } }),
  });
  const failure = await flow;
  if (failure) throw failure;
  return { connection, provider };
}

function text(result: { content?: { type: string; text?: string }[] }): string {
  return result.content?.find((block) => block.type === "text")?.text ?? "";
}

async function rawToolCall(token: string, name: string, args: Record<string, unknown>) {
  return fetch(mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
}

async function main() {
  const anonymous = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(anonymous.status, 401, "anonymous requests must be rejected");
  assert.match(anonymous.headers.get("www-authenticate") ?? "", /resource_metadata=/);
  const metadata = (await (await fetch(`${base}/.well-known/oauth-protected-resource/api/mcp`)).json()) as { resource: string };
  assert.equal(metadata.resource, mcpUrl);
  console.log("ok  discovery: 401 challenge and protected resource metadata");

  const alice = await connectAs("alice");
  assert.equal(alice.connection.tools.length, 8);
  console.log("ok  alice signed in through OAuth and sees 8 tools");

  const created = await alice.connection.call("create_group", {
    name: "Goa Trip",
    members: [{ name: "Alice", upiId: "alice@okicici" }, { name: "Bob" }, { name: "Chitra" }],
  });
  assert.ok(!created.isError, text(created));
  const groupId = (created.structuredContent as { id: string }).id;
  await alice.connection.call("add_expense", { group: "Goa Trip", description: "Villa", amount: 9000, paidBy: "Bob" });
  await alice.connection.call("add_expense", { group: "Goa Trip", description: "Scooters", amount: 1500, paidBy: "Alice", splitType: "shares", values: { Alice: 1, Bob: 1, Chitra: 1 } });
  const balances = await alice.connection.call("get_balances", { group: "goa trip" });
  const report = balances.structuredContent as { balances: { name: string; net: number }[]; transfers: { from: string; to: string; amount: number }[] };
  assert.deepEqual(
    Object.fromEntries(report.balances.map((row) => [row.name, row.net])),
    { Alice: -2000, Bob: 5500, Chitra: -3500 },
  );
  assert.equal(report.transfers.length, 2);
  console.log("ok  ledger math over HTTP: balances and a two-payment settle-up plan");

  const listed = await alice.connection.call("list_expenses", { group: "Goa Trip" });
  const expenseId = (listed.structuredContent as { expenses: { id: string }[] }).expenses[0].id;
  const removed = await alice.connection.call("delete_expense", { group: "Goa Trip", expenseId });
  assert.match(text(removed), /^Deleted/);
  console.log("ok  delete asked the user through elicitation, then deleted");

  const bob = await connectAs("bob");
  const peek = await bob.connection.call("get_balances", { group: groupId });
  assert.ok(peek.isError, "another user must not read alice's group");
  const groups = await bob.connection.call("list_groups", {});
  assert.match(text(groups), /No groups yet/);
  console.log("ok  isolation: bob cannot see alice's group, even by id");

  const reader = await connectAs("reader", "kharcha:read offline_access");
  const token = (await reader.provider.tokens())?.access_token ?? "";
  assert.ok(token);
  const readOk = await rawToolCall(token, "list_groups", {});
  assert.equal(readOk.status, 200);
  const writeDenied = await rawToolCall(token, "create_group", { name: "X", members: [{ name: "A" }, { name: "B" }] });
  assert.equal(writeDenied.status, 403, "a read-only token must not write");
  assert.match(writeDenied.headers.get("www-authenticate") ?? "", /insufficient_scope/);
  console.log("ok  least privilege: read-only consent can read but gets 403 on writes");

  await Promise.all([alice.connection.close(), bob.connection.close(), reader.connection.close()]);
  console.log("\nAll end-to-end checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
