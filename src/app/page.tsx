import Link from "next/link";
import { formatINR, Ledger, type BalanceReport, type Expense } from "kharcha-mcp";
import { SignOutButton } from "@/components/sign-out-button";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MCP_RESOURCE } from "@/lib/env";
import { PostgresStore } from "@/lib/store";

export const dynamic = "force-dynamic";

function ConnectSteps() {
  return (
    <section className="space-y-3 rounded-lg border border-neutral-200 p-5">
      <h2 className="font-semibold">Connect an AI app</h2>
      <p className="text-sm text-neutral-600">
        Kharcha is an MCP server. Any MCP client can use it after you sign in and allow access.
      </p>
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>
          Claude (web or desktop): Settings → Connectors → Add custom connector, then paste <code>{MCP_RESOURCE}</code>
        </li>
        <li>
          The Kharcha agent in a terminal: clone the repository, then run <code>npm run agent -- --url {MCP_RESOURCE}</code>
        </li>
        <li>
          Offline on your own computer, without an account: clone the repository and add{" "}
          <code>node packages/kharcha-mcp/dist/stdio.js</code> as a local MCP server
        </li>
      </ol>
    </section>
  );
}

function amountClass(net: number) {
  if (net > 0) return "text-green-700";
  if (net < 0) return "text-red-700";
  return "text-neutral-500";
}

function GroupCard({ report, recent }: { report: BalanceReport; recent: Expense[] }) {
  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">{report.group.name}</h2>
        <span className="text-sm text-neutral-500">Total spent {formatINR(report.totalSpentPaise)}</span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-200 text-left">
            <th className="py-1 font-medium">Person</th>
            <th className="py-1 text-right font-medium">Balance</th>
          </tr>
        </thead>
        <tbody>
          {report.balances.map((row) => (
            <tr key={row.name} className="border-b border-neutral-100">
              <td className="py-1">{row.name}</td>
              <td className={`py-1 text-right ${amountClass(row.netPaise)}`}>
                {row.netPaise > 0 ? "gets back " : row.netPaise < 0 ? "owes " : ""}
                {row.netPaise === 0 ? "settled" : formatINR(Math.abs(row.netPaise))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="space-y-1 text-sm">
        <h3 className="font-medium">Settle up</h3>
        {report.transfers.length === 0 && <p className="text-neutral-500">Everyone is settled.</p>}
        {report.transfers.map((transfer) => (
          <p key={`${transfer.from}-${transfer.to}`}>
            {transfer.from} pays {transfer.to} {formatINR(transfer.amountPaise)}
            {transfer.upiLink && (
              <a href={transfer.upiLink} className="ml-2 underline">
                Pay with UPI
              </a>
            )}
          </p>
        ))}
      </div>
      {recent.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-medium">Recent expenses</h3>
          {recent.map((expense) => (
            <p key={expense.id} className="text-neutral-700">
              {expense.spentOn} · {expense.description} · {formatINR(expense.amountPaise)} by {expense.paidBy}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

export default async function Home() {
  const user = await getUser();
  if (!user) {
    return (
      <main className="mx-auto max-w-2xl space-y-8 px-6 py-16">
        <div className="space-y-3">
          <h1 className="text-3xl font-semibold">Kharcha</h1>
          <p className="text-neutral-700">
            Split trip, flat and dinner expenses by just talking to your AI assistant. Kharcha keeps the ledger, works out the
            fewest payments to settle everyone, and gives you UPI links to pay.
          </p>
          <Link href="/sign-in" className="inline-block rounded-md bg-neutral-900 px-4 py-2 text-white hover:bg-neutral-700">
            Sign in
          </Link>
        </div>
        <ConnectSteps />
      </main>
    );
  }

  const ledger = new Ledger(new PostgresStore(db, user.id));
  const groups = await ledger.listGroups();
  const cards = await Promise.all(
    groups.map(async (group) => ({
      report: await ledger.balances(group.id),
      recent: (await ledger.listExpenses(group.id, 5)).expenses,
    })),
  );

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Kharcha</h1>
        <div className="flex items-center gap-4 text-sm">
          <span className="text-neutral-500">{user.email}</span>
          <SignOutButton />
        </div>
      </header>
      <ConnectSteps />
      {cards.length === 0 && (
        <p className="text-neutral-600">
          No groups yet. Connect an AI app and say something like “Create a group Goa Trip with me, Arjun and Riya”.
        </p>
      )}
      {cards.map(({ report, recent }) => (
        <GroupCard key={report.group.id} report={report} recent={recent} />
      ))}
    </main>
  );
}
