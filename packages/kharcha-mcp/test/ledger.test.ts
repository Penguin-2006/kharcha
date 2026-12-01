import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileStore, Ledger, LedgerError, MemoryStore } from "kharcha-mcp";

const fixedNow = () => new Date("2026-11-15T10:00:00+05:30");

async function goaLedger() {
  const ledger = new Ledger(new MemoryStore(), fixedNow);
  await ledger.createGroup("Goa Trip", [{ name: "Asha", upiId: "asha@okicici" }, { name: "Ravi" }, { name: "Meera" }]);
  return ledger;
}

describe("Ledger", () => {
  it("validates groups", async () => {
    const ledger = new Ledger(new MemoryStore(), fixedNow);
    await expect(ledger.createGroup("Solo", [{ name: "Asha" }])).rejects.toThrow(/at least two/);
    await expect(ledger.createGroup("Dupes", [{ name: "Asha" }, { name: "asha" }])).rejects.toThrow(/more than once/);
    await expect(ledger.createGroup("Bad UPI", [{ name: "A", upiId: "nope" }, { name: "B" }])).rejects.toThrow(/UPI ID/);
    await ledger.createGroup("Flat", [{ name: "A" }, { name: "B" }]);
    await expect(ledger.createGroup("flat", [{ name: "A" }, { name: "B" }])).rejects.toThrow(/already exists/);
  });

  it("finds groups by id or by name without case", async () => {
    const ledger = await goaLedger();
    const [group] = await ledger.listGroups();
    expect((await ledger.findGroup("goa trip")).id).toBe(group.id);
    expect((await ledger.findGroup(group.id)).name).toBe("Goa Trip");
    await expect(ledger.findGroup("Manali")).rejects.toThrow(/No group called "Manali". Existing groups: Goa Trip/);
  });

  it("adds expenses and reports balances with UPI links", async () => {
    const ledger = await goaLedger();
    await ledger.addExpense({ group: "Goa Trip", description: "Villa", amount: 9000, paidBy: "Ravi", splitType: "equal" });
    await ledger.addExpense({ group: "Goa Trip", description: "Scooters", amount: 1500, paidBy: "asha", splitType: "equal" });
    const report = await ledger.balances("Goa Trip");
    expect(report.totalSpentPaise).toBe(10500_00);
    expect(Object.fromEntries(report.balances.map((row) => [row.name, row.netPaise]))).toEqual({
      Asha: -2000_00,
      Ravi: 5500_00,
      Meera: -3500_00,
    });
    expect(report.transfers).toEqual([
      { from: "Meera", to: "Ravi", amountPaise: 3500_00, upiLink: null },
      { from: "Asha", to: "Ravi", amountPaise: 2000_00, upiLink: null },
    ]);
    await ledger.addMembers("Goa Trip", [{ name: "ravi", upiId: "ravi@ybl" }]);
    const withUpi = await ledger.balances("Goa Trip");
    expect(withUpi.transfers[0].upiLink).toContain("pa=ravi@ybl");
  });

  it("records settlements and validates dates", async () => {
    const ledger = await goaLedger();
    await ledger.addExpense({ group: "Goa Trip", description: "Dinner", amount: 300, paidBy: "Asha", splitType: "equal", spentOn: "2026-11-14" });
    await ledger.recordSettlement({ group: "Goa Trip", from: "Ravi", to: "Asha", amount: 100 });
    const report = await ledger.balances("Goa Trip");
    expect(report.balances.find((row) => row.name === "Ravi")?.netPaise).toBe(0);
    await expect(ledger.recordSettlement({ group: "Goa Trip", from: "Ravi", to: "ravi", amount: 1 })).rejects.toThrow(/themselves/);
    await expect(
      ledger.addExpense({ group: "Goa Trip", description: "Later", amount: 1, paidBy: "Asha", splitType: "equal", spentOn: "2026-11-16" }),
    ).rejects.toThrow(/future/);
    await expect(
      ledger.addExpense({ group: "Goa Trip", description: "Bad", amount: 1, paidBy: "Asha", splitType: "equal", spentOn: "15/11/2026" }),
    ).rejects.toThrow(/YYYY-MM-DD/);
  });

  it("cleans descriptions and deletes expenses", async () => {
    const ledger = await goaLedger();
    const { expense } = await ledger.addExpense({ group: "Goa Trip", description: "  Chai\n\tand  snacks ", amount: 90, paidBy: "Meera", splitType: "equal" });
    expect(expense.description).toBe("Chai and snacks");
    expect(expense.spentOn).toBe("2026-11-15");
    await ledger.deleteExpense("Goa Trip", expense.id);
    expect((await ledger.listExpenses("Goa Trip")).total).toBe(0);
    await expect(ledger.deleteExpense("Goa Trip", expense.id)).rejects.toBeInstanceOf(LedgerError);
  });

  it("renders a markdown ledger", async () => {
    const ledger = await goaLedger();
    await ledger.addExpense({ group: "Goa Trip", description: "Villa", amount: 900, paidBy: "Ravi", splitType: "equal" });
    const markdown = await ledger.ledgerMarkdown("Goa Trip");
    expect(markdown).toContain("# Goa Trip");
    expect(markdown).toContain("Ravi gets back ₹600.00");
    expect(markdown).toContain("Villa");
  });
});

describe("FileStore", () => {
  it("persists to disk and serialises concurrent writes", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "kharcha-")), "ledger.json");
    const ledger = new Ledger(new FileStore(file), fixedNow);
    await ledger.createGroup("Flat", [{ name: "A" }, { name: "B" }]);
    await Promise.all(
      Array.from({ length: 25 }, (_, index) =>
        ledger.addExpense({ group: "Flat", description: `Item ${index}`, amount: 10, paidBy: "A", splitType: "equal" }),
      ),
    );
    const reopened = new Ledger(new FileStore(file), fixedNow);
    expect((await reopened.listExpenses("Flat", 100)).total).toBe(25);
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1);
  });

  it("keeps the old data when a write fails validation", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "kharcha-")), "ledger.json");
    const store = new FileStore(file);
    await expect(store.updateMembers("missing", [])).rejects.toThrow(/not found/);
    expect(await store.listGroups()).toEqual([]);
  });
});
