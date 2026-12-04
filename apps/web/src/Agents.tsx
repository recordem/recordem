// How an agent (Claude, ChatGPT…) reads the same meetings: the MCP server's address, and where it goes in each app.
import { useState } from "react";
import { link } from "./router";

const MCP = `${__MCP_URL__}/mcp`;

export function Agents() {
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" {...link("/")}><span className="dot" /> Recordem</a>
        <a className="muted small" {...link("/")}>← All meetings</a>
      </header>
      <main className="agents">
        <h1>Agents</h1>
        <p className="muted">Ask Claude, ChatGPT or another assistant about your meetings. Connect it once, with this address:</p>
        <Copy text={MCP} label="Copy the address" />
        <div className="apps">
          <section>
            <h2>Claude</h2>
            <ol>
              <li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors</a>. Click <b>+ Add</b>, then <b>Add custom connector</b>.</li>
              <li>Paste the address and click <b>Continue</b>. If it asks for a name, type Recordem.</li>
              <li>Keep what Claude has selected, and go on until you click <b>Add</b>.</li>
              <li>If you see <b>Connect</b>, click it. Sign in to Recordem and click <b>Allow</b>.</li>
            </ol>
            <p className="muted small">On Team and Enterprise, an owner has to add it first.</p>
          </section>
          <section>
            <h2>ChatGPT</h2>
            <ol>
              <li>Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins</a>. Click the plus button, then <b>Add custom MCP server</b>.</li>
              <li>Name it Recordem, paste the address and choose <b>OAuth</b>.</li>
              <li>Check <b>I understand and want to continue</b>. Click <b>Create as a plugin</b>.</li>
              <li>Install it, sign in to Recordem and click <b>Allow</b>.</li>
            </ol>
            <p className="muted small">Needs ChatGPT Pro, Business, Enterprise or Edu. In a company or school, an admin may have to add it.</p>
          </section>
          <section>
            <h2>Claude Code</h2>
            <ol>
              <li>Run this in a terminal:
                <Copy text={`claude mcp add --transport http --scope user recordem ${MCP}`} label="Copy the command that adds Recordem" /></li>
              <li>Then this, and click <b>Allow</b> in the page that opens:
                <Copy text="claude mcp login recordem" label="Copy the command that signs in" /></li>
            </ol>
          </section>
          <section>
            <h2>Another app</h2>
            <p>Add the address above as a remote MCP server, then sign in to Recordem.</p>
            <h2>What it can do</h2>
            <ul>
              <li>Find a meeting, or something that was said</li>
              <li>Read the summary, action items and transcript</li>
              <li>It can’t change or delete anything</li>
            </ul>
          </section>
        </div>
      </main>
    </div>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <code>{text}</code>
      <button className="small" aria-label={done ? "Copied" : label}
        onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? "Copied" : "Copy"}</button>
    </div>
  );
}
