function vercelUrl(): string | undefined {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : undefined;
}

export const APP_URL = (process.env.BETTER_AUTH_URL || vercelUrl() || "http://localhost:3000").replace(/\/$/, "");

export const MCP_RESOURCE = `${APP_URL}/api/mcp`;

export const SCOPES = {
  read: "kharcha:read",
  write: "kharcha:write",
};
