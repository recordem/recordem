# Recordem

Open-source meeting memory. A desktop recorder notices when a call starts, records it on your machine (no bot joins
the call), transcribes it locally and sends the transcript and audio to your Recordem server. There you review every
meeting by date, with a generated title and summary, and any tool reads them through one API: the web app, the CLI,
an MCP client, or your own product through the SDK and webhooks.

*Record 'em* — and, in Portuguese, *recordem*: "remember".

**Status:** early development. See [AGENTS.md](AGENTS.md) for the layout and how to run it.

## Agents

Claude, ChatGPT, Claude Code, Codex, VS Code or any agent can read your meetings, over MCP or the `recordem` command
line. Step by step for each one: **[recordem.dev/connect](https://recordem.dev/connect)**.

## Your product

Record your users' calls from your own app, as with Recall.ai's Desktop SDK: your backend holds an API key (portal →
Settings) and creates each recording with [`@recordem/sdk`](packages/sdk); your desktop app sends it with an upload
token good for that recording only; webhooks tell your backend when it's uploaded, with your own `ref`. See
[docs/desktop-sdk-server.md](docs/desktop-sdk-server.md).

## License

The server (`apps/api`, `apps/auth`, `apps/worker`, `apps/web`, `apps/mcp`) is [AGPL-3.0](LICENSE). The recorder and
the packages you embed (`apps/recorder`, `packages/*`) are MIT. See [LICENSING.md](LICENSING.md).
