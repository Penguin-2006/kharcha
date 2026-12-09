#!/usr/bin/env node
import { createInterface, type Interface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { Agent, type ApprovalRequest } from "./agent.js";
import { OpenAICompatibleLlm } from "./llm.js";
import { connectHttp, connectStdio, type ElicitationAnswer, type ElicitationField, type ElicitationValue, type McpConnection } from "./mcp.js";
import { FileOAuthProvider, openInBrowser } from "./oauth.js";
import { JsonlTracer, noopTracer, type Tracer } from "./trace.js";

const HELP = `kharcha-agent: chat with your Kharcha ledger from the terminal

Usage:
  kharcha-agent --stdio "node packages/kharcha-mcp/dist/stdio.js"   use a local ledger
  kharcha-agent --url <server>/api/mcp  use your online Kharcha account (signs in with OAuth)
  kharcha-agent -p "who owes what in Goa Trip?"   ask one question and exit

Options:
  --url <url>        Streamable HTTP MCP server URL
  --stdio <command>  command that starts a stdio MCP server
  --model <name>     model name (default: openai/gpt-oss-120b, or KHARCHA_MODEL)
  --base-url <url>   OpenAI-compatible API base URL (default: Groq, or LLM_BASE_URL)
  -p, --prompt <text> run one prompt and exit
  --yes              approve risky tool calls without asking
  --no-trace         do not write a trace file
  --sign-out         forget saved sign-in for --url and exit
  -h, --help         show this help

Environment:
  GROQ_API_KEY (or LLM_API_KEY) is required.`;

const dim = (text: string) => (process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text);

function splitCommand(command: string): string[] {
  return command.match(/"[^"]*"|'[^']*'|\S+/g)?.map((part) => part.replace(/^["']|["']$/g, "")) ?? [];
}

async function ask(rl: Interface | null, question: string): Promise<string> {
  if (!rl) return "";
  return (await rl.question(question)).trim();
}

function approver(rl: Interface | null, autoApprove: boolean) {
  return async (request: ApprovalRequest) => {
    if (autoApprove) return true;
    console.log(`\nThe agent wants to run ${request.name} with ${JSON.stringify(request.args)}`);
    if (!rl) {
      console.log("No terminal to ask, so it was declined. Use --yes to allow it.");
      return false;
    }
    return /^y(es)?$/i.test(await ask(rl, "Allow this? [y/N] "));
  };
}

function elicitor(rl: Interface | null) {
  return async (message: string, fields: ElicitationField[]): Promise<ElicitationAnswer> => {
    console.log(`\nThe server is asking: ${message}`);
    if (!rl) return { action: "decline" };
    const content: Record<string, ElicitationValue> = {};
    for (const field of fields) {
      if (field.type === "boolean") {
        content[field.key] = /^y(es)?$/i.test(await ask(rl, `${field.title}? [y/N] `));
      } else {
        const answer = await ask(rl, `${field.title}: `);
        if (answer) content[field.key] = field.type === "number" || field.type === "integer" ? Number(answer) : answer;
      }
    }
    return { action: "accept", content };
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      stdio: { type: "string" },
      model: { type: "string" },
      "base-url": { type: "string" },
      prompt: { type: "string", short: "p" },
      yes: { type: "boolean", default: false },
      "no-trace": { type: "boolean", default: false },
      "sign-out": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values["sign-out"]) {
    if (!values.url) throw new Error("--sign-out needs --url");
    await new FileOAuthProvider({ serverUrl: new URL(values.url).toString() }).signOut();
    console.log("Signed out.");
    return;
  }
  const apiKey = process.env.GROQ_API_KEY || process.env.LLM_API_KEY;
  if (!apiKey) throw new Error("Set GROQ_API_KEY (free at console.groq.com) before running the agent.");

  const interactive = Boolean(process.stdin.isTTY);
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const tracer: Tracer = values["no-trace"] ? noopTracer : new JsonlTracer();
  const onElicit = elicitor(rl);

  let connection: McpConnection;
  if (values.url) {
    connection = await connectHttp({
      url: values.url,
      onElicit,
      onSignIn: (url) => {
        console.log(`\nSign in to Kharcha in your browser. If it did not open, visit:\n${url}\n`);
        openInBrowser(url.toString());
      },
    });
  } else {
    if (!values.stdio) throw new Error('Pass --url <server>/api/mcp, or --stdio "node packages/kharcha-mcp/dist/stdio.js" for a local ledger.');
    const [command, ...args] = splitCommand(values.stdio);
    connection = await connectStdio({ command, args, onElicit });
  }

  const llm = new OpenAICompatibleLlm({
    apiKey,
    model: values.model || process.env.KHARCHA_MODEL || "openai/gpt-oss-120b",
    baseUrl: values["base-url"] || process.env.LLM_BASE_URL,
  });
  tracer.record({
    type: "session_start",
    transport: connection.description,
    server: connection.client.getServerVersion()?.name ?? "unknown",
    model: llm.model,
    tools: connection.tools.map((tool) => tool.name),
  });
  const agent = new Agent({
    llm,
    backend: connection,
    approve: approver(rl, values.yes),
    tracer,
    onProgress: (event) => {
      if (event.type === "tool_call") console.log(dim(`  → ${event.name} ${JSON.stringify(event.args)}`));
      if (event.type === "tool_result" && event.isError) console.log(dim(`  ✗ ${event.name} returned an error`));
    },
  });

  const runOnce = async (text: string) => {
    try {
      const result = await agent.send(text);
      console.log(`\n${result.reply}\n`);
      const tokens = result.usage.promptTokens + result.usage.completionTokens;
      console.log(dim(`(${result.steps} steps, ${result.toolCalls.length} tool calls, ${tokens} tokens)`));
    } catch (error) {
      tracer.record({ type: "error", message: (error as Error).message });
      console.error(`\nError: ${(error as Error).message}\n`);
    }
  };

  try {
    if (values.prompt) {
      await runOnce(values.prompt);
      return;
    }
    if (!rl) throw new Error("No terminal found. Use -p to pass a prompt.");
    console.log(`Kharcha agent connected over ${connection.description}`);
    console.log(`Tools: ${connection.tools.map((tool) => tool.name).join(", ")}`);
    if (tracer.file) console.log(dim(`Trace: ${tracer.file}`));
    console.log(dim("Type /tools, /reset or /exit.\n"));
    while (true) {
      const line = (await rl.question("you › ")).trim();
      if (!line) continue;
      if (line === "/exit" || line === "/quit") break;
      if (line === "/reset") {
        agent.reset();
        console.log("Conversation cleared.");
        continue;
      }
      if (line === "/tools") {
        for (const tool of connection.tools) console.log(`- ${tool.name}: ${tool.description ?? ""}`);
        continue;
      }
      await runOnce(line);
    }
  } finally {
    rl?.close();
    await connection.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
