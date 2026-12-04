// How to connect an agent to this server: the site's guide, with this server's own addresses.
import { ConnectGuide } from "../../site/src/connect/Guide";
import { link } from "./router";

const URLS = { mcp: `${__MCP_URL__}/mcp`, api: __API_AUDIENCE__, app: location.origin };

export function Connect() {
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" {...link("/")}><span className="dot" /> Recordem</a>
        <a className="muted small" {...link("/")}>← All meetings</a>
      </header>
      <main className="connect">
        <h1>Connect agents</h1>
        <p className="muted">Let Claude, ChatGPT or another agent read your meetings, so you can ask it what was said and decided.</p>
        <ConnectGuide urls={URLS} />
      </main>
    </div>
  );
}
