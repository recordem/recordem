// Asks the assistant (src/ask) questions whose answer is known and says which came out right: run it before changing its
// prompt, tools or model. Needs LLM_API_KEY and a throwaway database, already migrated: DATABASE_URL.
//   bun evals/run.ts [cases.json] [--only text] [--say]      --say prints every answer, not only the wrong ones
// A case is right when the answer has every `says` (each a regular expression, any case), none of `never`, and cites one of
// the calls in `cites` (their refs; [] means it should cite none). With `looks: false`, it has to answer without looking anywhere. The file's own calls are written to the database first.
import { calls as saved } from "./seed";
import { connect, type ChatTurn } from "@recordem/db";
import { answer, type Answer } from "../src/ask/agent";
import { open } from "../src/ask/calls";
import { MODEL } from "../src/ask/model";

export type Case = { ask: string | string[]; about?: string; says?: string[]; never?: string[]; cites?: string[]; looks?: boolean };
type File = { workspace: string; person: string; zone?: string; /** When the questions are asked; without it, now. */ now?: string; calls?: Parameters<typeof saved>[3]; cases: Case[] };

const args = process.argv.slice(2), flag = (n: string) => args.includes(n);
const only = flag("--only") ? args[args.indexOf("--only") + 1]! : "";
const path = args.find((a) => a.endsWith(".json")) ?? new URL("./cases.json", import.meta.url).pathname;
const f = await Bun.file(path).json() as File;
const db = connect(process.env.DATABASE_URL!);
if (f.calls) await saved(db, f.workspace, f.person, f.calls);

type Result = { c: Case; last: Answer | null; error?: string; wrong: string[]; ms: number; first: number; tokens: number };

async function run(c: Case): Promise<Result> {
  const turns: ChatTurn[] = [], questions = [c.ask].flat();
  let last: Answer | null = null, ms = 0, first = 0, tokens = 0;
  try {
    for (const question of questions) {
      const t0 = Date.now(); first = 0;
      const calls = await open(db, f.workspace, f.person, f.zone ?? "UTC", f.now ? () => new Date(f.now!) : undefined);
      last = await answer({ calls, about: c.about ? calls.byRef.get(c.about) : undefined, turns, question, onEvent: (e) => { if (e.type === "text") first ||= Date.now() - t0; if (e.type === "clear") first = 0; } });
      ms = Date.now() - t0;
      tokens += (last.usage as { inputTokens?: number }).inputTokens ?? 0;
      turns.push({ question, answer: last.answer, citations: last.citations } as ChatTurn);
    }
  } catch (e) { return { c, last, error: String((e as Error).message ?? e).slice(0, 300), wrong: ["error"], ms, first, tokens }; }
  const text = last!.answer, cited = last!.citations.map((x) => x.recording_id.slice(0, 8));
  const wrong = [
    ...(c.says ?? []).filter((r) => !new RegExp(r, "i").test(text)).map((r) => `doesn't say ${r}`),
    ...(c.never ?? []).filter((r) => new RegExp(r, "i").test(text)).map((r) => `says ${r}`),
    ...(c.cites && (c.cites.length ? !c.cites.some((r) => cited.includes(r)) : cited.length > 0) ? [`cites ${[...new Set(cited)].join(", ") || "nothing"}, not ${c.cites.join(" or ") || "nothing"}`] : []),
  ];
  if (c.looks === false && last!.steps.length) wrong.push("looked elsewhere");
  return { c, last, wrong, ms, first, tokens };
}

const cases = f.cases.filter((c) => JSON.stringify(c.ask).toLowerCase().includes(only.toLowerCase()));
const results: Result[] = [];
const queue = [...cases];
await Promise.all(Array.from({ length: 4 }, async () => { for (let c; (c = queue.shift()); ) results.push(await run(c)); }));

for (const r of results.sort((a, b) => cases.indexOf(a.c) - cases.indexOf(b.c))) {
  console.log(`${r.wrong.length ? "✗" : "✓"} ${[r.c.ask].flat().join(" → ")}  (${(r.ms / 1000).toFixed(1)} s, first words ${(r.first / 1000).toFixed(1)} s, ${Math.round(r.tokens / 1000)}k tokens)`);
  if (r.wrong.length) console.log(`    ${r.wrong.join("; ")}${r.error ? `: ${r.error}` : ""}`);
  if (r.last && (r.wrong.length || flag("--say"))) {
    console.log(`    looked: ${r.last.steps.map((s) => s.query ?? `${s.kind}${s.meeting ? ` ${s.meeting.title}` : ""}`).join(" · ") || "nowhere else"}`);
    console.log(r.last.answer.replace(/\[\^(\d+)\]/g, (_, n) => { const c = r.last!.citations.find((x) => x.n === Number(n))!; return `[${c.recording_id.slice(0, 8)}${c.start_ms === null ? "" : `@${Math.floor(c.start_ms / 1000)}s`}]`; }).replace(/^/gm, "    | "));
  }
}
const mid = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
console.log(`\n${MODEL}: ${results.filter((r) => !r.wrong.length).length} of ${results.length} right; half in ${(mid(results.map((r) => r.ms)) / 1000).toFixed(1)} s; ${Math.round(mid(results.map((r) => r.tokens)) / 1000)}k tokens read a question`);
process.exit(results.some((r) => r.wrong.length) ? 1 : 0);
