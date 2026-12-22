// The language model of the tests: an OpenAI-compatible chat API that writes the notes by fixed rules, from the
// transcript the worker sends ("[mm:ss] Who: text"). Who says "I'll …" takes an action item; a voice without a name
// that says "I'm Ana Souza" gets it. It answers questions too (apps/api/src/ask), as a stream: it searches the question's
// long words, then repeats the first line found and cites it; about one meeting, straight from its transcript.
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

type Message = { role: string; content: string | null };
const LINE = /^\s*\[(\d+:\d\d)\] .+?: (.*)$/;

function answered(messages: Message[]) {
  // As some providers do once in a while: a tool call written out as the answer. Asked again without tools, it answers.
  const again = messages.at(-1)!.content?.startsWith("Looking in the calls found this:");
  if (again) return { content: "January, I found it on the second try." };
  if (messages.at(-1)!.content?.includes("garbled")) return { content: '<｜DSML｜ calls>\n<｜DSML｜ invoke name="list_calls">' };
  const asked = messages.findLastIndex((m) => m.role === "user"), question = messages[asked]!.content!.split("\n")[1]!;
  const words = question.toLowerCase().match(/\p{L}{5,}/gu) ?? [];
  const system = messages[0]!.content!, about = system.includes("The question is about this call");
  const found = messages.slice(asked).find((m) => m.role === "tool")?.content ?? (about ? system.slice(system.indexOf("\n# ")) : null);
  if (found === null) return { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "search", arguments: JSON.stringify({ queries: [words.join(" or ") || question] }) } }] };
  let ref = "";
  for (const line of found.split("\n")) {
    ref = line.match(/^(?:# )?([0-9a-f]{8}) \| /)?.[1] ?? ref;
    const said = line.match(LINE);
    if (said && words.some((w) => said[2]!.toLowerCase().includes(w))) return { content: `**Yes:** ${said[2]} {${ref}@${said[1]}}` };
  }
  return { content: "I didn't find it in your meetings." };
}

/** An answer as the API streams it, in small pieces. */
function streamed(delta: ReturnType<typeof answered>) {
  const pieces = delta.content ? delta.content.match(/[^]{1,7}/g)!.map((content) => ({ content })) : [delta];
  const chunks = [...pieces.map((d) => ({ delta: d, finish_reason: null })), { delta: {}, finish_reason: delta.content ? "stop" : "tool_calls" }];
  return new Response(chunks.map((c) => `data: ${JSON.stringify({ id: "x", model: "fake", created: 0, choices: [{ index: 0, ...c }] })}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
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
    const { messages, stream } = (await req.json()) as { messages: Message[]; stream?: boolean };
    if (stream) return streamed(answered(messages));
    return Response.json({ choices: [{ message: { content: JSON.stringify(notes(messages.at(-1)!.content!)) }, finish_reason: "stop" }], usage: {} });
  },
});
