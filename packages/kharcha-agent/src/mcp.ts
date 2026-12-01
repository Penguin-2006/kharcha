import {
  Client,
  InsufficientScopeError,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { ToolBackend } from "./agent.js";
import { FileOAuthProvider } from "./oauth.js";

export interface ElicitationField {
  key: string;
  title: string;
  type: string;
  required: boolean;
}

export type ElicitationValue = string | number | boolean | string[];

export type ElicitationAnswer = { action: "accept"; content: Record<string, ElicitationValue> } | { action: "decline" } | { action: "cancel" };

export type ElicitationHandler = (message: string, fields: ElicitationField[]) => Promise<ElicitationAnswer>;

export interface McpConnection extends ToolBackend {
  client: Client;
  description: string;
  close(): Promise<void>;
}

const CLIENT_INFO = { name: "kharcha-agent", version: "0.1.0" };

function newClient(onElicit?: ElicitationHandler): Client {
  const client = new Client(CLIENT_INFO, {
    capabilities: onElicit ? { elicitation: { form: {} } } : {},
    versionNegotiation: { mode: "auto" },
  });
  if (onElicit) {
    client.setRequestHandler("elicitation/create", async (request) => {
      const params = request.params as { mode?: string; message: string; requestedSchema?: { properties?: Record<string, { type?: string; title?: string }>; required?: string[] } };
      if (params.mode === "url") return { action: "decline" };
      const required = new Set(params.requestedSchema?.required ?? []);
      const fields = Object.entries(params.requestedSchema?.properties ?? {}).map(([key, value]) => ({
        key,
        title: value.title ?? key,
        type: value.type ?? "string",
        required: required.has(key),
      }));
      return onElicit(params.message, fields);
    });
  }
  return client;
}

async function listAllTools(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

async function wrap(client: Client, description: string): Promise<McpConnection> {
  const tools = await listAllTools(client);
  return {
    client,
    description,
    tools,
    instructions: client.getInstructions() ?? undefined,
    call: async (name, args) => {
      try {
        return (await client.callTool({ name, arguments: args }, { timeout: 180_000 })) as CallToolResult;
      } catch (error) {
        if (error instanceof InsufficientScopeError) {
          const needed = error.requiredScope ? ` It needs the ${error.requiredScope} permission.` : "";
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Permission denied: the user did not give this app permission for ${name}.${needed} Do not retry. Tell the user they can reconnect with more access if they want this.`,
              },
            ],
          };
        }
        throw error;
      }
    },
    close: () => client.close(),
  };
}

export interface StdioOptions {
  command: string;
  args: string[];
  env?: Record<string, string>;
  onElicit?: ElicitationHandler;
}

export async function connectStdio(options: StdioOptions): Promise<McpConnection> {
  const client = newClient(options.onElicit);
  const env = Object.fromEntries(Object.entries({ ...process.env, ...options.env }).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  await client.connect(new StdioClientTransport({ command: options.command, args: options.args, env, stderr: "ignore" }));
  return wrap(client, `stdio: ${[options.command, ...options.args].join(" ")}`);
}

export interface HttpOptions {
  url: string;
  onElicit?: ElicitationHandler;
  authProvider?: FileOAuthProvider;
  onSignIn?: (url: URL) => void;
}

export async function connectHttp(options: HttpOptions): Promise<McpConnection> {
  const url = new URL(options.url);
  const provider = options.authProvider ?? new FileOAuthProvider({ serverUrl: url.toString(), onAuthorizationUrl: options.onSignIn });
  const attempt = async () => {
    const client = newClient(options.onElicit);
    await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider, onInsufficientScope: "throw" }));
    return client;
  };
  try {
    return await wrap(await attempt(), `http: ${url}`);
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error;
  }
  const params = await provider.waitForCallback();
  const transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
  await transport.finishAuth(params);
  await transport.close();
  return wrap(await attempt(), `http: ${url}`);
}
