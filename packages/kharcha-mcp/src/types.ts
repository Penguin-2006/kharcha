export type SplitType = "equal" | "exact" | "percent" | "shares";

export interface Member {
  name: string;
  upiId?: string;
}

export interface Group {
  id: string;
  name: string;
  members: Member[];
  createdAt: string;
}

export interface Expense {
  id: string;
  groupId: string;
  description: string;
  amountPaise: number;
  paidBy: string;
  splitType: SplitType;
  shares: Record<string, number>;
  spentOn: string;
  createdAt: string;
}

export interface Settlement {
  id: string;
  groupId: string;
  from: string;
  to: string;
  amountPaise: number;
  settledOn: string;
  createdAt: string;
}

export type NewGroup = Pick<Group, "name" | "members">;
export type NewExpense = Omit<Expense, "id" | "createdAt">;
export type NewSettlement = Omit<Settlement, "id" | "createdAt">;

export interface LedgerStore {
  listGroups(): Promise<Group[]>;
  getGroup(groupId: string): Promise<Group | null>;
  createGroup(input: NewGroup): Promise<Group>;
  updateMembers(groupId: string, members: Member[]): Promise<Group>;
  addExpense(input: NewExpense): Promise<Expense>;
  listExpenses(groupId: string): Promise<Expense[]>;
  deleteExpense(groupId: string, expenseId: string): Promise<boolean>;
  addSettlement(input: NewSettlement): Promise<Settlement>;
  listSettlements(groupId: string): Promise<Settlement[]>;
}
