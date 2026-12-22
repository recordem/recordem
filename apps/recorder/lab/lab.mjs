// A call with no one in it, to test the engine end to end on a throwaway Mac: Chrome opens "meet.google.com" (call.html, served
// here), voices made by macOS speak in turns, and recordem-desktop notices the call, records it and sends it to an API that
// only takes notes. Then: was it noticed, did it end, was everything said heard, by the right names?
//   node lab.mjs [scenario]        needs the models (downloaded the first time) and scripts/lab.sh's permissions
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const HERE = import.meta.dirname;
const SNAPSHOTS = join(HERE, "../crates/scrape/fixtures");
const ENGINE = process.env.RECORDEM_DESKTOP ?? "/Applications/Recordem Dev.app/Contents/MacOS/recordem-desktop";
const DATA = join(homedir(), "recordem-lab");
const TMP = "/tmp/recordem-lab";
const scenario = JSON.parse(readFileSync(join(HERE, "scenarios", `${process.argv[2] ?? "meet"}.json`), "utf8"));
rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true }); mkdirSync(DATA, { recursive: true });
rmSync(join(DATA, "recordings"), { recursive: true, force: true });

const sh = (cmd, ...args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
scenario.lines.forEach((l, i) => sh("say", "-v", l.voice, "-r", "165", "-o", `${TMP}/${i}.wav`, "--data-format=LEI16@24000", l.text));
sh("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${TMP}/key.pem`, "-out", `${TMP}/cert.pem`, "-days", "2", "-subj", "/CN=meet.google.com");

const got = { events: [], live: [], transcript: null, tracks: [], said: {} };
// With scenario.mic, Chrome opens first and learns the microphones' names; the recorder starts after that (call.html).
let pageReady, letGo;
const ready = new Promise((r) => (pageReady = r)), go = new Promise((r) => (letGo = r));
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a);
const body = async (req) => { const b = []; for await (const c of req) b.push(c); return Buffer.concat(b); };

https.createServer({ key: readFileSync(`${TMP}/key.pem`), cert: readFileSync(`${TMP}/cert.pem`) }, (req, res) => {
  const [, what, name] = req.url.split("/");
  const send = (type, data) => { res.setHeader("content-type", type); res.end(data); };
  if (what === "snapshot") return send("application/json", readFileSync(join(SNAPSHOTS, scenario.app, `${name}.json`)));
  if (what === "voice") return send("audio/wav", readFileSync(`${TMP}/${Number(name)}.wav`));
  if (what === "scenario") return send("application/json", JSON.stringify(scenario));
  if (what === "ready") { log("page: knows the microphones"); pageReady(); return res.end(); }
  if (what === "go") return go.then(() => res.end("go"));
  if (what === "joined" || what === "left") { got.said[what] = Date.now(); log(`page: ${what} the call`); return res.end(); }
  send("text/html", readFileSync(join(HERE, "call.html")));
}).listen(8443, "127.0.0.1");

http.createServer(async (req, res) => {
  const b = await body(req), path = req.url;
  const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (path.endsWith("/live")) { const l = JSON.parse(b); got.live.push(l); return json({ n: l.from + l.segments.length, stop: false }); }
  if (path.endsWith("/transcript")) { got.transcript = JSON.parse(b); return json({}); }
  if (path.includes("/tracks/")) { got.tracks.push([path.split("/").at(-1), b.length]); return json({}); }
  if (path.endsWith("/profiles")) return json({ error: "not_found" }, 404);
  json({});
}).listen(8444, "127.0.0.1");

const openChrome = () => spawn("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${TMP}/chrome`, "--no-first-run", "--no-default-browser-check", "--ignore-certificate-errors",
  "--host-resolver-rules=MAP meet.google.com:443 127.0.0.1:8443", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",
  "--force-renderer-accessibility", "--window-size=1500,950", "https://meet.google.com/abc-defg-hij"]);
if (scenario.mic && !scenario.prompt) {
  const def = sh("system_profiler", "SPAudioDataType").split(/\n\s*\n/).find((b) => b.includes("Default Input Device: Yes")) ?? "";
  if (def.includes(scenario.mic)) throw new Error(`"${scenario.mic}" is the default microphone: the scenario needs another`);
  openChrome();
  await ready;
}
let engine, id = 0; const waiting = new Map(), hopes = [];
const ask = (cmd, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); engine.stdin.write(`${JSON.stringify({ id, cmd, params })}\n`); });
const event = (name, test = () => true, seconds = 60) => new Promise((ok, no) => {
  const old = got.events.find((e) => e.event === name && test(e.payload));
  if (old) return ok(old.payload);
  const t = setTimeout(() => no(new Error(`no ${name} after ${seconds} s`)), seconds * 1000);
  hopes.push((e) => e.event === name && test(e.payload) && (clearTimeout(t), ok(e.payload), true));
});
const heardFromEngine = (l) => {
  const m = JSON.parse(l);
  if (m.id) { const [ok, no] = waiting.get(m.id); waiting.delete(m.id); return m.ok ? ok(m.result) : no(new Error(m.error)); }
  got.events.push({ ...m, at: Date.now() });
  if (!["realtime-event", "model-download", "log", "upload-status"].includes(m.event)) log(m.event, JSON.stringify(m.payload).slice(0, 220));
  for (let i = hopes.length - 1; i >= 0; i--) if (hopes[i](m)) hopes.splice(i, 1);
};
const init = () => {
  engine = spawn(ENGINE, { stdio: ["pipe", "pipe", openSync(`${TMP}/engine.log`, "a")] });
  createInterface({ input: engine.stdout }).on("line", heardFromEngine);
  return ask("init", { apiUrl: "http://127.0.0.1:8444", dataDir: DATA, languages: "en", live: process.env.LIVE !== "0", selfName: "Bruno Lima" });
};

const failed = [];
const check = (name, ok, detail) => { console.log(`${ok ? "✓" : "✗"} ${name}`, ok && !detail ? "" : detail ?? ""); if (!ok) failed.push(name); };
try {
  if (!(await init()).modelsReady) { log("downloading the models (once)"); await ask("downloadModels"); await event("model-download", (p) => p.ready || p.error, 1200); }
  for (const p of await ask("permissions")) log("permission", p.permission, p.status);

  // Another app asks macOS for Chrome, and nobody answers: until then macOS answers no one about Chrome, not even who may.
  const asker = join(TMP, "Asks.app");
  if (scenario.prompt) {
    openChrome();
    await ready;
    sh("osacompile", "-o", asker, "-e", 'tell application id "com.google.Chrome" to get URL of tabs of windows');
    sh("open", asker);
    await new Promise((r) => setTimeout(r, 4000));
    got.events.length = 0;   // the page's first look at the mic isn't the call
    letGo();
  } else if (scenario.mic) { await new Promise((r) => setTimeout(r, 3000)); letGo(); } else openChrome();   // a first look at the mic: nothing on it

  const { window } = await event("meeting-detected");
  if (scenario.prompt) {
    // Without the tab nor the window in front (the prompt is), it may not know that it is a Meet.
    check("notices the call behind an open prompt", window.appId === "com.google.Chrome", window);
    spawn("pkill", ["-f", asker]); spawn("pkill", ["-x", "UserNotificationCenter"]);
  } else check("notices the call, and that it is a Meet", window.platform === "google_meet" && window.url === "https://meet.google.com/abc-defg-hij", window);
  const recording = crypto.randomUUID();
  const claims = Buffer.from(JSON.stringify({ recording, exp: Math.floor(Date.now() / 1000) + 7200 })).toString("base64url");
  await ask("startRecording", { windowId: window.id, uploadToken: `x.${claims}.x` });
  if (scenario.crash) {
    // Dies without a goodbye this many seconds into the recording, and is opened again: what it had is sent all the same.
    await new Promise((r) => setTimeout(r, scenario.crash * 1000));
    engine.kill("SIGKILL");
    log("engine: killed");
    await init();
  } else await event("recording-ended", undefined, 240);
  await event("upload-status", (p) => p.status === "done" || p.status === "failed", 600);

  const t = got.transcript, words = (s) => s.toLowerCase().match(/[a-z']+/g) ?? [];
  const names = new Map((t?.speakers ?? []).map((s) => [s.label, s.name]));
  for (const s of t?.segments ?? []) log(`  ${names.get(s.speaker) ?? s.speaker}: ${s.text}`);
  const heard = new Set(words((t?.segments ?? []).map((s) => s.text).join(" ")));
  if (scenario.crash) scenario.lines.length = scenario.whole;   // said before it died
  const all = scenario.lines.flatMap((l) => words(l.text));
  const share = all.filter((w) => heard.has(w)).length / all.length;
  check("hears what was said", share > 0.85, `${Math.round(share * 100)}% of the words`);
  const spoke = (l) => (t?.segments ?? []).filter((s) => words(l.text).filter((w) => words(s.text).includes(w)).length >= words(l.text).length / 2).map((s) => names.get(s.speaker));
  const right = scenario.lines.filter((l) => spoke(l).includes(l.who)).length;
  check("gives each voice its name", right === scenario.lines.length, `${right} of ${scenario.lines.length} lines`);
  check("sends the audio", got.tracks.some(([k, n]) => k === "mix" && n > 10_000), JSON.stringify(got.tracks));
  check("a live transcript came during the call", got.live.some((l) => l.segments.length));
  const reports = got.live.flatMap((l) => l.reader ?? []).filter((r) => r.event?.event === "report");
  check("never loses sight of who is in the call", !reports.length, JSON.stringify(reports));
} catch (e) { check(e.message, false); }
engine.stdin.end();
spawn("pkill", ["-f", `${TMP}/chrome`]);
console.log(failed.length ? `${failed.length} failed` : "lab ok");
setTimeout(() => process.exit(failed.length ? 1 : 0), 1500);
