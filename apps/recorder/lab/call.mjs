// A call on the real Google Meet, with no one in it but us: a browser with a signed-in Google account makes the call and
// talks (its microphone is a WAV file), a throwaway Mac joins it signed in too and records it (real.mjs), and at the end the
// recording is checked. It finds what the rebuilt page (lab.mjs) can't: what Meet, Chrome and macOS do over minutes.
//   npm i --no-package-lock && CDP=http://… SAID="what the WAV says" MINUTES=12 node call.mjs    after mac push
// The browser: Chrome, not headless (Meet refuses that, and guests), with
//   --use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=voice.wav
// The Mac: what scripts/lab.sh installs, agent-device, Chrome signed in to Google. A person signs in to both, once.
import { execFile } from "node:child_process";
import { chromium } from "playwright-core";

const MINUTES = Number(process.env.MINUTES ?? 12), MAC = (process.env.MAC ?? "mac run").split(" ");
const DIR = "~/recordem-lab/real/call", ENGINE = process.env.ENGINE ?? "$HOME/recordem/apps/recorder/target/release/recordem-desktop";
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const mac = (cmd) => new Promise((ok) => execFile(MAC[0], [...MAC.slice(1), "export PATH=/opt/homebrew/bin:$PATH; " + cmd], { maxBuffer: 1 << 28 }, (_, out) => ok(out)));
const events = async () => (await mac("cat " + DIR + "/events.jsonl")).split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
const until = async (what, look, seconds) => { for (let i = 0; i < seconds; i += 3) { const r = await look(); if (r) return r; await sleep(3); } throw new Error("no " + what + " after " + seconds + " s"); };
const failed = [];
const check = (what, ok, detail = "") => { console.log(ok ? "✓" : "✗", what, detail); if (!ok) failed.push(what); };
/** Presses the first button on the Mac's screen with one of these names. */
const press = async (names) => (await mac("r=$(agent-device snapshot -i --platform macos 2>/dev/null | grep -E '\\[button\\] \"(" + names + ")' | head -1 | grep -oE '@e[0-9]+'); [ -n \"$r\" ] && agent-device press $r --platform macos")).includes("Tapped");

const browser = await chromium.connectOverCDP(process.env.CDP), page = await browser.contexts()[0].newPage();
const button = (name) => page.getByRole("button", { name }).first();
try {
  await page.goto("https://meet.google.com/new");
  await button(/^(Participar agora|Join now)/).click({ timeout: 30_000 });
  await button(/^(Sair da chamada|Leave call)/).waitFor({ timeout: 30_000 });
  const room = page.url().split("?")[0];
  console.log("the call:", room);

  mac("cd ~/recordem/apps/recorder/lab && OUT=" + DIR + " RECORDEM_DESKTOP=" + ENGINE + " node real.mjs");
  await until("recorder", async () => (await events()).some((e) => e.event === "ready"), 60);
  await mac("SwitchAudioSource -t input -s 'BlackHole 2ch'; open -a 'Google Chrome' '" + room + "'");
  await until("way in on the Mac", async () => (await press("Entendi|Got it"), (await press("Participar agora|Join now")) || ((await press("Outras formas de participar|Other ways to join")), press("Participar por aqui também|Join here too"))), 60);
  await until("recording", async () => (await events()).some((e) => e.event === "recording-started"), 30);

  // The robot goes quiet now and then, as people do.
  const end = Date.now() + MINUTES * 60_000;
  while (Date.now() < end) {
    await sleep(50); await button(/^(Desativar microfone|Turn off microphone)/).click();
    await sleep(10); await button(/^(Ativar microfone|Turn on microphone)/).click();
  }
  await press("Sair da chamada|Leave call");
  await until("transcript", async () => (await events()).some((e) => e.event === "upload-status" && e.payload.status === "done"), 60 + MINUTES * 60 * 2);
  const all = await events(), t = all.find((e) => e.event === "transcript")?.payload, one = (n) => all.filter((e) => e.event === n);
  check("notices the call, and that it is a Meet", one("meeting-detected")[0]?.payload.window.url === room);
  check("records it as one", one("recording-started").length === 1, one("recording-started").length);
  check("hears whoever is shown speaking", one("deaf").length === 0, JSON.stringify(one("deaf").map((e) => e.payload)));
  if (process.env.SAID) {
    const words = (s) => s.toLowerCase().match(/\p{L}+/gu) ?? [], heard = words((t?.segments ?? []).map((s) => s.text).join(" ")), said = [...new Set(words(process.env.SAID))];
    const share = said.filter((w) => heard.includes(w)).length / said.length;
    check("hears what was said", share > 0.85, Math.round(share * 100) + "% of the words");
  }
  check("says nothing for a silent microphone", !(t?.segments ?? []).some((s) => s.channel === "mic"));
} catch (e) { check(e.message, false); }
await mac("touch " + DIR + "/stop");
await page.close().catch(() => {});
console.log(failed.length ? failed.length + " failed" : "call ok");
process.exit(failed.length ? 1 : 0);
