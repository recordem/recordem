// How an agent (Claude, ChatGPT…) reads the same meetings: the MCP server's address, and where it goes in each app.
import { useState } from "react";
import { link, list } from "./router";

const MCP = `${__MCP_URL__}/mcp`;

export function Agents() {
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" {...link("/")}><span className="dot" /> Recordem</a>
        <a className="muted small" {...link(list())}>← All meetings</a>
      </header>
      <main className="settings agents">
        <h1>Agents</h1>
        <section>
          <h2>Your address</h2>
          <p className="muted small">Add it to an assistant, and it can search your meetings and read their notes and transcripts.</p>
          <Copy text={MCP} label="Copy the address" />
        </section>
        <section>
          <h2>Connect</h2>
          <div className="apps">
            <App name="Claude" hint="Web, desktop and phone" open>
              <li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors</a>, then <b>+ Add</b> and <b>Add custom connector</b>.</li>
              <li>Paste the address, keep what is selected, and go on until <b>Add</b>.</li>
              <li>Click <b>Connect</b> if you see it, sign in and click <b>Allow</b>.</li>
            </App>
            <App name="ChatGPT" hint="Pro, Business, Enterprise and Edu">
              <li>Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins</a>, click the plus button, then <b>Add custom MCP server</b>.</li>
              <li>Name it Recordem, paste the address and choose <b>OAuth</b>.</li>
              <li>Check <b>I understand and want to continue</b>, then <b>Create as a plugin</b>.</li>
              <li>Install it, sign in and click <b>Allow</b>.</li>
            </App>
            <App name="Claude Code" hint="Terminal">
              <li>Add Recordem.<Copy text={`claude mcp add --transport http --scope user recordem ${MCP}`} label="Copy the command that adds Recordem" /></li>
              <li>Sign in and click <b>Allow</b>.<Copy text="claude mcp login recordem" label="Copy the command that signs in" /></li>
            </App>
            <App name="Command line and skill" hint="Terminal agents">
              <li>Install it, with <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> 22 or newer.<Copy text="npm i -g @recordem/cli" label="Copy the command that installs the command line" /></li>
              <li>Sign in and click <b>Allow</b>. It can also rename meetings.<Copy text={`recordem login --server ${__API_AUDIENCE__}`} label="Copy the command that signs in the command line" /></li>
              <li>Teach your agent to use it. The installer warns that meetings hold other people’s words: choose <b>Yes</b> to go on.<Copy text="npx skills add recordem/recordem -g" label="Copy the command that adds the skill" /></li>
            </App>
            <App name="Another app" hint="Anything that speaks MCP">
              <li>Add the address as a remote MCP server.</li>
              <li>Sign in and click <b>Allow</b>.</li>
            </App>
          </div>
          <p className="muted small">In a company or school, an admin may have to add it first.</p>
        </section>
      </main>
    </div>
  );
}

/** One way to connect, folded; opening one closes the others. */
function App({ name, hint, open, children }: { name: string; hint: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details name="app" open={open}>
      <summary><b>{name}</b> <span className="muted small">{hint}</span></summary>
      <ol>{children}</ol>
    </details>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <code>{text}</code>
      <button className="ghost small" aria-label={done ? "Copied" : label}
        onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? "Copied" : "Copy"}</button>
    </div>
  );
}
