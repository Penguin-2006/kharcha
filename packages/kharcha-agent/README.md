# kharcha-agent

A terminal AI agent for the Kharcha expense ledger. It is a hand-written agent loop with no framework: it sends the conversation and the MCP tool list to an OpenAI-compatible model, runs the tool calls the model asks for through an MCP client, feeds the results back, and repeats until the model answers.

> Not published to npm yet. Until it is, run it from a clone of this repository as described in the [main README](../../README.md).

## Run it

```bash
export GROQ_API_KEY=your-key
npx kharcha-agent
```

With no options it starts the local server (`npx -y kharcha-mcp`) over stdio. To use an online Kharcha account over Streamable HTTP, pass its MCP URL. The first run opens your browser to sign in and approve access, and the tokens are saved in `~/.kharcha/agent-auth.json`:

```bash
npx kharcha-agent --url https://your-kharcha-app.vercel.app/api/mcp
```

Ask one question and exit:

```bash
npx kharcha-agent -p "Who owes what in Goa Trip?"
```

## Options

| Option | Meaning |
| --- | --- |
| `--url <url>` | Connect over Streamable HTTP with OAuth |
| `--stdio <command>` | Start a different stdio MCP server |
| `--model <name>` | Model name, default `openai/gpt-oss-120b` |
| `--base-url <url>` | Any OpenAI-compatible API, default Groq |
| `-p, --prompt <text>` | One question, then exit |
| `--yes` | Do not ask before risky tool calls |
| `--no-trace` | Do not write a trace file |
| `--sign-out` | Forget the saved sign-in for `--url` |

## Safety

- Tools that are not marked read-only or explicitly non-destructive need your approval before they run.
- When the server asks a question (MCP elicitation), the agent shows it and waits for your answer.
- Tool output is truncated, repeated identical calls are stopped, and each turn has a step limit.
- Every session writes a JSON Lines trace of model calls, tool calls, approvals and token counts to `~/.kharcha/traces`.

## License

MIT
