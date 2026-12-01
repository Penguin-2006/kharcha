import type { Expense, Group, Settlement } from "./types.js";

export interface Transfer {
  from: string;
  to: string;
  amountPaise: number;
}

export function netBalances(group: Group, expenses: Expense[], settlements: Settlement[]): Map<string, number> {
  const balances = new Map<string, number>(group.members.map((member) => [member.name, 0]));
  const add = (name: string, amount: number) => balances.set(name, (balances.get(name) ?? 0) + amount);
  for (const expense of expenses) {
    add(expense.paidBy, expense.amountPaise);
    for (const [name, share] of Object.entries(expense.shares)) add(name, -share);
  }
  for (const settlement of settlements) {
    add(settlement.from, settlement.amountPaise);
    add(settlement.to, -settlement.amountPaise);
  }
  return balances;
}

export function simplifyDebts(balances: Map<string, number>): Transfer[] {
  const byAmount = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0]);
  const creditors = [...balances].filter(([, amount]) => amount > 0).sort(byAmount);
  const debtors = [...balances]
    .filter(([, amount]) => amount < 0)
    .map(([name, amount]): [string, number] => [name, -amount])
    .sort(byAmount);
  const transfers: Transfer[] = [];
  while (creditors.length > 0 && debtors.length > 0) {
    const [creditor, credit] = creditors[0];
    const [debtor, debt] = debtors[0];
    const amountPaise = Math.min(credit, debt);
    transfers.push({ from: debtor, to: creditor, amountPaise });
    creditors.shift();
    debtors.shift();
    if (credit > amountPaise) creditors.push([creditor, credit - amountPaise]);
    if (debt > amountPaise) debtors.push([debtor, debt - amountPaise]);
    creditors.sort(byAmount);
    debtors.sort(byAmount);
  }
  return transfers;
}
