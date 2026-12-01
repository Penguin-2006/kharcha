import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileOAuthProvider, LlmError, OpenAICompatibleLlm, toToolSpecs } from "kharcha-agent";

function fakeFetch(responses: Array<() => Response>) {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)) });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next();
  }) as unknown as typeof fetch;
  return { fetcher, requests };
}

const completion = (message: object) =>
  new Response(JSON.stringify({ model: "m", choices: [{ message }], usage: { prompt_tokens: 7, completion_tokens: 3 } }), { status: 200 });

describe("OpenAICompatibleLlm", () => {
  it("sends tools and parses tool calls", async () => {
    const { fetcher, requests } = fakeFetch([
      () => completion({ content: null, tool_calls: [{ id: "1", type: "function", function: { name: "get_balances", arguments: "{}" } }] }),
    ]);
    const llm = new OpenAICompatibleLlm({ apiKey: "k", model: "m", fetch: fetcher });
    const specs = toToolSpecs([{ name: "get_balances", description: "d", inputSchema: { type: "object", $schema: "x" } as never }]);
    const reply = await llm.chat([{ role: "user", content: "hi" }], specs);
    expect(reply.toolCalls[0].function.name).toBe("get_balances");
    expect(reply.usage).toEqual({ promptTokens: 7, completionTokens: 3 });
    expect(requests[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(JSON.stringify(requests[0].body.tools)).not.toContain("$schema");
  });

  it("retries rate limits and server errors", async () => {
    const { fetcher, requests } = fakeFetch([
      () => new Response("slow down", { status: 429, headers: { "retry-after": "0.01" } }),
      () => new Response("oops", { status: 503 }),
      () => completion({ content: "fine" }),
    ]);
    const llm = new OpenAICompatibleLlm({ apiKey: "k", model: "m", fetch: fetcher });
    const reply = await llm.chat([{ role: "user", content: "hi" }], []);
    expect(reply.content).toBe("fine");
    expect(requests).toHaveLength(3);
  });

  it("does not retry a daily quota error", async () => {
    const { fetcher, requests } = fakeFetch([() => new Response("Rate limit reached for tokens per day (TPD)", { status: 429 })]);
    const llm = new OpenAICompatibleLlm({ apiKey: "k", model: "m", fetch: fetcher });
    await expect(llm.chat([{ role: "user", content: "hi" }], [])).rejects.toBeInstanceOf(LlmError);
    expect(requests).toHaveLength(1);
  });
});

describe("FileOAuthProvider", () => {
  it("stores credentials per server and per issuer in a private file", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "kharcha-auth-")), "auth.json");
    const a = new FileOAuthProvider({ serverUrl: "https://a.example/mcp", file });
    const b = new FileOAuthProvider({ serverUrl: "https://b.example/mcp", file });
    await a.saveClientInformation({ client_id: "abc" }, { issuer: "https://a.example/api/auth" } as never);
    await a.saveTokens({ access_token: "t1", token_type: "Bearer" });
    expect(await a.clientInformation({ issuer: "https://a.example/api/auth" } as never)).toEqual({ client_id: "abc" });
    expect(await a.clientInformation({ issuer: "https://evil.example" } as never)).toBeUndefined();
    expect(await b.tokens()).toBeUndefined();
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
    await a.signOut();
    expect(await a.tokens()).toBeUndefined();
  });

  it("only accepts a callback with the matching state", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "kharcha-auth-")), "auth.json");
    const provider = new FileOAuthProvider({ serverUrl: "https://a.example/mcp", file, port: 18_765, onAuthorizationUrl: () => undefined });
    const state = provider.state();
    provider.redirectToAuthorization(new URL("https://a.example/authorize"));
    const waiting = provider.waitForCallback(5_000).catch((error: Error) => error);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const bad = await fetch("http://127.0.0.1:18765/callback?code=x&state=wrong");
    expect(bad.status).toBe(400);
    expect(String(await waiting)).toMatch(/state did not match/);
    const second = provider.state();
    expect(second).not.toBe(state);
    provider.redirectToAuthorization(new URL("https://a.example/authorize"));
    const good = provider.waitForCallback(5_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fetch(`http://127.0.0.1:18765/callback?code=abc&state=${second}`);
    expect((await good).get("code")).toBe("abc");
  });
});
