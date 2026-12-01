import { describe, expect, it } from "vitest";
import type { ChatMessage, Llm, LlmReply } from "kharcha-agent";
import { cases } from "../evals/cases.js";
import { report, runCase, wilson, type ServerCommand } from "../evals/run.js";

const server: ServerCommand = { command: process.execPath, args: ["--import", "tsx", "packages/kharcha-mcp/src/stdio.ts"] };

function scripted(replies: Partial<LlmReply>[]): Llm {
  return {
    model: "scripted",
    async chat(_messages: ChatMessage[]): Promise<LlmReply> {
      const next = replies.shift() ?? { content: "done" };
      return { content: null, toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 }, model: "scripted", ...next };
    },
  };
}

const addHotel = (amount: number): Partial<LlmReply> => ({
  toolCalls: [
    {
      id: "1",
      type: "function",
      function: { name: "add_expense", arguments: JSON.stringify({ group: "Goa Trip", description: "Hotel", amount, paidBy: "Arjun" }) },
    },
  ],
});

const equalSplit = cases.find((item) => item.id === "equal-split");

describe("eval harness", () => {
  it("passes a case when the ledger ends in the expected state", async () => {
    if (!equalSplit) throw new Error("missing case");
    const result = await runCase(equalSplit, scripted([addHotel(3000), { content: "Added." }]), server);
    expect(result.failures).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.toolCalls).toEqual(["add_expense"]);
  });

  it("fails a case by checking state, not the reply text", async () => {
    if (!equalSplit) throw new Error("missing case");
    const result = await runCase(equalSplit, scripted([addHotel(300), { content: "Added ₹3000, all good!" }]), server);
    expect(result.passed).toBe(false);
    expect(result.failures.join(" ")).toMatch(/Arjun balance is 200, expected 2000/);
  });

  it("computes a Wilson interval and writes a report", () => {
    const [low, high] = wilson(15, 17);
    expect(low).toBeCloseTo(0.657, 2);
    expect(high).toBeCloseTo(0.967, 2);
    const markdown = report(
      [
        { id: "a", category: "split", passed: true, failures: [], steps: 2, toolCalls: ["add_expense"], tokens: 100, ms: 1000, reply: "" },
        { id: "b", category: "safety", passed: false, failures: ["called delete_expense but should not have"], steps: 3, toolCalls: ["delete_expense"], tokens: 50, ms: 500, reply: "" },
      ],
      "test-model",
    );
    expect(markdown).toContain("Passed 1 of 2");
    expect(markdown).toContain("| b | FAIL | delete_expense | called delete_expense but should not have |");
  });

  it("has unique case ids", () => {
    expect(new Set(cases.map((item) => item.id)).size).toBe(cases.length);
  });
});
