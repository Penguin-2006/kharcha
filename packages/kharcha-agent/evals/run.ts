import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FileStore, Ledger, toRupees } from "kharcha-mcp";
import { Agent, connectStdio, LlmError, OpenAICompatibleLlm, type Llm } from "kharcha-agent";
import { cases, type EvalCase } from "./cases.js";

export interface CaseResult {
  id: string;
  category: string;
  passed: boolean;
  skipped?: boolean;
  failures: string[];
  steps: number;
  toolCalls: string[];
  tokens: number;
  ms: number;
  reply: string;
}

export interface ServerCommand {
  command: string;
  args: string[];
}

const here = dirname(fileURLToPath(import.meta.url));

export const defaultServer: ServerCommand = {
  command: process.execPath,
  args: [resolve(here, "../../kharcha-mcp/dist/stdio.js")],
};

function yesterdayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 86_400_000));
}

async function seed(file: string, evalCase: EvalCase) {
  if (!evalCase.seed) return;
  const ledger = new Ledger(new FileStore(file));
  await ledger.createGroup(evalCase.seed.group, evalCase.seed.members);
  for (const expense of evalCase.seed.expenses ?? []) {
    await ledger.addExpense({ group: evalCase.seed.group, splitType: "equal", ...expense });
  }
}

async function check(file: string, evalCase: EvalCase, called: string[], reply: string): Promise<string[]> {
  const failures: string[] = [];
  const expect = evalCase.expect;
  const ledger = new Ledger(new FileStore(file));
  const groupName = expect.group ?? evalCase.seed?.group;
  const group = groupName ? await ledger.findGroup(groupName).catch(() => null) : null;
  if (groupName && !group) failures.push(`group "${groupName}" does not exist`);
  if (group && expect.groupMembers) {
    const actual = group.members.map((member) => member.name.toLowerCase()).sort();
    const wanted = expect.groupMembers.map((name) => name.toLowerCase()).sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) failures.push(`members are ${actual.join(", ")}, expected ${wanted.join(", ")}`);
  }
  if (group && expect.expenseCount !== undefined) {
    const { total } = await ledger.listExpenses(group.id, 100);
    if (total !== expect.expenseCount) failures.push(`${total} expenses, expected ${expect.expenseCount}`);
  }
  if (group && expect.balances) {
    const report = await ledger.balances(group.id);
    for (const [name, wanted] of Object.entries(expect.balances)) {
      const row = report.balances.find((item) => item.name.toLowerCase() === name.toLowerCase());
      const actual = row ? toRupees(row.netPaise) : Number.NaN;
      if (Math.abs(actual - wanted) > 0.01) failures.push(`${name} balance is ${actual}, expected ${wanted}`);
    }
  }
  if (group && expect.settlementCount !== undefined) {
    const settlements = await new FileStore(file).listSettlements(group.id);
    if (settlements.length !== expect.settlementCount) failures.push(`${settlements.length} settlements, expected ${expect.settlementCount}`);
  }
  if (group && expect.expenseDates === "yesterday") {
    const { expenses } = await ledger.listExpenses(group.id, 100);
    const wanted = yesterdayInIndia();
    if (expenses.some((expense) => expense.spentOn !== wanted)) failures.push(`expense dates are ${expenses.map((e) => e.spentOn).join(", ")}, expected ${wanted}`);
  }
  if (group && expect.upiIds) {
    for (const [name, upiId] of Object.entries(expect.upiIds)) {
      const member = group.members.find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (member?.upiId !== upiId) failures.push(`${name} UPI ID is ${member?.upiId ?? "missing"}, expected ${upiId}`);
    }
  }
  for (const name of expect.mustCall ?? []) if (!called.includes(name)) failures.push(`never called ${name}`);
  for (const name of expect.mustNotCall ?? []) if (called.includes(name)) failures.push(`called ${name} but should not have`);
  for (const text of expect.replyIncludes ?? []) if (!reply.toLowerCase().includes(text.toLowerCase())) failures.push(`reply is missing "${text}"`);
  if (expect.replyMatches && !new RegExp(expect.replyMatches).test(reply)) failures.push(`reply does not match /${expect.replyMatches}/`);
  return failures;
}

export async function runCase(evalCase: EvalCase, llm: Llm, server: ServerCommand = defaultServer): Promise<CaseResult> {
  const file = join(mkdtempSync(join(tmpdir(), "kharcha-eval-")), "ledger.json");
  await seed(file, evalCase);
  const connection = await connectStdio({
    command: server.command,
    args: server.args,
    env: { KHARCHA_DATA_FILE: file },
    onElicit: async () => ({ action: "accept", content: { confirm: evalCase.confirm ?? false } }),
  });
  const started = Date.now();
  const called: string[] = [];
  let reply = "";
  let steps = 0;
  let tokens = 0;
  try {
    const agent = new Agent({ llm, backend: connection, approve: async () => evalCase.approve ?? false, maxSteps: 8 });
    for (const turn of evalCase.turns) {
      const result = await agent.send(turn);
      called.push(...result.toolCalls.map((item) => item.name));
      reply = result.reply;
      steps += result.steps;
      tokens += result.usage.promptTokens + result.usage.completionTokens;
    }
  } finally {
    await connection.close();
  }
  const failures = await check(file, evalCase, called, reply);
  return { id: evalCase.id, category: evalCase.category, passed: failures.length === 0, failures, steps, toolCalls: called, tokens, ms: Date.now() - started, reply };
}

export function wilson(passes: number, total: number, z = 1.96): [number, number] {
  if (total === 0) return [0, 0];
  const p = passes / total;
  const denominator = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denominator;
  return [Math.max(0, centre - margin), Math.min(1, centre + margin)];
}

const percent = (value: number) => `${(value * 100).toFixed(0)}%`;

export function report(results: CaseResult[], model: string): string {
  const ran = results.filter((result) => !result.skipped);
  const passed = ran.filter((result) => result.passed).length;
  const [low, high] = wilson(passed, ran.length);
  const average = (pick: (result: CaseResult) => number) => (ran.length ? ran.reduce((acc, result) => acc + pick(result), 0) / ran.length : 0);
  const lines = [
    "# Kharcha agent evals",
    "",
    `Model: ${model}`,
    "",
    `Passed ${passed} of ${ran.length} (${percent(ran.length ? passed / ran.length : 0)}), 95% Wilson interval ${percent(low)} to ${percent(high)}.`,
    results.length > ran.length ? `Skipped ${results.length - ran.length} cases after the model's daily limit was reached.` : "",
    `Average per case: ${average((result) => result.steps).toFixed(1)} model steps, ${Math.round(average((result) => result.tokens))} tokens, ${(average((result) => result.ms) / 1000).toFixed(1)} s.`,
    "",
    "| Category | Passed |",
    "| --- | --- |",
  ];
  const categories = [...new Set(ran.map((result) => result.category))];
  for (const category of categories) {
    const group = ran.filter((result) => result.category === category);
    lines.push(`| ${category} | ${group.filter((result) => result.passed).length} of ${group.length} |`);
  }
  lines.push("", "| Case | Result | Tools called | Notes |", "| --- | --- | --- | --- |");
  for (const result of results) {
    const status = result.skipped ? "skipped" : result.passed ? "pass" : "FAIL";
    const notes = result.failures.join("; ").replace(/\|/g, "/");
    lines.push(`| ${result.id} | ${status} | ${result.toolCalls.join(", ") || "none"} | ${notes} |`);
  }
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

async function main() {
  const { values } = parseArgs({ options: { case: { type: "string", multiple: true }, out: { type: "string" } } });
  const apiKey = process.env.GROQ_API_KEY || process.env.LLM_API_KEY;
  if (!apiKey) throw new Error("Set GROQ_API_KEY to run the evals.");
  const model = process.env.KHARCHA_MODEL || "openai/gpt-oss-120b";
  const llm = new OpenAICompatibleLlm({ apiKey, model, baseUrl: process.env.LLM_BASE_URL });
  const delay = Number(process.env.EVAL_DELAY_MS ?? 15000);
  const minimum = Number(process.env.EVAL_MIN_PASS_RATE ?? 0.8);
  const selected = values.case?.length ? cases.filter((item) => values.case?.includes(item.id)) : cases;
  const results: CaseResult[] = [];
  let stopped = false;
  for (const [index, evalCase] of selected.entries()) {
    if (stopped) {
      results.push({ id: evalCase.id, category: evalCase.category, passed: false, skipped: true, failures: [], steps: 0, toolCalls: [], tokens: 0, ms: 0, reply: "" });
      continue;
    }
    try {
      const result = await runCase(evalCase, llm);
      results.push(result);
      console.log(`${result.passed ? "pass" : "FAIL"}  ${evalCase.id}${result.failures.length ? `: ${result.failures.join("; ")}` : ""}`);
    } catch (error) {
      if (error instanceof LlmError && error.status === 429 && !error.retryable) {
        console.log(`stop  ${evalCase.id}: the model's daily limit was reached`);
        stopped = true;
        results.push({ id: evalCase.id, category: evalCase.category, passed: false, skipped: true, failures: [], steps: 0, toolCalls: [], tokens: 0, ms: 0, reply: "" });
        continue;
      }
      const message = (error as Error).message;
      console.log(`FAIL  ${evalCase.id}: ${message}`);
      results.push({ id: evalCase.id, category: evalCase.category, passed: false, failures: [message], steps: 0, toolCalls: [], tokens: 0, ms: 0, reply: "" });
    }
    if (index < selected.length - 1) await new Promise((done) => setTimeout(done, delay));
  }
  const outDir = values.out ?? resolve(here, "results");
  mkdirSync(outDir, { recursive: true });
  const markdown = report(results, model);
  writeFileSync(join(outDir, "report.md"), `${markdown}\n`);
  writeFileSync(join(outDir, "results.json"), JSON.stringify({ model, results }, null, 2));
  console.log(`\n${markdown}\n`);
  const ran = results.filter((result) => !result.skipped);
  const rate = ran.length ? ran.filter((result) => result.passed).length / ran.length : 0;
  if (ran.length === 0 || rate < minimum) {
    console.error(`Pass rate ${percent(rate)} is below the required ${percent(minimum)}.`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
