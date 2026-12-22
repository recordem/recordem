// The recorder's part, for tests in the browser, on a signed-in page. `await recorded({ title, said: [["Ana Souza", "Hi"],
// ["me", "Hello"]] })` is a call that ended: who said what, a line every 5 s (or at the second given third). Resolves with its ids once the notes are written.
// A name ending in "?" is a voice the call app couldn't name. Also: minutes, at (when it started), app, live (it goes on, until `await hungUp()`, when only the draft is in, or `await finished()`).
const SILENCE = "ZkxhQ4AAACJAAEAAAAALAAANAfQA8AAHUwCrqrfAf8Xf2T5SA4TfwF6a//jkCABHAAAA5kr/+OQIAUAAAACKMv/45AgCSQAAAD66//jkCANOAAAAUsL/+OQIBFsAAADXr//45AgFXAAAALvX//jkCAZVAAAAD1//+OQIB1IAAABjJ//45AgIfwAAAIWA//jkCAl4AAAA6fj/+OQICnEAAABdcP/45AgLdgAAADEI//jkCAxjAAAAtGX/+OQIDWQAAADYHf/45AgObQAAAGyV//jkCA9qAAAAAO3/+OQIEDcAAAAh3v/45AgRMAAAAE2m//jkCBI5AAAA+S7/+OQIEz4AAACVVv/45AgUKwAAABA7//jkCBUsAAAAfEP/+OQIFiUAAADIy//45AgXIgAAAKSz//jkCBgPAAAAQhT/+OQIGQgAAAAubP/45AgaAQAAAJrk//jkCBsGAAAA9pz/+OQIHBMAAABz8f/4dAgdEv8oAAAADx4="; // a minute, FLAC
window.recorded = async ({ title = null, said = [], minutes = 30, at = new Date(Date.now() - minutes * 60_000), app = "google_meet", live = false } = {}) => {
  const call = async (method, path, body, type = "application/json") => {
    const token = JSON.parse(localStorage.getItem("recordem.tokens")).access;
    const res = await fetch(`http://localhost:39411/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": type }, body: type === "application/json" ? JSON.stringify(body) : body });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const id = crypto.randomUUID(), start = new Date(at);
  const code = [3, 4, 3].map((n) => Array.from({ length: n }, () => String.fromCharCode(97 + Math.random() * 26)).join("")).join("-");
  const { meeting_id } = await call("POST", "/recordings", { id, started_at: start.toISOString(), title, app, url: app === "zoom" ? `https://zoom.us/j/${Date.now()}` : `https://meet.google.com/${code}` });

  const voices = [...new Set(said.map(([who]) => who).filter((who) => who !== "me"))];
  const label = (who) => (who === "me" ? "mic" : `system:${voices.indexOf(who) + 1}`);
  const segments = said.map(([who, text, at], i) => ({ start_ms: (at ?? i * 5) * 1000, end_ms: (at ?? i * 5) * 1000 + 4000, channel: who === "me" ? "mic" : "system", speaker: label(who), text }));
  const people = [...voices.map((v) => ({ name: v.replace(/\?$/, ""), speaking: false })), { name: "Me Myself", speaking: false, self: true }];
  const speakers = [{ label: "mic", name: "Me Myself", source: "platform" }, ...voices.filter((v) => !v.endsWith("?")).map((v) => ({ label: label(v), name: v, source: "platform", confidence: 0.9 }))];
  await call("POST", `/recordings/${id}/live`, { from: 0, segments, speakers, participants: { t_ms: 0, visible: true, people } });
  const end = async () => {
    await call("PUT", `/recordings/${id}/transcript`, { ended_at: new Date().toISOString(), language: "en", model: "whisper", segments, speakers });
    await call("PUT", `/recordings/${id}/tracks/mix`, Uint8Array.from(atob(SILENCE), (c) => c.charCodeAt(0)), "audio/flac");
  };
  window.finished = end;
  window.hungUp = () => call("POST", `/recordings/${id}/live`, { from: segments.length, segments: [], ended: true });
  if (live) return { meeting_id, recording_id: id };

  await call("PUT", `/recordings/${id}/transcript`, { ended_at: new Date(start.getTime() + minutes * 60_000).toISOString(), language: "en", model: "whisper", segments, speakers });
  await call("PUT", `/recordings/${id}/tracks/mix`, Uint8Array.from(atob(SILENCE), (c) => c.charCodeAt(0)), "audio/flac");
  for (let i = 0; i < 100; i++) {
    if (await call("GET", `/recordings/${id}/notes`).catch(() => null)) return { meeting_id, recording_id: id };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("no notes after 10 s");
};

// `await life()`: 90 days of meetings for this person, two each working day. Returns what the calendar should say: how
// many meetings each month has, counted here and not by the app.
window.life = async () => {
  const MEETINGS = [
    { title: "Weekly sync", said: [["me", "Let's start with the release."], ["Ana Souza", "The review is done. I'll publish it on Friday."], ["Bruno Lima", "Then I'll tell the customers."]] },
    { title: "Entrevista: pessoa desenvolvedora", minutes: 55, said: [["me", "Obrigado por vir. Conte sobre o seu último projeto."], ["Carla Dias", "Migramos o banco de dados sem parar o serviço."]] },
    { title: "1:1", app: "zoom", minutes: 25, said: [["Theo Marsh?", "Hi, I'm Theo Marsh, we haven't met."], ["me", "Nice to meet you. I'll send you the plan."]] },
    { title: null, minutes: 8, said: [["Eva?", "Can you hear me?"], ["me", "Yes."], ["Someone else?", "Me too."]] },
  ];
  const months = {};
  let n = 0;
  for (let back = 89; back >= 0; back--) {
    const day = new Date(); day.setDate(day.getDate() - back);
    if (day.getDay() % 6 === 0) continue;
    for (const hour of [9, 15]) {
      const at = new Date(day); at.setHours(hour, 0, 0, 0);
      if (at > Date.now() - 3_600_000) continue;
      await window.recorded({ ...MEETINGS[n++ % MEETINGS.length], at });
      const month = at.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      months[month] = (months[month] ?? 0) + 1;
    }
  }
  return { meetings: n, months };
};

// `await dictated({ text: "Pode ser na quinta?", app: "Slack" })`: what the Mac app sends after a dictation, the text and,
// unless `audio: false`, its sound (a minute of silence). Also: at (when), language, duration_ms. Resolves with its id.
window.dictated = async ({ text, app = null, language = "en", at = new Date(), duration_ms = 3000, audio = true }) => {
  const token = JSON.parse(localStorage.getItem("recordem.tokens")).access;
  const send = async (method, path, body, type) => {
    const res = await fetch(`http://localhost:39411/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": type }, body });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  };
  const id = crypto.randomUUID();
  await send("PUT", `/dictations/${id}`, JSON.stringify({ started_at: new Date(at).toISOString(), duration_ms, text, language, model: "whisper", app }), "application/json");
  if (audio) await send("PUT", `/dictations/${id}/audio`, Uint8Array.from(atob(SILENCE), (c) => c.charCodeAt(0)), "audio/flac");
  return { id };
};
