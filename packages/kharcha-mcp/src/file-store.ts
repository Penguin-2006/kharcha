import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { emptyLedger, MemoryStore, type LedgerData } from "./memory-store.js";

export function defaultDataFile(): string {
  return process.env.KHARCHA_DATA_FILE || join(homedir(), ".kharcha", "ledger.json");
}

export class FileStore extends MemoryStore {
  constructor(private readonly path: string = defaultDataFile()) {
    super();
  }

  get file(): string {
    return this.path;
  }

  protected override async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.path, "utf8")) as LedgerData;
      if (parsed.version !== 1 || !Array.isArray(parsed.groups)) throw new Error(`Unrecognised ledger file at ${this.path}`);
      this.data = parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = emptyLedger();
    }
  }

  protected override async persist(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temp = `${this.path}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    await rename(temp, this.path);
  }
}
