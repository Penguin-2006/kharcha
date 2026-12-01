import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "kharcha-mcp": path("./packages/kharcha-mcp/src/index.ts"),
      "kharcha-agent": path("./packages/kharcha-agent/src/index.ts"),
      "@": path("./src"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
