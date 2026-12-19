// The language model of the tests: an OpenAI-compatible chat API that writes the notes by fixed rules, from the
// transcript the worker sends ("[mm:ss] Who: text"). Who says "I'll …" takes an action item; a voice without a name
// that says "I'm Ana Souza" gets it.
type Line = { who: string; text: string };

function notes(prompt: string) {
  const title = prompt.match(/^Title: (.*)$/m)?.[1] ?? "";
  const lines: Line[] = [...prompt.matchAll(/^\[\d+:\d+\] (.+?): (.*)$/gm)].map(([, who, text]) => ({ who, text }));
  const voices = new Set(lines.map((l) => l.who));
  return {
    summary: `Summary of ${title}: ${voices.size} people spoke.`,
    action_items: lines.flatMap((l) => (l.text.match(/I'll [^.!?]+/g) ?? []).map((text) => ({ text, owner: l.who === "The person recording" ? null : l.who }))),
    topics: lines.length ? [{ title: "What was said first", points: [lines[0].text] }] : [],
    speakers: lines.flatMap((l) => {
      const name = l.who.startsWith("system:") && l.text.match(/I'm (\p{Lu}\p{L}+(?: \p{Lu}\p{L}+)*)/u)?.[1];
      return name ? [{ label: l.who, name, evidence: "self_introduction", quote: l.text }] : [];
    }),
  };
}

/** What the server measured (apps/worker/src/measure.ts), kept to be read back by scripts/smoke.ts. */
const measured: unknown[] = [], told: string[] = [];

Bun.serve({
  port: 39430,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/measured/v1/batch") { measured.push(...((await req.json()) as { batch: unknown[] }).batch); return Response.json({ accepted: 1 }); }
    // Telegram, for the team's key moments (apps/worker/src/team.ts).
    if (path.startsWith("/telegram/bot")) { told.push(((await req.json()) as { text: string }).text); return Response.json({ ok: true }); }
    if (path === "/told") return Response.json(told);
    if (path === "/measured") return Response.json(measured);
    const { messages } = (await req.json()) as { messages: { role: string; content: string }[] };
    return Response.json({ choices: [{ message: { content: JSON.stringify(notes(messages.at(-1)!.content)) }, finish_reason: "stop" }], usage: {} });
  },
});
