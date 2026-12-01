import { randomUUID } from "node:crypto";
import { LedgerError } from "./errors.js";
import type { Expense, Group, LedgerStore, Member, NewExpense, NewGroup, NewSettlement, Settlement } from "./types.js";

export interface LedgerData {
  version: 1;
  groups: Group[];
  expenses: Expense[];
  settlements: Settlement[];
}

export function emptyLedger(): LedgerData {
  return { version: 1, groups: [], expenses: [], settlements: [] };
}

function shortId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export class MemoryStore implements LedgerStore {
  protected data: LedgerData;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(initial: LedgerData = emptyLedger()) {
    this.data = structuredClone(initial);
  }

  snapshot(): LedgerData {
    return structuredClone(this.data);
  }

  protected async load(): Promise<void> {}

  protected async persist(): Promise<void> {}

  private read<T>(pick: (data: LedgerData) => T): Promise<T> {
    return this.exclusive(async () => {
      await this.load();
      return structuredClone(pick(this.data));
    });
  }

  private write<T>(change: (data: LedgerData) => T): Promise<T> {
    return this.exclusive(async () => {
      await this.load();
      const before = structuredClone(this.data);
      try {
        const result = change(this.data);
        await this.persist();
        return structuredClone(result);
      } catch (error) {
        this.data = before;
        throw error;
      }
    });
  }

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  listGroups(): Promise<Group[]> {
    return this.read((data) => data.groups);
  }

  getGroup(groupId: string): Promise<Group | null> {
    return this.read((data) => data.groups.find((group) => group.id === groupId) ?? null);
  }

  createGroup(input: NewGroup): Promise<Group> {
    return this.write((data) => {
      const group: Group = { id: shortId("grp"), name: input.name, members: input.members, createdAt: new Date().toISOString() };
      data.groups.push(group);
      return group;
    });
  }

  updateMembers(groupId: string, members: Member[]): Promise<Group> {
    return this.write((data) => {
      const group = data.groups.find((item) => item.id === groupId);
      if (!group) throw new LedgerError("Group not found.");
      group.members = members;
      return group;
    });
  }

  addExpense(input: NewExpense): Promise<Expense> {
    return this.write((data) => {
      const expense: Expense = { ...input, id: shortId("exp"), createdAt: new Date().toISOString() };
      data.expenses.push(expense);
      return expense;
    });
  }

  listExpenses(groupId: string): Promise<Expense[]> {
    return this.read((data) => data.expenses.filter((expense) => expense.groupId === groupId));
  }

  deleteExpense(groupId: string, expenseId: string): Promise<boolean> {
    return this.write((data) => {
      const index = data.expenses.findIndex((expense) => expense.groupId === groupId && expense.id === expenseId);
      if (index === -1) return false;
      data.expenses.splice(index, 1);
      return true;
    });
  }

  addSettlement(input: NewSettlement): Promise<Settlement> {
    return this.write((data) => {
      const settlement: Settlement = { ...input, id: shortId("stl"), createdAt: new Date().toISOString() };
      data.settlements.push(settlement);
      return settlement;
    });
  }

  listSettlements(groupId: string): Promise<Settlement[]> {
    return this.read((data) => data.settlements.filter((settlement) => settlement.groupId === groupId));
  }
}
