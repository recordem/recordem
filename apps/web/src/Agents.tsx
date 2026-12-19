// How an agent (Claude, ChatGPT…) reads the same meetings: the MCP server's address, and where it goes in each app.
import type { Key } from "@recordem/i18n";
import { Rich } from "@recordem/ui";
import { useState } from "react";
import { Frame } from "./Frame";
import { useT } from "./i18n";

const MCP = `${__MCP_URL__}/mcp`;

type Step = { text: Key; href?: string; copy?: [code: string, label: Key] };
type App = { name: string | Key; hint: Key; steps: Step[] };
const APPS: App[] = [
  { name: "Claude", hint: "agents_claude_hint", steps: [
    { text: "agents_claude_1", href: "https://claude.ai/customize/connectors" }, { text: "agents_claude_2" }, { text: "agents_claude_3" }] },
  { name: "ChatGPT", hint: "agents_chatgpt_hint", steps: [
    { text: "agents_chatgpt_1", href: "https://chatgpt.com/plugins" }, { text: "agents_chatgpt_2" }, { text: "agents_chatgpt_3" }, { text: "agents_chatgpt_4" }] },
  { name: "Claude Code", hint: "agents_terminal", steps: [
    { text: "agents_code_1", copy: [`claude mcp add --transport http --scope user recordem ${MCP}`, "agents_code_1_copy"] },
    { text: "agents_allow", copy: ["claude mcp login recordem", "agents_code_2_copy"] }] },
  { name: "agents_cli", hint: "agents_cli_hint", steps: [
    { text: "agents_cli_1", href: "https://nodejs.org", copy: ["npm i -g @recordem/cli", "agents_cli_1_copy"] },
    { text: "agents_cli_2", copy: [`recordem login --server ${__API_AUDIENCE__}`, "agents_cli_2_copy"] },
    { text: "agents_cli_3", copy: ["npx skills add recordem/recordem -g", "agents_cli_3_copy"] }] },
  { name: "agents_other", hint: "agents_other_hint", steps: [{ text: "agents_other_1" }, { text: "agents_allow" }] },
];

export function Agents() {
  const { t } = useT();
  return (
    <Frame>
      <main className="settings agents">
        <h1>{t("nav_agents")}</h1>
        <section>
          <h2>{t("agents_address")}</h2>
          <p className="t2">{t("agents_address_sub")}</p>
          <Copy text={MCP} label={t("agents_copy_address")} />
        </section>
        <section>
          <h2>{t("agents_connect")}</h2>
          <div className="list apps">
            {APPS.map((a, i) => (
              <details key={a.name} name="app" open={i === 0}>
                <summary><b>{a.name.startsWith("agents_") ? t(a.name as Key) : a.name}</b> <span className="t2 sm">{t(a.hint)}</span></summary>
                <ol>
                  {a.steps.map((s, j) => <li key={j}><Rich text={t(s.text)} href={s.href} />{s.copy && <Copy text={s.copy[0]} label={t(s.copy[1])} />}</li>)}
                </ol>
              </details>
            ))}
          </div>
          <p className="t2 sm">{t("agents_admin")}</p>
        </section>
      </main>
    </Frame>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const { t } = useT();
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <code>{text}</code>
      <button className="btn btn-sm" aria-label={done ? t("copied") : label}
        onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}>{done ? t("copied") : t("copy")}</button>
    </div>
  );
}
