import { netBalances, simplifyDebts } from "./balances.js";
import { LedgerError } from "./errors.js";
import { formatINR, toPaise } from "./money.js";
import { computeShares, resolveMember, type SplitInput } from "./split.js";
import type { Expense, Group, LedgerStore, Member, Settlement } from "./types.js";
import { buildUpiLink, normalizeUpiId } from "./upi.js";

export const LIMITS = {
  groups: 50,
  membersPerGroup: 30,
  expensesPerGroup: 2000,
  nameLength: 40,
  groupNameLength: 60,
  descriptionLength: 120,
};

export interface MemberInput {
  name: string;
  upiId?: string;
}

export interface ExpenseInput extends SplitInput {
  group: string;
  description: string;
  amount: number;
  paidBy: string;
  spentOn?: string;
}

export interface SettlementInput {
  group: string;
  from: string;
  to: string;
  amount: number;
  settledOn?: string;
}

export interface BalanceRow {
  name: string;
  netPaise: number;
}

export interface PlannedTransfer {
  from: string;
  to: string;
  amountPaise: number;
  upiLink: string | null;
}

export interface BalanceReport {
  group: Group;
  totalSpentPaise: number;
  balances: BalanceRow[];
  transfers: PlannedTransfer[];
}

function cleanText(value: string, max: number, label: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) throw new LedgerError(`${label} cannot be empty.`);
  if (cleaned.length > max) throw new LedgerError(`${label} can be at most ${max} characters.`);
  return cleaned;
}

function cleanDate(value: string | undefined, today: string): string {
  if (!value) return today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new LedgerError(`Date "${value}" must look like YYYY-MM-DD.`);
  }
  if (value > today) throw new LedgerError("Date cannot be in the future.");
  return value;
}

function cleanMembers(input: MemberInput[]): Member[] {
  return input.map((member) => {
    const name = cleanText(member.name, LIMITS.nameLength, "Member name");
    const upiId = member.upiId?.trim() ? normalizeUpiId(member.upiId) : undefined;
    return upiId ? { name, upiId } : { name };
  });
}

function assertUniqueNames(members: Member[]) {
  const seen = new Set<string>();
  for (const member of members) {
    const key = member.name.toLowerCase();
    if (seen.has(key)) throw new LedgerError(`${member.name} appears more than once.`);
    seen.add(key);
  }
}

export class Ledger {
  constructor(
    private readonly store: LedgerStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  today(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(this.now());
  }

  listGroups(): Promise<Group[]> {
    return this.store.listGroups();
  }

  async findGroup(ref: string): Promise<Group> {
    const byId = await this.store.getGroup(ref.trim());
    if (byId) return byId;
    const groups = await this.store.listGroups();
    const wanted = ref.trim().toLowerCase();
    const matches = groups.filter((group) => group.name.toLowerCase() === wanted);
    if (matches.length === 1) return matches[0];
    const known = groups.map((group) => group.name).join(", ") || "none yet";
    throw new LedgerError(`No group called "${ref}". Existing groups: ${known}.`);
  }

  async createGroup(name: string, members: MemberInput[]): Promise<Group> {
    const groupName = cleanText(name, LIMITS.groupNameLength, "Group name");
    const cleaned = cleanMembers(members);
    if (cleaned.length < 2) throw new LedgerError("A group needs at least two people.");
    if (cleaned.length > LIMITS.membersPerGroup) throw new LedgerError(`A group can have at most ${LIMITS.membersPerGroup} people.`);
    assertUniqueNames(cleaned);
    const groups = await this.store.listGroups();
    if (groups.length >= LIMITS.groups) throw new LedgerError(`You can have at most ${LIMITS.groups} groups.`);
    if (groups.some((group) => group.name.toLowerCase() === groupName.toLowerCase())) {
      throw new LedgerError(`A group called "${groupName}" already exists.`);
    }
    return this.store.createGroup({ name: groupName, members: cleaned });
  }

  async addMembers(groupRef: string, members: MemberInput[]): Promise<{ group: Group; added: string[]; updated: string[] }> {
    const group = await this.findGroup(groupRef);
    const incoming = cleanMembers(members);
    assertUniqueNames(incoming);
    const next = group.members.map((member) => ({ ...member }));
    const added: string[] = [];
    const updated: string[] = [];
    for (const member of incoming) {
      const existing = next.find((item) => item.name.toLowerCase() === member.name.toLowerCase());
      if (existing) {
        if (member.upiId && member.upiId !== existing.upiId) {
          existing.upiId = member.upiId;
          updated.push(existing.name);
        }
      } else {
        next.push(member);
        added.push(member.name);
      }
    }
    if (next.length > LIMITS.membersPerGroup) throw new LedgerError(`A group can have at most ${LIMITS.membersPerGroup} people.`);
    if (added.length === 0 && updated.length === 0) return { group, added, updated };
    return { group: await this.store.updateMembers(group.id, next), added, updated };
  }

  async addExpense(input: ExpenseInput): Promise<{ group: Group; expense: Expense }> {
    const group = await this.findGroup(input.group);
    const description = cleanText(input.description, LIMITS.descriptionLength, "Description");
    const amountPaise = toPaise(input.amount);
    const paidBy = resolveMember(group.members, input.paidBy);
    const shares = computeShares(amountPaise, group.members, input);
    const existing = await this.store.listExpenses(group.id);
    if (existing.length >= LIMITS.expensesPerGroup) throw new LedgerError("This group has too many expenses.");
    const expense = await this.store.addExpense({
      groupId: group.id,
      description,
      amountPaise,
      paidBy,
      splitType: input.splitType,
      shares,
      spentOn: cleanDate(input.spentOn, this.today()),
    });
    return { group, expense };
  }

  async listExpenses(groupRef: string, limit = 20): Promise<{ group: Group; expenses: Expense[]; total: number }> {
    const group = await this.findGroup(groupRef);
    const expenses = await this.store.listExpenses(group.id);
    const sorted = [...expenses].sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt));
    return { group, expenses: sorted.slice(0, Math.max(1, Math.min(limit, 100))), total: expenses.length };
  }

  async getExpense(groupRef: string, expenseId: string): Promise<{ group: Group; expense: Expense }> {
    const group = await this.findGroup(groupRef);
    const expense = (await this.store.listExpenses(group.id)).find((item) => item.id === expenseId.trim());
    if (!expense) throw new LedgerError(`No expense with id ${expenseId} in ${group.name}. Use list_expenses to find the id.`);
    return { group, expense };
  }

  async deleteExpense(groupRef: string, expenseId: string): Promise<{ group: Group; expense: Expense }> {
    const { group, expense } = await this.getExpense(groupRef, expenseId);
    const removed = await this.store.deleteExpense(group.id, expense.id);
    if (!removed) throw new LedgerError("That expense was already deleted.");
    return { group, expense };
  }

  async recordSettlement(input: SettlementInput): Promise<{ group: Group; settlement: Settlement }> {
    const group = await this.findGroup(input.group);
    const from = resolveMember(group.members, input.from);
    const to = resolveMember(group.members, input.to);
    if (from === to) throw new LedgerError("A person cannot pay themselves.");
    const settlement = await this.store.addSettlement({
      groupId: group.id,
      from,
      to,
      amountPaise: toPaise(input.amount),
      settledOn: cleanDate(input.settledOn, this.today()),
    });
    return { group, settlement };
  }

  async balances(groupRef: string): Promise<BalanceReport> {
    const group = await this.findGroup(groupRef);
    const [expenses, settlements] = await Promise.all([this.store.listExpenses(group.id), this.store.listSettlements(group.id)]);
    const net = netBalances(group, expenses, settlements);
    const upi = new Map(group.members.map((member) => [member.name, member.upiId]));
    const transfers = simplifyDebts(net).map((transfer) => {
      const payee = upi.get(transfer.to);
      return {
        ...transfer,
        upiLink: payee
          ? buildUpiLink({ payeeUpiId: payee, payeeName: transfer.to, amountPaise: transfer.amountPaise, note: `Kharcha ${group.name}` })
          : null,
      };
    });
    return {
      group,
      totalSpentPaise: expenses.reduce((acc, expense) => acc + expense.amountPaise, 0),
      balances: [...net].map(([name, netPaise]) => ({ name, netPaise })),
      transfers,
    };
  }

  async ledgerMarkdown(groupRef: string): Promise<string> {
    const report = await this.balances(groupRef);
    const { expenses } = await this.listExpenses(report.group.id, 100);
    const settlements = await this.store.listSettlements(report.group.id);
    const lines = [`# ${report.group.name}`, "", `Members: ${report.group.members.map((member) => member.name).join(", ")}`, ""];
    lines.push(`Total spent: ${formatINR(report.totalSpentPaise)}`, "", "## Balances", "");
    for (const row of report.balances) {
      const label = row.netPaise > 0 ? "gets back" : row.netPaise < 0 ? "owes" : "is settled";
      lines.push(`- ${row.name} ${label}${row.netPaise === 0 ? "" : ` ${formatINR(Math.abs(row.netPaise))}`}`);
    }
    lines.push("", "## Settle up", "");
    if (report.transfers.length === 0) lines.push("Everyone is settled.");
    for (const transfer of report.transfers) lines.push(`- ${transfer.from} pays ${transfer.to} ${formatINR(transfer.amountPaise)}`);
    lines.push("", "## Expenses", "");
    if (expenses.length === 0) lines.push("No expenses yet.");
    for (const expense of expenses) {
      lines.push(`- ${expense.spentOn} | ${expense.description} | ${formatINR(expense.amountPaise)} paid by ${expense.paidBy} | id ${expense.id}`);
    }
    lines.push("", "## Settlements", "");
    if (settlements.length === 0) lines.push("No settlements yet.");
    for (const settlement of settlements) {
      lines.push(`- ${settlement.settledOn} | ${settlement.from} paid ${settlement.to} ${formatINR(settlement.amountPaise)}`);
    }
    return lines.join("\n");
  }
}
