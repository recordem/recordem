// Conversations with the meetings, kept outside the screens: an answer goes on being written while the person looks at
// another page, and is there when they come back.
import { RecordemError, type ChatTurn } from "@recordem/sdk";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";

export type ChatState = {
  /** null until it is read. */
  turns: ChatTurn[] | null;
  /** Why a question wasn't taken, or the conversation couldn't be read. */
  error: "too_many" | "failed" | null;
};

const EMPTY: ChatState = { turns: null, error: null };
const chats = new Map<string, ChatState>();
const writing = new Set<string>();
const heard = new Set<() => void>();
const get = (id: string) => chats.get(id) ?? EMPTY;
const set = (id: string, next: Partial<ChatState>) => { chats.set(id, { ...get(id), ...next }); heard.forEach((f) => f()); };
const subscribe = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };
/** Tells the list of conversations that one was asked, answered or deleted. */
const listed = new Set<() => void>();
export const onChats = (f: () => void) => { listed.add(f); return () => { listed.delete(f); }; };
const changed = () => listed.forEach((f) => f());

async function load(id: string) {
  await api.chats.get(id).then(
    (c) => { if (!writing.has(id)) set(id, { turns: c.turns, error: null }); },
    (e: unknown) => { if (!writing.has(id)) set(id, e instanceof RecordemError && e.status === 404 ? { turns: [], error: null } : { error: "failed" }); });   // none yet: a new one
}

/** A conversation; one being answered elsewhere (another tab, before a reload) is read again until it is done. */
export function useChat(id: string | null): ChatState {
  const state = useSyncExternalStore(subscribe, () => (id ? get(id) : EMPTY));
  useEffect(() => { if (id && !writing.has(id)) void load(id); }, [id]);
  const waiting = !!id && !writing.has(id) && state.turns?.at(-1)?.status === "answering";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(id!), 2000);
    return () => clearInterval(timer);
  }, [waiting, id]);
  return state;
}

/** Asks in a conversation, a new one when its id is new. The answer shows as it is written. */
export async function ask(id: string, question: string, meetingId?: string) {
  if (writing.has(id)) return;
  writing.add(id);
  const before = (get(id).turns ?? []).filter((t) => !(t.status === "failed" && t.question === question));
  let turn: ChatTurn = { id: "new", question, status: "answering", answer: "", steps: [], citations: [], during_ms: null, created_at: new Date().toISOString() };
  const show = (next: Partial<ChatTurn>) => { turn = { ...turn, ...next }; set(id, { turns: [...before, turn], error: null }); };
  show({});
  try {
    const done = await api.ask({ chat_id: id, meeting_id: meetingId, question, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }, (e) => {
      if (e.type === "step") show({ steps: [...turn.steps, e.step] });
      if (e.type === "text") show({ answer: turn.answer + e.text });
      if (e.type === "cite") show({ citations: [...turn.citations, e.citation] });
      if (e.type === "clear") show({ answer: "", citations: [] });
    });
    show(done);
    writing.delete(id);
  } catch (e) {
    writing.delete(id);
    if (e instanceof RecordemError && e.status === 429) set(id, { turns: before, error: "too_many" });
    // The connection went, not the answer: it is still being written over there.
    else if (!(e instanceof RecordemError) || e.code === "interrupted") { await load(id); if (get(id).error) show({ status: "failed", answer: null }); }
    else show({ status: "failed", answer: null });
  }
  changed();
}

export async function forget(id: string) {
  await api.chats.delete(id);
  chats.delete(id);
  changed();
}

let me: Promise<boolean> | null = null;
/** Whether questions can be asked here; null until it is known. */
export function useCanAsk(): boolean | null {
  const [can, setCan] = useState<boolean | null>(null);
  useEffect(() => { (me ??= api.me().then((m) => m.can_ask, () => { me = null; return false; })).then(setCan); }, []);
  return can;
}
