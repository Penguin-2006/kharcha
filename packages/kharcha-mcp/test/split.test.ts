import { describe, expect, it } from "vitest";
import { allocate, computeShares, LedgerError, toPaise, type Member } from "kharcha-mcp";

const members: Member[] = [{ name: "Asha" }, { name: "Ravi" }, { name: "Meera" }];

const sum = (values: Record<string, number>) => Object.values(values).reduce((acc, value) => acc + value, 0);

describe("toPaise", () => {
  it("converts rupees to whole paise", () => {
    expect(toPaise(1)).toBe(100);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(toPaise(1234.56)).toBe(123456);
  });

  it("rejects bad amounts", () => {
    expect(() => toPaise(0)).toThrow(LedgerError);
    expect(() => toPaise(-5)).toThrow(LedgerError);
    expect(() => toPaise(1.234)).toThrow(/two decimal/);
    expect(() => toPaise(Number.NaN)).toThrow(LedgerError);
  });
});

describe("allocate", () => {
  it("always adds up to the total", () => {
    for (let total = 1; total < 500; total += 7) {
      const parts = allocate(total, [1, 1, 1]);
      expect(parts.reduce((acc, value) => acc + value, 0)).toBe(total);
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    }
  });

  it("gives leftover paise to the largest remainders first, then by order", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1000, [2, 1, 1])).toEqual([500, 250, 250]);
    expect(allocate(1001, [3333, 3333, 3334])).toEqual([334, 333, 334]);
  });
});

describe("computeShares", () => {
  it("splits equally among everyone by default", () => {
    const shares = computeShares(10_000, members, { splitType: "equal" });
    expect(shares).toEqual({ Asha: 3334, Ravi: 3333, Meera: 3333 });
  });

  it("splits equally among named participants, matching names without case", () => {
    const shares = computeShares(1200_00, members, { splitType: "equal", participants: ["asha", "MEERA"] });
    expect(shares).toEqual({ Asha: 600_00, Meera: 600_00 });
  });

  it("requires exact amounts to add up", () => {
    const shares = computeShares(1500_50, members, { splitType: "exact", values: { Asha: 500, Ravi: 500, Meera: 500.5 } });
    expect(sum(shares)).toBe(1500_50);
    expect(() => computeShares(1000_00, members, { splitType: "exact", values: { Asha: 500, Ravi: 400 } })).toThrow(/add up to/);
  });

  it("requires percentages to add up to 100", () => {
    const shares = computeShares(999_99, members, { splitType: "percent", values: { Asha: 33.33, Ravi: 33.33, Meera: 33.34 } });
    expect(sum(shares)).toBe(999_99);
    expect(() => computeShares(100_00, members, { splitType: "percent", values: { Asha: 60, Ravi: 30 } })).toThrow(/90%/);
  });

  it("splits by weights", () => {
    expect(computeShares(1000_00, members, { splitType: "shares", values: { Asha: 2, Ravi: 1, Meera: 1 } })).toEqual({
      Asha: 500_00,
      Ravi: 250_00,
      Meera: 250_00,
    });
  });

  it("rejects unknown and repeated people", () => {
    expect(() => computeShares(100, members, { splitType: "equal", participants: ["Zara"] })).toThrow(/not a member/);
    expect(() => computeShares(100, members, { splitType: "equal", participants: ["Asha", "asha"] })).toThrow(/more than once/);
    expect(() => computeShares(100, members, { splitType: "shares" })).toThrow(/needs values/);
  });
});
