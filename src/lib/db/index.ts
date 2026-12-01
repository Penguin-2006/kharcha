import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { pg?: ReturnType<typeof postgres> };

function client() {
  if (!globalForDb.pg) {
    globalForDb.pg = postgres(process.env.DATABASE_URL ?? "", { max: 5, prepare: false });
  }
  return globalForDb.pg;
}

export const db = drizzle({ client: client(), schema });

export type Database = typeof db;

export { schema };
