import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  OAuthClientInformationContext,
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";

interface ServerRecord {
  clients?: Record<string, StoredOAuthClientInformation>;
  tokens?: StoredOAuthTokens;
  discovery?: OAuthDiscoveryState;
  verifier?: string;
}

type AuthFile = Record<string, ServerRecord>;

export function defaultAuthFile(): string {
  return process.env.KHARCHA_AGENT_AUTH_FILE || join(homedir(), ".kharcha", "agent-auth.json");
}

export function openInBrowser(url: string): void {
  const command = process.platform === "win32" ? "rundll32" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    return;
  }
}

export interface FileOAuthProviderOptions {
  serverUrl: string;
  file?: string;
  port?: number;
  onAuthorizationUrl?: (url: URL) => void;
}

export class FileOAuthProvider implements OAuthClientProvider {
  readonly port: number;
  private readonly file: string;
  private readonly serverUrl: string;
  private expectedState?: string;
  private callbackServer?: Server;
  private callbackResult?: Promise<URLSearchParams>;
  private readonly onAuthorizationUrl: (url: URL) => void;

  constructor(options: FileOAuthProviderOptions) {
    this.serverUrl = options.serverUrl;
    this.file = options.file ?? defaultAuthFile();
    this.port = options.port ?? 8765;
    this.onAuthorizationUrl = options.onAuthorizationUrl ?? ((url) => openInBrowser(url.toString()));
  }

  get redirectUrl(): string {
    return `http://127.0.0.1:${this.port}/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Kharcha Agent (terminal)",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      application_type: "native",
    };
  }

  private async readAll(): Promise<AuthFile> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as AuthFile;
    } catch {
      return {};
    }
  }

  private async record(): Promise<ServerRecord> {
    return (await this.readAll())[this.serverUrl] ?? {};
  }

  private async update(change: (record: ServerRecord) => void): Promise<void> {
    const all = await this.readAll();
    const record = all[this.serverUrl] ?? {};
    change(record);
    all[this.serverUrl] = record;
    await mkdir(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(all, null, 2), { mode: 0o600 });
    await rename(temp, this.file);
  }

  state(): string {
    this.expectedState = randomBytes(16).toString("hex");
    return this.expectedState;
  }

  async clientInformation(ctx?: OAuthClientInformationContext): Promise<StoredOAuthClientInformation | undefined> {
    if (!ctx) return undefined;
    return (await this.record()).clients?.[ctx.issuer];
  }

  async saveClientInformation(info: StoredOAuthClientInformation, ctx?: OAuthClientInformationContext): Promise<void> {
    if (!ctx) return;
    await this.update((record) => {
      record.clients = { ...record.clients, [ctx.issuer]: info };
    });
  }

  async tokens(): Promise<StoredOAuthTokens | undefined> {
    return (await this.record()).tokens;
  }

  async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
    await this.update((record) => {
      record.tokens = tokens;
    });
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    await this.update((record) => {
      record.discovery = state;
    });
  }

  async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    return (await this.record()).discovery;
  }

  async saveCodeVerifier(verifier: string): Promise<void> {
    await this.update((record) => {
      record.verifier = verifier;
    });
  }

  async codeVerifier(): Promise<string> {
    const verifier = (await this.record()).verifier;
    if (!verifier) throw new Error("No PKCE code verifier saved for this sign-in.");
    return verifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): Promise<void> {
    await this.update((record) => {
      if (scope === "all" || scope === "client") delete record.clients;
      if (scope === "all" || scope === "tokens") delete record.tokens;
      if (scope === "all" || scope === "verifier") delete record.verifier;
      if (scope === "all" || scope === "discovery") delete record.discovery;
    });
  }

  async signOut(): Promise<void> {
    await this.invalidateCredentials("all");
  }

  redirectToAuthorization(url: URL): void {
    this.listenForCallback();
    this.onAuthorizationUrl(url);
  }

  private listenForCallback(): void {
    if (this.callbackResult) return;
    this.callbackResult = new Promise<URLSearchParams>((resolve, reject) => {
      const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", this.redirectUrl);
        if (url.pathname !== "/callback") {
          response.writeHead(404).end();
          return;
        }
        const params = url.searchParams;
        const error = params.get("error");
        const ok = !error && params.get("state") === this.expectedState && params.has("code");
        response.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", connection: "close" });
        const page = ok
          ? "<p>Kharcha Agent is connected. You can close this tab and go back to the terminal.</p>"
          : "<p>Sign-in did not complete. Go back to the terminal for details.</p>";
        response.end(page, () => {
          if (error) reject(new Error(`Authorization failed: ${error} ${params.get("error_description") ?? ""}`.trim()));
          else if (params.get("state") !== this.expectedState) reject(new Error("Authorization failed: state did not match."));
          else if (!params.has("code")) reject(new Error("Authorization failed: no code returned."));
          else resolve(params);
        });
      });
      server.on("error", reject);
      server.listen(this.port, "127.0.0.1");
      this.callbackServer = server;
    });
    this.callbackResult.catch(() => undefined);
  }

  async waitForCallback(timeoutMs = 300_000): Promise<URLSearchParams> {
    if (!this.callbackResult) throw new Error("No sign-in is in progress.");
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for the browser sign-in.")), timeoutMs);
    });
    try {
      return await Promise.race([this.callbackResult, timeout]);
    } finally {
      clearTimeout(timer);
      this.callbackServer?.close();
      this.callbackServer = undefined;
      this.callbackResult = undefined;
    }
  }
}
