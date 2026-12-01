import { describe, expect, it } from "vitest";
import { buildUpiLink, isValidUpiId, netBalances, simplifyDebts, type Expense, type Group, type Settlement } from "kharcha-mcp";

const group: Group = { id: "g", name: "Trip", members: [{ name: "A" }, { name: "B" }, { name: "C" }], createdAt: "" };

function expense(paidBy: string, amountPaise: number, shares: Record<string, number>): Expense {
  return { id: "e", groupId: "g", description: "x", amountPaise, paidBy, splitType: "exact", shares, spentOn: "2026-01-01", createdAt: "" };
}

function settlement(from: string, to: string, amountPaise: number): Settlement {
  return { id: "s", groupId: "g", from, to, amountPaise, settledOn: "2026-01-01", createdAt: "" };
}

describe("netBalances", () => {
  it("credits the payer and debits each share", () => {
    const balances = netBalances(group, [expense("A", 300, { A: 100, B: 100, C: 100 })], []);
    expect(Object.fromEntries(balances)).toEqual({ A: 200, B: -100, C: -100 });
  });

  it("applies settlements", () => {
    const balances = netBalances(group, [expense("A", 300, { A: 100, B: 100, C: 100 })], [settlement("B", "A", 100)]);
    expect(Object.fromEntries(balances)).toEqual({ A: 100, B: 0, C: -100 });
  });
});

describe("simplifyDebts", () => {
  it("returns nothing when everyone is settled", () => {
    expect(simplifyDebts(new Map([["A", 0], ["B", 0]]))).toEqual([]);
  });

  it("settles a chain with fewer payments", () => {
    const transfers = simplifyDebts(new Map([["A", -100], ["B", 0], ["C", 100]]));
    expect(transfers).toEqual([{ from: "A", to: "C", amountPaise: 100 }]);
  });

  it("always settles everyone with at most n - 1 payments", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let round = 0; round < 200; round++) {
      const names = Array.from({ length: 2 + Math.floor(random() * 8) }, (_, index) => `P${index}`);
      const amounts = names.map(() => Math.floor(random() * 20_000) - 10_000);
      amounts[amounts.length - 1] -= amounts.reduce((acc, value) => acc + value, 0);
      const balances = new Map(names.map((name, index) => [name, amounts[index]]));
      const transfers = simplifyDebts(balances);
      const after = new Map(balances);
      for (const transfer of transfers) {
        expect(transfer.amountPaise).toBeGreaterThan(0);
        after.set(transfer.from, (after.get(transfer.from) ?? 0) + transfer.amountPaise);
        after.set(transfer.to, (after.get(transfer.to) ?? 0) - transfer.amountPaise);
      }
      expect([...after.values()].every((value) => value === 0)).toBe(true);
      expect(transfers.length).toBeLessThanOrEqual(names.length - 1);
    }
  });
});

describe("UPI links", () => {
  it("builds a standard upi://pay link", () => {
    const link = buildUpiLink({ payeeUpiId: "Asha@OkICICI", payeeName: "Asha", amountPaise: 123456, note: "Kharcha Goa Trip" });
    expect(link).toBe("upi://pay?pa=asha@okicici&pn=Asha&am=1234.56&cu=INR&tn=Kharcha%20Goa%20Trip");
  });

  it("validates UPI IDs", () => {
    expect(isValidUpiId("ravi.kumar@ybl")).toBe(true);
    expect(isValidUpiId("ravi@")).toBe(false);
    expect(isValidUpiId("not an id")).toBe(false);
    expect(() => buildUpiLink({ payeeUpiId: "bad", payeeName: "X", amountPaise: 100, note: "" })).toThrow(/UPI ID/);
  });
});
