// The TypeScript client of the Recordem API: a typed method per operation (src/client.ts, generated from openapi.json),
// plus the event stream. A method returns the result itself and throws a RecordemError when the API says no.
//   const recordem = createClient({ baseUrl, token: async () => accessToken });
//   const { items } = await recordem.meetings.list({ limit: 20 });
import { caller, errorOf, RecordemError } from "./call";
import { operationsOf } from "./client";
import type { components, operations, paths } from "./schema";

export type { components, operations, paths };
export type Schemas = components["schemas"];
export type Meeting = Schemas["Meeting"];
export type MeetingDetail = Schemas["MeetingDetail"];
export type Recording = Schemas["Recording"];
export type Transcript = Schemas["Transcript"];
export type Segment = Schemas["Segment"];
export type SpeakerName = Schemas["SpeakerName"];
export type Participants = Schemas["Participants"];
export type StreamEvent = Schemas["StreamEvent"];
export type Notes = Schemas["Notes"];
export type SearchHit = Schemas["SearchHit"];
export type CreatedRecording = Schemas["CreatedRecording"];
export type Upload = Schemas["Upload"];
export type ApiKey = Schemas["ApiKey"];
export type Chat = Schemas["Chat"];
export type ChatDetail = Schemas["ChatDetail"];
export type ChatTurn = Schemas["ChatTurn"];
export type ChatStep = Schemas["ChatStep"];
export type Citation = Schemas["Citation"];
export type AskEvent = Schemas["AskEvent"];
export { clock, noNotes, notesText, speaker, transcriptText } from "./text";
export { clientCredentials, verifyWebhook, WebhookError } from "./backend";
export { RecordemError };

export type Options = {
  baseUrl: string;
  /** An API key (`rk_live_…`), or a function returning a valid access token, called before every request (refresh
   * there; `clientCredentials()` makes one). */
  token: string | (() => Promise<string> | string);
  fetch?: typeof fetch;
};

export function createClient(opts: Options) {
  const token = typeof opts.token === "string" ? () => opts.token as string : opts.token;
  const o = { ...opts, token };
  return { ...operationsOf(caller(opts.baseUrl.replace(/\/$/, ""), token, opts.fetch)), stream: (s: StreamOptions) => stream(o, s),
    /** Ask your meetings something: calls `onEvent` as the answer is written, and resolves with the finished turn. */
    ask: (body: Schemas["Ask"], onEvent?: (e: AskEvent) => void, signal?: AbortSignal) => ask(o, body, onEvent, signal) };
}
export type Client = ReturnType<typeof createClient>;

export type StreamOptions = {
  recordingId?: string;
  onEvent: (e: StreamEvent) => void;
  /** Called once the stream is open, and again after every reconnect: re-read the current state there. */
  onOpen?: () => void;
  signal?: AbortSignal;
};

/** The events of a text/event-stream body. */
async function* events(body: ReadableStream<Uint8Array>) {
  const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
      const lines = buf.slice(0, i).split("\n");
      const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
      if (data) yield { event: lines.find((l) => l.startsWith("event: "))?.slice(7), data };
    }
  }
}

async function ask(opts: Options & { token: () => Promise<string> | string }, body: Schemas["Ask"], onEvent?: (e: AskEvent) => void, signal?: AbortSignal): Promise<ChatTurn> {
  const res = await (opts.fetch ?? fetch)(`${opts.baseUrl.replace(/\/$/, "")}/v1/ask`, {
    method: "POST", signal, body: JSON.stringify(body),
    headers: { authorization: `Bearer ${await opts.token()}`, "content-type": "application/json", accept: "text/event-stream" },
  });
  if (!res.ok || !res.body) throw await errorOf(res);
  for await (const { data } of events(res.body)) {
    const e = JSON.parse(data) as AskEvent;
    onEvent?.(e);
    if (e.type === "end") return e.turn;
  }
  throw new RecordemError(res.status, "interrupted", "the answer was cut short");
}

/** Follows GET /v1/stream (SSE over fetch, so the token goes in a header), reconnecting with backoff until aborted. */
async function stream(opts: Options & { token: () => Promise<string> | string }, o: StreamOptions) {
  const q = o.recordingId ? `?recording_id=${o.recordingId}` : "";
  for (let attempt = 0; !o.signal?.aborted; attempt++) {
    try {
      const res = await (opts.fetch ?? fetch)(`${opts.baseUrl}/v1/stream${q}`, {
        headers: { authorization: `Bearer ${await opts.token()}`, accept: "text/event-stream" }, signal: o.signal,
      });
      if (!res.ok || !res.body) throw new Error(`stream: ${res.status}`);
      attempt = 0;
      for await (const { event, data } of events(res.body)) {
        if (event === "ready") o.onOpen?.();
        else o.onEvent(JSON.parse(data) as StreamEvent);
      }
    } catch (e) {
      if (o.signal?.aborted) return;
      console.warn("recordem stream:", (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, Math.min(30_000, 500 * 2 ** attempt)));
  }
}
