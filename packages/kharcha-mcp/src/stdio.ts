#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { FileStore } from "./file-store.js";
import { createKharchaServer, SERVER_VERSION } from "./server.js";

const store = new FileStore();

serveStdio((ctx) =>
  createKharchaServer({
    store,
    era: ctx.era,
    onError: (error) => console.error("kharcha-mcp error:", error),
  }),
);

console.error(`kharcha-mcp ${SERVER_VERSION} ready on stdio, ledger file: ${store.file}`);
