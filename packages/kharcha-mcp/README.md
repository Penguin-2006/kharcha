# kharcha-mcp

An MCP server for splitting shared expenses with friends. It keeps a ledger of groups, expenses and repayments, supports equal, exact, percent and share splits to the paisa, works out the fewest payments that settle everyone, and builds UPI payment links.

> Not published to npm yet. Until it is, run it from a clone of this repository as described in the [main README](../../README.md).

## Use it in Claude Desktop

Open Settings → Developer → Edit config and add:

```json
{
  "mcpServers": {
    "kharcha": { "command": "npx", "args": ["-y", "kharcha-mcp"] }
  }
}
```

Restart Claude Desktop, then try: "Create a group Goa Trip with me, Arjun and Riya. Arjun paid 3000 for the hotel, split equally. Who owes whom?"

## Try it with the MCP Inspector

```bash
npx @modelcontextprotocol/inspector npx -y kharcha-mcp
```

## Tools

`list_groups`, `create_group`, `add_members`, `add_expense`, `list_expenses`, `get_balances`, `record_settlement`, `delete_expense` (asks the user to confirm).

## Resources and prompts

Resources: `kharcha://groups` and `kharcha://groups/{groupId}/ledger`. Prompts: `settle-up` and `monthly-summary`.

## Data

The ledger is a JSON file at `~/.kharcha/ledger.json`. Set `KHARCHA_DATA_FILE` to use another path. Nothing leaves your computer.

## Use it as a library

```ts
import { createKharchaServer, MemoryStore } from "kharcha-mcp";

const server = createKharchaServer({ store: new MemoryStore() });
```

Implement the `LedgerStore` interface to keep the ledger anywhere else.

## License

MIT
