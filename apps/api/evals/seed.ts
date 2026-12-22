// Writes calls to a database for the questions in cases.json.
import { meetings, notes, recordings, transcripts, type Db } from "@recordem/db";
import { inArray } from "drizzle-orm";

type Seed = {
  id: string; title: string; at: string; minutes: number; language: string; live?: boolean;
  /** [m:ss, who, text]; "me" is the person who asks. */
  said: [at: string, who: string, text: string][];
  summary?: string; tasks?: [text: string, owner: string | null][]; topics?: { title: string; points: string[] }[];
};

export async function calls(db: Db, workspaceId: string, person: string, seeds: Seed[]) {
  const ids = seeds.map((s) => s.id);
  await db.delete(meetings).where(inArray(meetings.id, ids));
  for (const s of seeds) {
    const startedAt = new Date(s.at), endedAt = s.live ? null : new Date(startedAt.getTime() + s.minutes * 60_000);
    const others = [...new Set(s.said.map(([, who]) => who))].filter((w) => w !== "me");
    const ms = (t: string) => t.split(":").reduce((n, x) => n * 60 + Number(x), 0) * 1000;
    await db.insert(meetings).values({ id: s.id, workspaceId, title: s.title, startsAt: startedAt, endsAt: endedAt, createdBy: person });
    await db.insert(recordings).values({ id: s.id, workspaceId, meetingId: s.id, owner: person, startedAt, endedAt, attendees: [...others, "Sam Rivera"] });
    await db.insert(transcripts).values({
      recordingId: s.id, workspaceId, status: s.live ? "live" : "final", language: s.language,
      speakers: [{ label: "mic", name: "Sam Rivera", source: "platform" }, ...others.map((name, i) => ({ label: `system:${i + 1}`, name, source: "platform" as const }))],
      segments: s.said.map(([at, who, text]) => ({ start_ms: ms(at), end_ms: ms(at) + 6000, channel: who === "me" ? "mic" as const : "system" as const, speaker: who === "me" ? "mic" : `system:${others.indexOf(who) + 1}`, text })),
    });
    if (s.summary) await db.insert(notes).values({ recordingId: s.id, workspaceId, summary: s.summary, actionItems: (s.tasks ?? []).map(([text, owner]) => ({ text, owner })), topics: s.topics ?? [], language: s.language, model: "seed" });
  }
}
