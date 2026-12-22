// The Mac's side of a call on the real Google Meet (call.mjs is the other): recordem-desktop, told to record every call it
// notices, as the app does with "always", and an API that only takes notes. What happens goes to OUT/events.jsonl, one JSON
// a line; the audio stays in the recordings' folder. It runs until OUT/stop exists.
//   OUT=~/recordem-lab/real/mute RECORDEM_DESKTOP=… node real.mjs
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const ENGINE = process.env.RECORDEM_DESKTOP ?? "/Applications/Recordem Dev.app/Contents/MacOS/recordem-desktop";
const DATA = join(homedir(), "recordem-lab"), OUT = process.env.OUT ?? join(DATA, "real", "call");
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
rmSync(join(DATA, "recordings"), { recursive: true, force: true });
const note = (event, payload = {}) => appendFileSync(join(OUT, "events.jsonl"), JSON.stringify({ at: Date.now(), event, payload }) + "\n");

http.createServer(async (req, res) => {
  const b = []; for await (const c of req) b.push(c);
  const body = Buffer.concat(b), [, , , id, what, track] = req.url.split("/");
  const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (what === "live") { const l = JSON.parse(body); if (l.segments.length || l.reader?.length) note("live", { id, ...l }); return json({ n: l.from + l.segments.length, stop: false }); }
  if (what === "transcript") note("transcript", { id, ...JSON.parse(body) });
  if (what === "tracks") note("track", { id, track, bytes: body.length });
  json(req.url.endsWith("/profiles") ? { error: "not_found" } : {}, req.url.endsWith("/profiles") ? 404 : 200);
}).listen(8444, "127.0.0.1");

const engine = spawn(ENGINE, { stdio: ["pipe", "pipe", openSync(join(OUT, "engine.log"), "w")] });
let id = 0; const waiting = new Map();
const ask = (cmd, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); engine.stdin.write(JSON.stringify({ id, cmd, params }) + "\n"); });
const record = async (window, tries = 60) => {
  const recording = crypto.randomUUID();
  const claims = Buffer.from(JSON.stringify({ recording, exp: Math.floor(Date.now() / 1000) + 7200 })).toString("base64url");
  try { await ask("startRecording", { windowId: window.id, uploadToken: "x." + claims + ".x" }); }
  catch (e) { if (tries && /already recording/.test(e.message)) setTimeout(() => record(window, tries - 1), 1000); else note("not-recorded", { window, error: e.message }); }
};
// Where the call showed someone speaking and the recording has nothing but zeros, for 10 s or more: `deaf`.
const listen = (rec) => {
  const dir = join(DATA, "recordings", rec), wav = readFileSync(join(dir, "system.wav")).subarray(44);
  const lines = readFileSync(join(dir, "speakers.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  let from = null;
  const shut = (s) => { if (from !== null && s - from >= 10) note("deaf", { id: rec, from, to: s }); from = null; };
  const seconds = Math.floor(wav.length / 32000);
  for (let s = 0; s < seconds; s++) {
    const shown = lines.findLast((l) => l.t_ms <= s * 1000)?.speaking?.length, zeros = wav.subarray(s * 32000, (s + 1) * 32000).every((b) => b === 0);
    if (shown && zeros) from ??= s; else shut(s);
  }
  shut(seconds);
};
createInterface({ input: engine.stdout }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id) { const [ok, no] = waiting.get(m.id); waiting.delete(m.id); return m.ok ? ok(m.result) : no(new Error(m.error)); }
  if (["realtime-event", "log"].includes(m.event)) return;
  note(m.event, m.payload);
  if (m.event === "meeting-detected") record(m.payload.window);
  if (m.event === "recording-ended") try { listen(m.payload.recordingId); } catch (e) { note("not-listened", { error: e.message }); }
});
engine.on("exit", (code) => { note("engine-exit", { code }); process.exit(code ?? 1); });
const init = await ask("init", { apiUrl: "http://127.0.0.1:8444", dataDir: DATA, languages: process.env.LANGUAGES ?? "pt", live: true, keepAudio: true, selfName: "Mac de Teste" });
if (!init.modelsReady) await ask("downloadModels");
note("ready", { permissions: await ask("permissions") });
setInterval(() => existsSync(join(OUT, "stop")) && engine.stdin.end(), 1000);
