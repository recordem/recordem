// How to connect an agent to Recordem, one guide per app. The only copy of these steps: the site (/connect) and the
// portal (/connect) both render it with Guide.tsx. Text may use **bold** (a button's exact name), `code` and [links](url).
//
// The steps follow each app's own documentation, checked in December 2026:
//   Claude       support.claude.com/en/articles/11175166
//   ChatGPT      help.openai.com/en/articles/12584461 and 20001494
//   Claude Code  code.claude.com/docs/en/mcp
//   Codex        learn.chatgpt.com/docs/extend/mcp
//   Cursor       docs.grok.com/build/agents-window/mcp
//   VS Code      code.visualstudio.com/docs/agent-customization/mcp-servers

export type Urls = { mcp: string; api: string; app: string };
export type Step = { text: string; code?: string };
export type Guide = {
  id: string; name: string; hint: string;
  who: string;
  /** What it takes, before the first step. */
  need: string[];
  /** Said before the steps: something that doesn't work as people expect. */
  notice?: string;
  steps: Step[];
  /** How to know it worked. Without it, the guide is only a pointer. */
  check?: Step;
  access?: string;
  disconnect?: Step[];
  problems?: [string, string][];
};

export const HOSTED: Urls = { mcp: "https://mcp.recordem.dev/mcp", api: "https://api.recordem.dev", app: "https://app.recordem.dev" };

const REPO = "https://github.com/recordem/recordem";
const ASK = "What was decided in my last meeting?";
const NODE = "[Node.js](https://nodejs.org) 22 or newer. To check, run `node --version` in a terminal.";
const READS = "It can search your meetings and read their titles, people, notes and transcripts. It can’t change or delete anything.";
const ALLOW = "Your browser opens Recordem. Sign in, check what is being asked, and click **Allow**.";

const EMPTY: [string, string] = ["It finds no meetings",
  "You may have signed in with another account. Disconnect, then connect again with the account that shows your meetings in the Recordem web app."];
const CLOSED: [string, string] = ["“Sign-ups are closed on this server”",
  "That email has no Recordem account, and this server isn’t taking new ones. Sign in with an email that has one."];
const HTTPS: [string, string] = ["“web clients require https redirect URIs”",
  "Recordem doesn’t accept this app’s sign-in yet. Use the [command line](#cli) with the [skill](#skill) instead."];

export const guides = ({ mcp, api, app }: Urls): { title: string; items: Guide[] }[] => [
  { title: "Apps", items: [
    {
      id: "claude", name: "Claude", hint: "Web and desktop",
      who: "For people who use Claude in the browser or in the desktop app.",
      need: ["A Recordem account.", "Any Claude plan. Free allows one custom connector.", "On Team or Enterprise, an owner adds it first, in **Organization settings** → **Connectors**. After that, you only click **Connect**."],
      steps: [
        { text: "In Claude, open [**Customize** → **Connectors**](https://claude.ai/customize/connectors)." },
        { text: "Click **+ Add**, then **Add custom connector**." },
        { text: "Name it Recordem, paste this address and click **Continue**.", code: mcp },
        { text: "Check the settings Claude found and click **Continue**." },
        { text: "Under **Authentication**, choose **Sign in now**. Under **OAuth client**, choose **Register automatically**." },
        { text: "Click **Add**. Recordem opens: sign in and click **Allow**." },
      ],
      check: { text: "Start a chat, click **+**, then **Connectors**, and turn Recordem on. Ask:", code: ASK },
      access: READS,
      disconnect: [{ text: "Open **Customize** → **Connectors**, click the three dots next to Recordem, and remove it." }],
      problems: [
        ["Claude can’t connect", "Remove the connector and add it again with **Register automatically** in step 5. Check that the address ends in `/mcp`."],
        ["It doesn’t look at my meetings", "Turn Recordem on in that chat, under **+** → **Connectors**."],
        EMPTY, CLOSED,
      ],
    },
    {
      id: "chatgpt", name: "ChatGPT", hint: "Web",
      who: "For people who use ChatGPT in the browser.",
      need: ["A Recordem account.", "ChatGPT Pro, Business, Enterprise or Edu. OpenAI doesn’t list the other plans for this.", "On Business, Enterprise or Edu, an admin may have to add it or give you permission."],
      steps: [
        { text: "In ChatGPT, open [**Plugins**](https://chatgpt.com/plugins)." },
        { text: "Click the plus button, then **Add custom MCP server**." },
        { text: "Name it Recordem. Under **Connection**, paste this address.", code: mcp },
        { text: "For authentication, choose **OAuth**. Leave any client ID and secret empty." },
        { text: "Select **I understand and want to continue**, then click **Create as a plugin**." },
        { text: "Install the new plugin. When Recordem opens, sign in and click **Allow**." },
      ],
      check: { text: "Start a new chat, type **@**, pick Recordem, and ask:", code: ASK },
      access: READS,
      disconnect: [{ text: "Open **Settings** → **Plugins**, select Recordem, open the **•••** menu and click **Disconnect**." }],
      problems: [
        ["I don’t see **Add custom MCP server**", "Your plan or your workspace doesn’t allow it. In a workspace, ask an admin."],
        ["It doesn’t look at my meetings", "Type **@** and pick Recordem in your message."],
        EMPTY, CLOSED,
      ],
    },
    {
      id: "claude-code", name: "Claude Code", hint: "Terminal",
      who: "For people who use Claude Code in a terminal.",
      need: ["A Recordem account.", "Claude Code, installed and signed in."],
      steps: [
        { text: "Open a terminal and add Recordem:", code: `claude mcp add --transport http --scope user recordem ${mcp}` },
        { text: "Sign in:", code: "claude mcp login recordem" },
        { text: ALLOW },
      ],
      check: { text: "Run `claude mcp list`: Recordem shows **Connected**. Then open Claude Code and ask:", code: ASK },
      access: `${READS} The sign-in page also lists audio, which these tools don’t use.`,
      disconnect: [{ text: "Sign out, then remove it:", code: "claude mcp logout recordem\nclaude mcp remove recordem --scope user" }],
      problems: [
        ["The browser is on another computer", "Run `claude mcp login recordem --no-browser`, open the link it prints, and paste back the address of the page you end on, even if that page doesn’t load."],
        ["“Needs authentication”", "Run `claude mcp login recordem` again."],
        EMPTY, CLOSED,
      ],
    },
    {
      id: "codex", name: "Codex", hint: "Terminal, app and editor",
      who: "For people who use OpenAI’s Codex.",
      need: ["A Recordem account.", "Codex, installed and signed in."],
      steps: [
        { text: "Open the file `.codex/config.toml` in your home folder, or create it. Paste this at the end and save:",
          code: `[mcp_servers.recordem]\nurl = "${mcp}"\nscopes = ["meetings:read", "transcripts:read", "offline_access"]` },
        { text: "In a terminal, sign in:", code: "codex mcp login recordem" },
        { text: ALLOW },
      ],
      check: { text: "Run `codex mcp list`: Recordem shows **OAuth**. Then open Codex and ask:", code: ASK },
      access: `${READS} Keep the \`scopes\` line: without it, Codex asks for every permission, including managing your keys.`,
      disconnect: [{ text: "Sign out, then remove it:", code: "codex mcp logout recordem\ncodex mcp remove recordem" }],
      problems: [
        ["The browser is on another computer", "Run `codex mcp login recordem --no-browser`, open the link it prints, and paste back the address of the page you end on, even if that page doesn’t load."],
        ["I don’t use the terminal", "After step 1, restart the app. Open **Settings** → **MCP servers** and click **Authenticate** next to Recordem."],
        EMPTY, CLOSED,
      ],
    },
    {
      id: "cursor", name: "Cursor", hint: "Now called Grok Build",
      who: "For people who use Cursor, now called Grok Build.",
      notice: "Cursor can’t sign in to the Recordem MCP server yet. Until it can, connect it through the command line, as below.",
      need: ["A Recordem account.", NODE],
      steps: [
        { text: "In a terminal, install the Recordem command line:", code: "npm i -g @recordem/cli" },
        { text: "Sign in. Your browser opens Recordem: click **Allow**.", code: `recordem login --server ${api}` },
        { text: "In your project’s folder, teach Cursor to use it:", code: "npx skills add recordem/recordem -a cursor" },
      ],
      check: { text: "Open that project in Cursor and ask:", code: ASK },
      access: "It can read your meetings, notes, transcripts and audio, and rename a meeting. It can’t delete anything.",
      disconnect: [{ text: "Sign out, then remove the skill from the project:", code: "recordem logout\nnpx skills remove recordem" }],
      problems: [["“not signed in”", "Run the command in step 2 again."], EMPTY, CLOSED],
    },
    {
      id: "vscode", name: "VS Code", hint: "With Copilot",
      who: "For people who use GitHub Copilot in VS Code.",
      need: ["A Recordem account.", "VS Code up to date, with Copilot turned on and a folder open."],
      steps: [
        { text: "Press **F1**, type **Chat: Open Customizations** and press Enter." },
        { text: "Select **MCP Servers**. In the **User** group, click **Add Server** (the plus sign)." },
        { text: "Choose **HTTP (HTTP or Server-Sent Events)** and paste this address.", code: mcp },
        { text: "Type recordem as the server ID. Select **Global**, then **Copilot Global**." },
        { text: "If sign-in doesn’t start, open the server’s **…** menu and click **Authenticate**. In Recordem, sign in and click **Allow**." },
      ],
      check: { text: "Open the chat with **Copilot** selected and ask:", code: ASK },
      access: `${READS} Read the list on the sign-in page before you allow it: VS Code may ask for more than these tools use.`,
      disconnect: [{ text: "In **MCP Servers**, open Recordem’s **…** menu and click **Uninstall**." }],
      problems: [["**Copilot Global** isn’t there", "Update VS Code and Copilot, and select **Copilot** in the chat first."], HTTPS, EMPTY, CLOSED],
    },
    {
      id: "other", name: "Another app", hint: "Any MCP client",
      who: "For any app that accepts remote MCP servers.",
      need: ["A Recordem account.", "An app that supports remote MCP servers (“streamable HTTP”) and browser sign-in (OAuth)."],
      steps: [
        { text: "In the app’s settings, look for **MCP**, **Connectors** or **Integrations**, and add a server." },
        { text: "Paste this address. If it asks for the type, choose HTTP.", code: mcp },
        { text: "If it asks for authentication, choose OAuth and leave the client ID and secret empty." },
        { text: "When Recordem opens, sign in and click **Allow**." },
      ],
      check: { text: "Ask the agent:", code: ASK },
      access: `${READS} Read the list on the sign-in page before you allow it: some apps ask for more than these tools use.`,
      disconnect: [{ text: "Remove the server in the app’s settings." }],
      problems: [["It asks for a token or an API key", "Recordem’s MCP server only takes a browser sign-in. With a key, use the [command line](#server)."], HTTPS, EMPTY, CLOSED],
    },
  ] },
  { title: "Terminal and code", items: [
    {
      id: "cli", name: "Command line", hint: "recordem",
      who: "For people, and agents, that work in a terminal.",
      need: ["A Recordem account.", NODE],
      steps: [
        { text: "Install it:", code: "npm i -g @recordem/cli" },
        { text: "Sign in. Your browser opens Recordem: click **Allow**.", code: `recordem login --server ${api}` },
        { text: "Search for a word someone said:", code: "recordem search \"budget\"" },
      ],
      check: { text: "This lists your latest meetings:", code: "recordem meetings" },
      access: "It can read your meetings, notes, transcripts and audio, and rename a meeting. It can’t delete anything.",
      disconnect: [{ text: "Sign out on this computer:", code: "recordem logout" }],
      problems: [
        ["“command not found”", "Close the terminal and open it again. Or put `npx @recordem/cli` where the steps say `recordem`."],
        ["The browser is on another computer", "Open the link the command prints. You end on a page that doesn’t load: paste its address back in the terminal."],
        EMPTY, CLOSED,
      ],
    },
    {
      id: "skill", name: "Agent skill", hint: "For coding agents",
      who: "For coding agents that run commands, like Claude Code, Codex and Cursor. The skill teaches them to use the Recordem command line.",
      notice: "The skill does nothing on its own. Install the [command line](#cli) and sign in first.",
      need: ["The Recordem [command line](#cli), signed in.", NODE],
      steps: [
        { text: "In your project’s folder, run this and pick your agent:", code: "npx skills add recordem/recordem" },
        { text: "Close your agent and open it again." },
      ],
      check: { text: "Ask your agent:", code: ASK },
      access: "The same as the command line: it reads your meetings and can rename one.",
      disconnect: [{ text: "Remove the skill, and sign out if you no longer use the command line:", code: "npx skills remove recordem\nrecordem logout" }],
      problems: [["The agent says it isn’t signed in", `Run \`recordem login --server ${api}\` yourself, then ask again.`]],
    },
    {
      id: "server", name: "Server or CI", hint: "No browser",
      who: "For scripts and agents that run where nobody can sign in.",
      notice: "This works with the command line, not with MCP: the MCP server only takes a browser sign-in.",
      need: ["To be an owner or admin of the Recordem workspace.", "Node.js 22 or newer on the server."],
      steps: [
        { text: `In Recordem, open [**Settings**](${app}/settings) and create a key. Keep only **See meetings** and **Read transcripts and notes** checked.` },
        { text: "Copy the key. It’s shown once. Save it in your server’s or CI’s secrets as `RECORDEM_TOKEN`." },
        { text: "Set the server’s address too:", code: `export RECORDEM_URL=${api}` },
        { text: "Run any command, without signing in:", code: "npx -y @recordem/cli search \"budget\"" },
      ],
      check: { text: "This shows the key’s workspace and what it can do:", code: "npx -y @recordem/cli whoami" },
      access: "Only what you checked when you created the key, in that workspace.",
      disconnect: [{ text: `In [**Settings**](${app}/settings), click **Revoke** next to the key. It stops working within a minute.` }],
      problems: [
        ["“no server”", "`RECORDEM_URL` isn’t set."],
        ["“not signed in”", "The key is wrong or was revoked. Ignore the advice to run `recordem login` and create a new key."],
        ["“missing scope”", "The key lacks that permission. Create another with it checked."],
      ],
    },
    {
      id: "api", name: "API and SDK", hint: "Build your own",
      who: "For developers who want meetings inside their own product.",
      need: ["A key, created in Recordem’s **Settings**."],
      steps: [
        { text: `Use the [TypeScript SDK](${REPO}/tree/main/packages/sdk), with examples for each call.` },
        { text: `Or call the API directly: its [OpenAPI description](${api}/v1/openapi.json) lists every route.` },
        { text: `To record calls from your own app, read about the [Desktop SDK](${REPO}/tree/main/packages/desktop-sdk).` },
      ],
    },
    {
      id: "self-hosted", name: "Your own server", hint: "Self-hosted",
      who: "For people who run Recordem on their own servers.",
      need: ["Your server’s API and MCP addresses.", "For Claude and ChatGPT, an MCP address they can reach from the internet, over https."],
      steps: [
        { text: "Set `MCP_URL` to the MCP server’s public address, without `/mcp`, for the auth, api and mcp services, and when you build the web app.", code: "MCP_URL=https://mcp.example.com" },
        { text: "Follow any guide here, with your MCP address in place of ours:", code: "https://mcp.example.com/mcp" },
        { text: "For the command line, sign in to your API address:", code: "recordem login --server https://api.example.com" },
      ],
      check: { text: "The MCP server answers with its own address:", code: "curl https://mcp.example.com/.well-known/oauth-protected-resource" },
      problems: [["Sign-in opens the wrong server", "`MCP_URL` or `AUTH_URL` is missing or different in one of the services."]],
    },
  ] },
];
