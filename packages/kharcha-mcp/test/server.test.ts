import { Client, StreamableHTTPClientTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { createMcpHandler, InMemoryTransport, type AuthInfo } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { confirmationCode, createKharchaServer, MemoryStore, type Expense, type LedgerStore } from "kharcha-mcp";

type Elicit = (message: string) => { action: "accept"; content: { confirm: boolean } } | { action: "decline" };

const text = (result: unknown) => ((result as CallToolResult).content?.[0] as { text?: string } | undefined)?.text ?? "";

async function overHttp(store: LedgerStore, options: { modern?: boolean; elicit?: Elicit; authInfo?: AuthInfo; scoped?: boolean } = {}) {
  const handler = createMcpHandler((ctx) =>
    createKharchaServer({ store, era: ctx.era, scopes: options.scoped ? { read: "kharcha:read", write: "kharcha:write" } : undefined }),
  );
  const client = new Client(
    { name: "test", version: "1" },
    { capabilities: options.elicit ? { elicitation: { form: {} } } : {}, versionNegotiation: { mode: options.modern ? "auto" : "legacy" } },
  );
  if (options.elicit) {
    const elicit = options.elicit;
    client.setRequestHandler("elicitation/create", async (request) => elicit((request.params as { message: string }).message));
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://kharcha.test/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init), options.authInfo ? { authInfo: options.authInfo } : undefined),
    }),
  );
  return client;
}

async function inMemory(store: LedgerStore, elicit?: Elicit) {
  const server = createKharchaServer({ store, era: "legacy" });
  const client = new Client({ name: "test", version: "1" }, { capabilities: elicit ? { elicitation: { form: {} } } : {} });
  if (elicit) client.setRequestHandler("elicitation/create", async (request) => elicit((request.params as { message: string }).message));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return client;
}

async function seeded() {
  const store = new MemoryStore();
  const setup = await overHttp(store);
  await setup.callTool({ name: "create_group", arguments: { name: "Goa", members: [{ name: "Asha" }, { name: "Ravi" }] } });
  const added = await setup.callTool({ name: "add_expense", arguments: { group: "goa", description: "Villa", amount: 1000, paidBy: "Asha" } });
  return { store, expenseId: (added.structuredContent as { id: string }).id };
}

describe("kharcha MCP server", () => {
  it("lists tools with annotations, resources and prompts", async () => {
    const client = await overHttp(new MemoryStore());
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "list_groups",
      "create_group",
      "add_members",
      "add_expense",
      "list_expenses",
      "get_balances",
      "record_settlement",
      "delete_expense",
    ]);
    expect(tools.find((tool) => tool.name === "delete_expense")?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((tool) => tool.name === "get_balances")?.annotations?.readOnlyHint).toBe(true);
    expect((await client.listPrompts()).prompts.map((prompt) => prompt.name)).toEqual(["settle-up", "monthly-summary"]);
    expect((await client.listResources()).resources.map((resource) => resource.uri)).toEqual(["kharcha://groups"]);
  });

  it("returns structured results and readable errors", async () => {
    const client = await overHttp(new MemoryStore());
    await client.callTool({ name: "create_group", arguments: { name: "Goa", members: [{ name: "Asha" }, { name: "Ravi" }] } });
    const bad = await client.callTool({ name: "add_expense", arguments: { group: "Goa", description: "x", amount: 10, paidBy: "Zara" } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/not a member/);
    await client.callTool({ name: "add_expense", arguments: { group: "Goa", description: "Villa", amount: 1000, paidBy: "Asha" } });
    const balances = await client.callTool({ name: "get_balances", arguments: { group: "goa" } });
    expect(balances.structuredContent).toMatchObject({ totalSpent: 1000, transfers: [{ from: "Ravi", to: "Asha", amount: 500 }] });
    const nulls = await client.callTool({
      name: "add_expense",
      arguments: { group: "Goa", description: "Chai", amount: 40, paidBy: "Ravi", participants: null, values: null, spentOn: null },
    });
    expect(nulls.isError).toBeFalsy();
    const invalid = await client.callTool({ name: "add_expense", arguments: { group: "Goa", amount: "lots" } });
    expect(invalid.isError).toBe(true);
  });

  it("hides internal errors from the model", async () => {
    const broken = new MemoryStore();
    broken.listGroups = async () => {
      throw new Error("database password is hunter2");
    };
    const client = await overHttp(broken);
    const result = await client.callTool({ name: "list_groups", arguments: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).not.toContain("hunter2");
  });

  it("reads the ledger resource and completes prompt arguments", async () => {
    const { store } = await seeded();
    const client = await overHttp(store);
    const listed = await client.listResources();
    const ledgerUri = listed.resources.find((resource) => resource.uri.endsWith("/ledger"))?.uri ?? "";
    const read = await client.readResource({ uri: ledgerUri });
    expect((read.contents[0] as { text: string }).text).toContain("Ravi owes ₹500.00");
    const completion = await client.complete({ ref: { type: "ref/prompt", name: "settle-up" }, argument: { name: "group", value: "g" } });
    expect(completion.completion.values).toEqual(["Goa"]);
  });

  describe("delete_expense confirmation", () => {
    it("falls back to a confirmation code when the client cannot ask the user", async () => {
      const { store, expenseId } = await seeded();
      const client = await overHttp(store);
      const first = await client.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId } });
      expect(text(first)).toMatch(/Not deleted yet/);
      expect((await store.listExpenses((await store.listGroups())[0].id)).length).toBe(1);
      const wrong = await client.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId, confirmationCode: "000000" } });
      expect(text(wrong)).toMatch(/Not deleted yet/);
      const expense = (await store.listExpenses((await store.listGroups())[0].id))[0] as Expense;
      const done = await client.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId, confirmationCode: confirmationCode(expense) } });
      expect(text(done)).toMatch(/^Deleted/);
    });

    it("asks through elicitation on a 2025 connection and respects a decline", async () => {
      const { store, expenseId } = await seeded();
      const asked: string[] = [];
      const declining = await inMemory(store, (message) => {
        asked.push(message);
        return { action: "decline" };
      });
      const kept = await declining.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId } });
      expect(text(kept)).toMatch(/did not confirm/);
      expect(asked[0]).toContain("Villa");
      const accepting = await inMemory(store, () => ({ action: "accept", content: { confirm: true } }));
      const gone = await accepting.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId } });
      expect(text(gone)).toMatch(/^Deleted/);
    });

    it("treats an unticked box as a refusal", async () => {
      const { store, expenseId } = await seeded();
      const client = await inMemory(store, () => ({ action: "accept", content: { confirm: false } }));
      const kept = await client.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId } });
      expect(text(kept)).toMatch(/did not confirm/);
    });

    it("uses input_required on a 2026-07-28 connection", async () => {
      const { store, expenseId } = await seeded();
      const asked: string[] = [];
      const client = await overHttp(store, {
        modern: true,
        elicit: (message) => {
          asked.push(message);
          return { action: "accept", content: { confirm: true } };
        },
      });
      const gone = await client.callTool({ name: "delete_expense", arguments: { group: "Goa", expenseId } });
      expect(text(gone)).toMatch(/^Deleted/);
      expect(asked).toHaveLength(1);
    });
  });

  it("enforces per-tool scopes when the server is scoped", async () => {
    const { store } = await seeded();
    const readOnly: AuthInfo = { token: "t", clientId: "c", scopes: ["kharcha:read"], expiresAt: Math.floor(Date.now() / 1000) + 600 };
    const client = await overHttp(store, { authInfo: readOnly, scoped: true });
    const read = await client.callTool({ name: "get_balances", arguments: { group: "Goa" } });
    expect(read.isError).toBeFalsy();
    await expect(
      client.callTool({ name: "create_group", arguments: { name: "New", members: [{ name: "A" }, { name: "B" }] } }),
    ).rejects.toThrow();
  });
});
