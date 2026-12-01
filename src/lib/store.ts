import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
  LedgerError,
  type Expense,
  type Group,
  type LedgerStore,
  type Member,
  type NewExpense,
  type NewGroup,
  type NewSettlement,
  type Settlement,
  type SplitType,
} from "kharcha-mcp";
import type { Database } from "@/lib/db";
import { expenses, groups, settlements } from "@/lib/db/kharcha-schema";

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

type GroupRow = typeof groups.$inferSelect;
type ExpenseRow = typeof expenses.$inferSelect;
type SettlementRow = typeof settlements.$inferSelect;

function toGroup(row: GroupRow): Group {
  return { id: row.id, name: row.name, members: row.members, createdAt: row.createdAt.toISOString() };
}

function toExpense(row: ExpenseRow): Expense {
  return {
    id: row.id,
    groupId: row.groupId,
    description: row.description,
    amountPaise: row.amountPaise,
    paidBy: row.paidBy,
    splitType: row.splitType as SplitType,
    shares: row.shares,
    spentOn: row.spentOn,
    createdAt: row.createdAt.toISOString(),
  };
}

function toSettlement(row: SettlementRow): Settlement {
  return {
    id: row.id,
    groupId: row.groupId,
    from: row.fromMember,
    to: row.toMember,
    amountPaise: row.amountPaise,
    settledOn: row.settledOn,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresStore implements LedgerStore {
  constructor(
    private readonly db: Database,
    private readonly ownerId: string,
  ) {}

  private async ownedGroup(groupId: string): Promise<GroupRow> {
    const [row] = await this.db
      .select()
      .from(groups)
      .where(and(eq(groups.id, groupId), eq(groups.ownerId, this.ownerId)))
      .limit(1);
    if (!row) throw new LedgerError("Group not found.");
    return row;
  }

  async listGroups(): Promise<Group[]> {
    const rows = await this.db.select().from(groups).where(eq(groups.ownerId, this.ownerId)).orderBy(asc(groups.createdAt));
    return rows.map(toGroup);
  }

  async getGroup(groupId: string): Promise<Group | null> {
    const [row] = await this.db
      .select()
      .from(groups)
      .where(and(eq(groups.id, groupId), eq(groups.ownerId, this.ownerId)))
      .limit(1);
    return row ? toGroup(row) : null;
  }

  async createGroup(input: NewGroup): Promise<Group> {
    const [row] = await this.db
      .insert(groups)
      .values({ id: newId("grp"), ownerId: this.ownerId, name: input.name, members: input.members })
      .returning();
    return toGroup(row);
  }

  async updateMembers(groupId: string, members: Member[]): Promise<Group> {
    await this.ownedGroup(groupId);
    const [row] = await this.db
      .update(groups)
      .set({ members })
      .where(and(eq(groups.id, groupId), eq(groups.ownerId, this.ownerId)))
      .returning();
    return toGroup(row);
  }

  async addExpense(input: NewExpense): Promise<Expense> {
    await this.ownedGroup(input.groupId);
    const [row] = await this.db
      .insert(expenses)
      .values({
        id: newId("exp"),
        groupId: input.groupId,
        description: input.description,
        amountPaise: input.amountPaise,
        paidBy: input.paidBy,
        splitType: input.splitType,
        shares: input.shares,
        spentOn: input.spentOn,
      })
      .returning();
    return toExpense(row);
  }

  async listExpenses(groupId: string): Promise<Expense[]> {
    await this.ownedGroup(groupId);
    const rows = await this.db.select().from(expenses).where(eq(expenses.groupId, groupId)).orderBy(asc(expenses.createdAt));
    return rows.map(toExpense);
  }

  async deleteExpense(groupId: string, expenseId: string): Promise<boolean> {
    await this.ownedGroup(groupId);
    const rows = await this.db
      .delete(expenses)
      .where(and(eq(expenses.id, expenseId), eq(expenses.groupId, groupId)))
      .returning({ id: expenses.id });
    return rows.length > 0;
  }

  async addSettlement(input: NewSettlement): Promise<Settlement> {
    await this.ownedGroup(input.groupId);
    const [row] = await this.db
      .insert(settlements)
      .values({
        id: newId("stl"),
        groupId: input.groupId,
        fromMember: input.from,
        toMember: input.to,
        amountPaise: input.amountPaise,
        settledOn: input.settledOn,
      })
      .returning();
    return toSettlement(row);
  }

  async listSettlements(groupId: string): Promise<Settlement[]> {
    await this.ownedGroup(groupId);
    const rows = await this.db
      .select()
      .from(settlements)
      .where(eq(settlements.groupId, groupId))
      .orderBy(asc(settlements.createdAt));
    return rows.map(toSettlement);
  }
}
