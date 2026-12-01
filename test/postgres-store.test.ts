import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { Ledger } from "kharcha-mcp";
import * as schema from "@/lib/db/schema";
import { PostgresStore } from "@/lib/store";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PostgresStore", () => {
  const sql = postgres(url ?? "", { max: 2 });
  const db = drizzle({ client: sql, schema });

  afterAll(async () => {
    await sql.end();
  });

  async function newUser() {
    const id = randomUUID();
    await db.insert(schema.user).values({ id, name: "Test", email: `${id}@example.com` });
    return id;
  }

  it("runs the full ledger on Postgres", async () => {
    const ledger = new Ledger(new PostgresStore(db, await newUser()));
    await ledger.createGroup("Goa", [{ name: "Asha", upiId: "asha@okicici" }, { name: "Ravi" }]);
    const { expense } = await ledger.addExpense({ group: "goa", description: "Villa", amount: 1000, paidBy: "Ravi", splitType: "equal" });
    await ledger.recordSettlement({ group: "Goa", from: "Asha", to: "Ravi", amount: 200 });
    const report = await ledger.balances("Goa");
    expect(report.transfers).toEqual([{ from: "Asha", to: "Ravi", amountPaise: 300_00, upiLink: null }]);
    await ledger.addMembers("Goa", [{ name: "Ravi", upiId: "ravi@ybl" }]);
    expect((await ledger.balances("Goa")).transfers[0].upiLink).toContain("ravi@ybl");
    await ledger.deleteExpense("Goa", expense.id);
    expect((await ledger.listExpenses("Goa")).total).toBe(0);
  });

  it("never lets one user touch another user's groups", async () => {
    const alice = new PostgresStore(db, await newUser());
    const bob = new PostgresStore(db, await newUser());
    const group = await alice.createGroup({ name: "Private", members: [{ name: "A" }, { name: "B" }] });
    expect(await bob.getGroup(group.id)).toBeNull();
    expect(await bob.listGroups()).toEqual([]);
    await expect(bob.listExpenses(group.id)).rejects.toThrow(/not found/);
    await expect(
      bob.addExpense({ groupId: group.id, description: "x", amountPaise: 100, paidBy: "A", splitType: "equal", shares: { A: 100 }, spentOn: "2026-01-01" }),
    ).rejects.toThrow(/not found/);
    await expect(bob.updateMembers(group.id, [])).rejects.toThrow(/not found/);
    expect((await alice.listGroups()).map((item) => item.name)).toEqual(["Private"]);
  });
});
