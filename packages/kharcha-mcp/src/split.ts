import { LedgerError } from "./errors.js";
import { formatINR, toPaise } from "./money.js";
import type { Member, SplitType } from "./types.js";

export interface SplitInput {
  splitType: SplitType;
  participants?: string[];
  values?: Record<string, number>;
}

export function resolveMember(members: Member[], name: string): string {
  const wanted = name.trim().toLowerCase();
  const match = members.find((member) => member.name.toLowerCase() === wanted);
  if (!match) {
    const known = members.map((member) => member.name).join(", ");
    throw new LedgerError(`"${name}" is not a member of this group. Members: ${known}.`);
  }
  return match.name;
}

export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (sum <= 0) throw new LedgerError("At least one person must have a share greater than zero.");
  const base = weights.map((weight) => Math.floor((total * weight) / sum));
  const remainders = weights.map((weight, index) => ({ index, remainder: (total * weight) % sum }));
  let left = total - base.reduce((acc, value) => acc + value, 0);
  remainders.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of remainders) {
    if (left === 0) break;
    base[index] += 1;
    left -= 1;
  }
  return base;
}

function toUnits(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) throw new LedgerError(`${label} must be zero or more.`);
  const units = Math.round(value * 100);
  if (Math.abs(value * 100 - units) > 1e-6) throw new LedgerError(`${label} can have at most two decimal places.`);
  return units;
}

function uniqueMembers(members: Member[], names: string[]): string[] {
  const resolved = names.map((name) => resolveMember(members, name));
  const seen = new Set<string>();
  for (const name of resolved) {
    if (seen.has(name)) throw new LedgerError(`${name} is listed more than once.`);
    seen.add(name);
  }
  return resolved;
}

function entries(members: Member[], values: Record<string, number> | undefined, splitType: SplitType) {
  if (!values || Object.keys(values).length === 0) {
    throw new LedgerError(`A ${splitType} split needs values for each person, for example {"Asha": 2, "Ravi": 1}.`);
  }
  const pairs = Object.entries(values);
  const names = uniqueMembers(members, pairs.map(([name]) => name));
  return names.map((name, index) => ({ name, value: pairs[index][1] }));
}

export function computeShares(amountPaise: number, members: Member[], input: SplitInput): Record<string, number> {
  let names: string[];
  let amounts: number[];
  if (input.splitType === "equal") {
    names = uniqueMembers(members, input.participants?.length ? input.participants : members.map((member) => member.name));
    amounts = allocate(amountPaise, names.map(() => 1));
  } else if (input.splitType === "exact") {
    const rows = entries(members, input.values, "exact");
    names = rows.map((row) => row.name);
    amounts = rows.map((row) => (row.value === 0 ? 0 : toPaise(row.value)));
    const sum = amounts.reduce((acc, value) => acc + value, 0);
    if (sum !== amountPaise) {
      throw new LedgerError(`Exact amounts add up to ${formatINR(sum)} but the expense is ${formatINR(amountPaise)}.`);
    }
  } else if (input.splitType === "percent") {
    const rows = entries(members, input.values, "percent");
    names = rows.map((row) => row.name);
    const units = rows.map((row) => toUnits(row.value, `Percentage for ${row.name}`));
    const sum = units.reduce((acc, value) => acc + value, 0);
    if (sum !== 10_000) throw new LedgerError(`Percentages add up to ${sum / 100}%, not 100%.`);
    amounts = allocate(amountPaise, units);
  } else {
    const rows = entries(members, input.values, "shares");
    names = rows.map((row) => row.name);
    amounts = allocate(amountPaise, rows.map((row) => toUnits(row.value, `Shares for ${row.name}`)));
  }
  const shares: Record<string, number> = {};
  names.forEach((name, index) => {
    if (amounts[index] > 0) shares[name] = amounts[index];
  });
  return shares;
}
