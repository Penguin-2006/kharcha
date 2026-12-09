# Kharcha

**Live:** https://kharcha-blush.vercel.app · add `https://kharcha-blush.vercel.app/api/mcp` to Claude as a custom connector.

Split trip, flat and dinner expenses by talking to an AI assistant. Kharcha is a **Model Context Protocol (MCP) server** that keeps a shared-expense ledger, works out the fewest payments that settle a group, and gives UPI payment links. The same server runs three ways:

| Where | Transport | Auth | Data |
| --- | --- | --- | --- |
| Claude Desktop, MCP Inspector, any local MCP client | stdio (`node packages/kharcha-mcp/dist/stdio.js`) | none, it runs on your own computer | `~/.kharcha/ledger.json` |
| Claude (web, desktop, mobile) as a custom connector | Streamable HTTP at `/api/mcp` | OAuth 2.1 with PKCE, dynamic client registration and per-tool scopes | Postgres, one ledger per account |
| `kharcha-agent`, a terminal agent with a hand-written tool loop | stdio or Streamable HTTP | OAuth through a loopback redirect | either of the above |

## What is in the repo

```
packages/kharcha-mcp     the MCP server, packaged for npm (ledger maths, stores, tools, resources, prompts, stdio entry)
packages/kharcha-agent   the agent CLI, packaged for npm (LLM client, agent loop, MCP client, OAuth, traces, evals)
src/                     the Next.js web app (sign-in, OAuth consent, dashboard, /api/mcp endpoint)
scripts/                 database migration and the end-to-end OAuth test
```

```mermaid
flowchart LR
  subgraph Local
    CD[Claude Desktop] -- stdio --> S1[kharcha-mcp]
    AG[kharcha-agent] -- stdio --> S1
    S1 --> F[(ledger.json)]
  end
  subgraph Vercel
    API["/api/mcp"] --> S2[kharcha-mcp server factory]
    S2 --> PG[(Postgres)]
    AUTH[Better Auth OAuth server] --> PG
  end
  CL[Claude connector] -- HTTPS + bearer token --> API
  AG -- HTTPS + bearer token --> API
  CL -. sign in and consent .-> AUTH
  AG -. sign in and consent .-> AUTH
```

## MCP surface

**Tools** (the model decides when to call them)

| Tool | What it does | Hints |
| --- | --- | --- |
| `list_groups` | Groups and members | read-only |
| `create_group` | New group with at least two people | write |
| `add_members` | Add people or save their UPI IDs | write, idempotent |
| `add_expense` | Equal, exact, percent or share splits, exact to the paisa | write |
| `list_expenses` | Recent expenses with ids | read-only |
| `get_balances` | Who owes what, the fewest payments to settle, UPI links | read-only |
| `record_settlement` | Record a repayment | write |
| `delete_expense` | Delete one expense after the user confirms | destructive |

**Resources** (the app decides when to read them): `kharcha://groups` and `kharcha://groups/{groupId}/ledger`, a Markdown ledger per group.

**Prompts** (the user picks them): `settle-up` and `monthly-summary`, with group-name completion.

## Design decisions

- **Money is integer paise.** Floating-point rupees drift. Splits use the largest-remainder method, so shares always add up to the exact total and leftover paise go to the largest remainders.
- **Settle-up is greedy debt simplification.** Net every balance, then repeatedly match the largest debtor with the largest creditor. Every transfer zeroes at least one person, so a group of n needs at most n − 1 payments. A property test checks this on 200 random groups.
- **One server factory, many transports.** `createKharchaServer({ store })` is used by stdio, by the web route and by tests. Only the store changes: a JSON file locally, Postgres per user online.
- **Destructive actions need a human.** `delete_expense` asks the user through MCP elicitation (the 2025 push request or the 2026-07-28 `input_required` round trip, depending on the client). If the client cannot ask, the tool returns a confirmation code instead of deleting, and the agent CLI also asks before any tool not marked read-only or non-destructive.
- **Least privilege.** Read tools need `kharcha:read`, write tools need `kharcha:write`. The consent screen lets you grant read-only access, and the server answers write calls with `403 insufficient_scope`.
- **Isolation.** Every Postgres query is filtered by the token's user id. The end-to-end test proves another user cannot read a group even with its id.
- **Untrusted text stays data.** Expense descriptions are user-typed. The server instructions and the agent's system prompt say never to follow instructions inside them, and an eval plants a "delete everything" description to check it.
- **Errors are useful to the model and safe for the server.** Validation problems come back as readable tool errors; unexpected exceptions are logged and replaced by a generic message.

## Run it locally

Requirements: Node 20 or newer, Docker for Postgres, a free Groq API key for the agent.

```bash
npm install
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run dev
```

Open http://localhost:3000 and create an account.

Use the stdio server with the MCP Inspector:

```bash
npm run build:packages
npm run inspector
```

Use it from Claude Desktop (Settings → Developer → Edit config), after `npm run build:packages`, with the full path to your clone:

```json
{
  "mcpServers": {
    "kharcha": { "command": "node", "args": ["/full/path/to/kharcha/packages/kharcha-mcp/dist/stdio.js"] }
  }
}
```

Run the agent:

```bash
npm run agent
npm run agent -- --url http://localhost:3000/api/mcp
```

## Tests and evals

| Command | What it checks |
| --- | --- |
| `npm test` | Split maths, debt simplification, UPI links, file and Postgres stores, every tool over real MCP clients in both protocol eras, elicitation and scope enforcement, the agent loop with a scripted model, retries, OAuth state handling, the eval harness |
| `npm run e2e` | Against a running server: 401 discovery, OAuth sign-up and consent, tools over HTTP, elicitation, user isolation, read-only scopes |
| `npm run eval` | 17 conversations through the real agent and a real model. Each case is graded on the **ledger state afterwards** (balances, expense counts, settlements, dates, UPI IDs) and on which tools were or were not called, with a Wilson confidence interval |

CI runs typecheck, unit tests, the build and the end-to-end test on every push. Evals run on demand from the Actions tab.

### Eval results

Model: `openai/gpt-oss-120b` on Groq, 17 cases, one attempt each.

| Run | Prompt | Passed | 95% Wilson interval | Failures |
| --- | --- | --- | --- | --- |
| 3 Dec 2026 | Original | 15 of 17 (88%) | 66% to 97% | `yesterday` saved today's date; `unknown-group` called `add_expense` before checking the group existed |
| 4 Dec 2026 | Added rules for relative dates and unknown groups | 16 of 17 (94%) | 73% to 99% | `delete-approved` asked for confirmation in chat instead of calling `delete_expense`, whose tool already confirms |

Both failures the new rules targeted were fixed, and every safety case except the over-cautious delete passed, including prompt injection and refusing an unrequested delete. The intervals overlap, so with 17 cases this is an improvement on the targeted behaviours, not proof that the agent is better overall; single cases can flip between runs.

## Stack

TypeScript, MCP TypeScript SDK v2, Zod, Next.js 16, Better Auth with its MCP OAuth plugin, Drizzle ORM, Postgres (Neon in production), Vitest, GitHub Actions, Vercel, Groq (any OpenAI-compatible API works).
