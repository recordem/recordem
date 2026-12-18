// The recorder's window. All state lives in Rust (src-tauri/src/lib.rs); this polls `status` and renders the phase.
const { invoke } = window.__TAURI__.core;
const $view = document.getElementById("view");
const $foot = document.getElementById("foot");
let showSettings = false;
let showPerms = false;   // Settings → Permissions
let showModels = false;  // Settings → Model
let modelSlot = "final"; // which of the two the Model page picks: the pass after the call, or the live draft
let modelsKey = "";      // what the Model page shows, so the refresh only redraws on a change
let deleting = null;     // the model whose trash was clicked: a second click deletes it (no confirm() in the webview)
let permsKey = "";       // what the permissions page shows, so the refresh only redraws on a change
let last = "";       // the last rendered phase, so typing in a form isn't wiped by the poll
let ready = false;      // the first setup just ended: "You're ready", until they close it
let selected = null; // the meeting id picked in the "detected" list ("" = a new meeting)

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const mb = (b) => `${Math.round(b / 1e6)} MB`;
const clock = (from) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(from).getTime()) / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
};
// alert() and confirm() show nothing in this webview (wry gives WKWebView no JS panels; confirm() returns false), so
// errors go in a line under the view and a risky button asks for a second click instead.
let oops;
const fail = (e) => {
  const $e = document.getElementById("oops");
  $e.textContent = String(e);
  clearTimeout(oops);
  oops = setTimeout(() => { $e.textContent = ""; }, 8000);
};
const run = async (cmd, args) => {
  try { await invoke(cmd, args); } catch (e) { fail(e); }
  tick(true);
};

/** The window's header: the app and its settings button, or, on a sub-page, the way back and the page's name. */
function header(page) {
  const $top = document.getElementById("top");
  const key = page ? `${page.title}|${page.back}` : "main";
  if ($top.dataset.key === key) return;
  $top.dataset.key = key;
  $top.className = page ? "sub" : "";
  $top.innerHTML = page
    ? `<button class="back" id="back">‹ ${esc(page.back)}</button><strong>${esc(page.title)}</strong><span></span>`
    : `<span class="logo" aria-hidden="true"></span><strong>Recordem</strong>${document.documentElement.dataset.flavor === "dev" ? `<span class="tag">DEV</span>` : ""}
       <button id="gear" class="icon" title="Settings" aria-label="Settings">⚙</button>`;
  if (page) document.getElementById("back").onclick = page.onBack;
  else document.getElementById("gear").onclick = () => { showSettings = true; showPerms = false; showModels = false; tick(true); };
}
const toMain = () => { showSettings = false; showPerms = false; showModels = false; permsKey = ""; tick(true); };
const toSettings = () => { deleting = null; showPerms = false; showModels = false; showSettings = true; permsKey = ""; modelsKey = ""; tick(true); };

const toggle = (id, on) => `<label class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""}><i></i></label>`;
const LANGS = [["en", "English"], ["pt", "Portuguese"], ["es", "Spanish"], ["fr", "French"], ["de", "German"]];

/** The server's addresses: shown open before signing in, folded away after. */
function serverGroup(c, open) {
  return `
    <details ${open ? "open" : ""}><summary class="group-title">Server ›</summary>
      <div class="group">
        <div class="item stack"><div class="label"><b>Portal</b></div><input id="web" type="text" value="${esc(c.web_url)}"></div>
        <div class="item stack"><div class="label"><b>API</b></div><input id="api" type="text" value="${esc(c.api_url)}"></div>
        <div class="item stack"><div class="label"><b>Sign-in</b></div><input id="auth" type="text" value="${esc(c.auth_url)}"></div>
      </div>
      ${open ? "" : `<p class="group-note">Changing the server signs you out.</p>`}
    </details>`;
}

/** Where the first setup is: signing in, the model, the permissions, ready. */
const steps = (n) => `<div class="steps" role="img" aria-label="Step ${n} of 4">${[1, 2, 3, 4].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div>`;
const points = (list) => `<ul class="points">${list.map(([b, t]) => `<li><b>${b}</b> ${t}</li>`).join("")}</ul>`;

async function settings(first) {
  const c = await invoke("get_config");
  const val = (id) => document.getElementById(id)?.value ?? "";
  if (!c.signed_in) {
    $view.innerHTML = `
      ${first ? `${steps(1)}
      <h1>Your calls, written down.</h1>
      ${points([
        ["It notices the call.", "Meet, Zoom or Teams: a card asks whether to record."],
        ["It writes on this Mac.", "What was said, and by whom."],
        ["You find it later.", "Search, notes and action items, in your browser and for your agents."],
      ])}` : `<h2>Sign in to Recordem</h2>`}
      <button class="btn" id="login">${first ? "Sign in to start" : "Sign in"}</button>
      <p class="muted small" style="margin-top:8px">Your browser opens the sign-in and comes back here.</p>
      <p id="err" class="error" style="margin-top:10px"></p>
      ${serverGroup(c, !c.api_url)}`;
    document.getElementById("login").onclick = async () => {
      const err = document.getElementById("err");
      err.textContent = "";
      try {
        await invoke("login", { apiUrl: val("api"), authUrl: val("auth"), webUrl: val("web") });
        err.style.color = "var(--muted)";
        err.textContent = "Finish signing in in your browser…";
      } catch (e) { err.style.color = ""; err.textContent = e; }
    };
    return;
  }
  const items = await invoke("permission_list").catch(() => []);
  const ms = await invoke("models").catch(() => null);
  const named = (id) => ms?.models.find((m) => m.id === id)?.name ?? id;
  const missing = items.filter((i) => i.status !== "granted").length;
  const initial = (c.account || "?").trim()[0]?.toUpperCase() ?? "?";
  let langs = [...c.languages];
  $view.innerHTML = `

    <div class="group-title">Account</div>
    <div class="group">
      <div class="item"><span class="avatar">${esc(initial)}</span>
        <div class="label"><b>${esc(c.account || "Signed in")}</b><span>${esc(new URL(c.web_url || c.api_url).host)}</span></div>
        <button class="btn ghost sm" id="logout">Sign out</button></div>
    </div>

    <div class="group-title">Recording</div>
    <div class="group">
      <div class="item"><div class="label"><b>When a call starts</b></div>
        <select id="oncall">${[["ask", "Ask"], ["auto", "Record if it matches"], ["off", "Do nothing"]]
          .map(([v, l]) => `<option value="${v}" ${c.on_call === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="item"><div class="label"><b>Microphone</b></div>
        <select id="mic"><option value="">System default</option>${c.mics
          .map((m) => `<option value="${esc(m)}" ${c.mic_device === m ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></div>
      <div class="item"><div class="label"><b>My voice in high quality</b><span>48 kHz, to listen back to how you speak</span></div>${toggle("hq", c.voice_hq)}</div>
      <div class="item"><div class="label"><b>Keep audio on this Mac</b><span>Besides the server's copy</span></div>${toggle("keep", c.keep_audio)}</div>
      <div class="item"><div class="label"><b>Help fix call readers</b><span>When reading Meet or Zoom breaks, send what its call area looked like (the tiles, not the chat)</span></div>${toggle("dumps", c.share_reader_dumps)}</div>
    </div>

    <div class="group-title">Transcription</div>
    <div class="group">
      ${ms ? `<div class="item link" id="model"><div class="label"><b>Model</b><span>${esc(named(ms.asr_final))}${c.live ? ` · live: ${esc(named(ms.asr_live))}` : ""}</span></div><span class="chev">›</span></div>` : ""}
      <div class="item stack"><div class="label"><b>Languages</b><span>Each turn is transcribed in the one it sounds like</span></div>
        <div class="chips" id="langs">${LANGS.map(([v, l]) => `<button data-lang="${v}" aria-pressed="${langs.includes(v)}">${l}</button>`).join("")}</div></div>
      <div class="item"><div class="label"><b>Live transcript</b><span>While the call goes on, in the portal</span></div>${toggle("live", c.live)}</div>
      <div class="item stack"><div class="label"><b>Vocabulary</b><span>Names and terms Whisper should expect, one per line</span></div>
        <textarea id="vocab" rows="3" placeholder="Kubernetes&#10;OKR">${esc(c.vocabulary)}</textarea></div>
    </div>

    <div class="group-title">General</div>
    <div class="group">
      <div class="item link" id="perms"><div class="label"><b>Permissions</b></div>
        <span class="badge ${missing ? "warn" : "ok"}">${missing ? `${missing} to review` : "All allowed"}</span><span class="chev">›</span></div>
      <div class="item"><div class="label"><b>Open at login</b></div>${toggle("atlogin", c.launch_at_login)}</div>
    </div>

    ${serverGroup(c, false)}
    <p id="err" class="error" style="margin-top:8px"></p>`;

  // Every change is saved as it's made; text fields when they lose focus.
  const save = async () => {
    const on = (id) => document.getElementById(id).checked;
    try {
      await invoke("save_config", { input: {
        api_url: val("api"), auth_url: val("auth"), web_url: val("web"), languages: langs, keep_audio: on("keep"), share_reader_dumps: on("dumps"), voice_hq: on("hq"),
        launch_at_login: on("atlogin"), on_call: val("oncall"), mic_device: val("mic") || null, vocabulary: val("vocab"), live: on("live") } });
      document.getElementById("err").textContent = "";
    } catch (e) { document.getElementById("err").textContent = e; }
  };
  for (const id of ["oncall", "mic", "hq", "keep", "live", "atlogin"]) document.getElementById(id).onchange = save;
  for (const id of ["vocab", "web", "api", "auth"]) document.getElementById(id).onchange = save;
  for (const b of document.querySelectorAll("[data-lang]")) b.onclick = () => {
    const v = b.dataset.lang, on = langs.includes(v);
    if (on && langs.length === 1) return;          // at least one language
    langs = on ? langs.filter((x) => x !== v) : [...langs, v];
    b.setAttribute("aria-pressed", String(!on));
    save();
  };
  // Two clicks: the first turns the button into "Sign out of this Mac?", the second signs out.
  const $out = document.getElementById("logout");
  $out.onclick = async () => {
    if (!$out.dataset.armed) {
      $out.dataset.armed = "1";
      $out.className = "btn sm rec";
      $out.textContent = "Sign out of this Mac?";
      setTimeout(() => { if (!$out.isConnected) return; delete $out.dataset.armed; $out.className = "btn ghost sm"; $out.textContent = "Sign out"; }, 4000);
      return;
    }
    $out.disabled = true;
    try { await invoke("logout"); showSettings = false; tick(true); } catch (e) { $out.disabled = false; fail(e); }
  };
  document.getElementById("perms").onclick = () => { showSettings = false; showPerms = true; permsKey = ""; tick(true); };
  const model = document.getElementById("model");
  if (model) model.onclick = () => { showSettings = false; showModels = true; modelSlot = "final"; modelsKey = ""; tick(true); };
}

const PERMS = {
  microphone: ["Microphone", "Your voice"],
  system_audio: ["System audio", "The other participants"],
  accessibility: ["Accessibility", "Who is in the call and who is speaking"],
  automation: ["Browser", "The meeting's link, from its tab"],
};

const appName = () => (document.documentElement.dataset.flavor === "dev" ? "Recordem Dev" : "Recordem");

/** One row per permission: what it's for, and its state or the one action that moves it forward. */
function permRows(items) {
  return items.map((i) => {
    const [name, why] = PERMS[i.id];
    const action =
      i.status === "granted" ? `<span class="perm-state">✓ Allowed</span>`
      : i.status === "denied" ? `<button class="btn ghost sm perm-btn" data-open="${i.id}">Open Settings</button>`
      : i.status === "unknown" ? `<span class="perm-state wait">Open a browser</span>`
      : `<button class="btn sm perm-btn" data-perm="${i.id}">Allow</button>`;
    const hint = showPerms && i.id === "accessibility" && i.status === "denied" ? " · if it's on there, turn it off and on" : "";
    return `<div class="item"><div class="label"><b>${name}</b><span>${why}${hint}</span></div>${action}</div>`;
  }).join("");
}

/** Recordem can't see who is in the call: says so, with the way to allow it. */
const blind = (s) => (s.blind ? `<div class="group-title">People won't be named</div><div class="group">${permRows([s.blind])}</div>` : "");

/** Settings → Permissions: every permission, refreshed while open (they change in System Settings). */
async function permissionsPage() {
  const items = await invoke("permission_list");
  const key = JSON.stringify(items);
  if (key === permsKey) return;
  permsKey = key;
  $view.innerHTML = `
    <div class="group-title">Needed to record</div>
    <div class="group">${permRows(items.filter((i) => i.required))}</div>
    <div class="group-title">Recommended</div>
    <div class="group">${permRows(items.filter((i) => !i.required))}</div>
    <p class="group-note">Without Accessibility, nobody but you is named in the transcript. Without Browser, recordings are matched to meetings by time.</p>`;
  bindPerms();
}

function bindPerms() {
  for (const b of $view.querySelectorAll("[data-perm]")) b.onclick = async () => {
    b.disabled = true;
    try { await invoke("request_permission", { id: b.dataset.perm }); } catch (e) { fail(e); }
    permsKey = ""; tick(true);
  };
  for (const b of $view.querySelectorAll("[data-open]")) b.onclick = () => invoke("open_permission", { id: b.dataset.open });
}

/** Five little bars, `n` of them full. */
const meter = (n, cls = "") => `<span class="meter ${cls}" role="img" aria-label="${n} of 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</span>`;
const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : mb(b));
const sizeBars = (b) => (b < 300e6 ? 1 : b < 500e6 ? 2 : b < 700e6 ? 3 : b < 1e9 ? 4 : 5);

/** Settings → Model: the models to pick from, for the pass after the call or the live draft, downloaded here when
 *  asked. Refreshed while open (a download moves). */
async function modelsPage() {
  const [v, c] = await Promise.all([invoke("models"), invoke("get_config")]);
  const key = JSON.stringify([v, modelSlot, c.live, deleting]);
  if (key === modelsKey) return;
  modelsKey = key;
  const current = modelSlot === "final" ? v.asr_final : v.asr_live;
  const other = modelSlot === "final" ? v.asr_live : v.asr_final;
  const usedByOther = (id) => id === other && (modelSlot === "live" || c.live);
  const action = (m) => {
    if (m.progress) {
      const [done, total] = m.progress;
      return `<span class="muted small">${total ? Math.round((done / total) * 100) : 0}%</span><button class="icon" data-cancel="${m.id}" title="Stop the download" aria-label="Stop the download">✕</button>`;
    }
    if (!m.installed) return `<button class="btn ghost sm" data-get="${m.id}">Download</button>`;
    if (m.id === current) return `<span class="inuse">In use</span>`;
    if (usedByOther(m.id)) return `<span class="muted small">${modelSlot === "final" ? "Live" : "After the call"}</span>`;
    return deleting === m.id
      ? `<button class="btn sm danger" data-del="${m.id}">Delete</button>`
      : `<button class="icon" data-del="${m.id}" title="Delete from this Mac" aria-label="Delete from this Mac">🗑</button>`;
  };
  $view.innerHTML = `
    <div class="seg" role="tablist">
      <button role="tab" data-slot="final" aria-selected="${modelSlot === "final"}">After the call</button>
      <button role="tab" data-slot="live" aria-selected="${modelSlot === "live"}">Live draft</button>
    </div>
    <p class="muted small" style="margin:0 4px 10px">${modelSlot === "final"
      ? "The transcript that stays. A slower model makes you wait longer after hanging up."
      : c.live ? "What the portal shows while the call goes on. A fast one leaves the Mac to the call." : "The live transcript is off (Settings → Live transcript)."}</p>
    <div class="group">${v.models.map((m) => `
      <label class="model">
        <input type="radio" name="model" value="${m.id}" ${m.id === current ? "checked" : ""} ${m.installed ? "" : "disabled"}>
        <span class="label"><b>${esc(m.name)}</b><span>${esc(m.about)}</span></span>
        <span class="act">${action(m)}</span>
        <span class="meters"><span>Speed</span>${meter(m.speed)}<span></span><span>Size</span>${meter(sizeBars(m.size), "soft")}<span>${size(m.size)}</span></span>
        ${m.progress ? `<span class="bar thin"><i style="width:${m.progress[1] ? (m.progress[0] / m.progress[1]) * 100 : 0}%"></i></span>` : ""}
        ${m.error ? `<span class="error small">${esc(m.error)}</span>` : ""}
      </label>`).join("")}
    </div>
    <p class="group-note">Models run on this Mac and are downloaded once. Speed depends on your Mac.</p>
    <p id="err" class="error" style="margin-top:8px"></p>`;
  const fail = (e) => { document.getElementById("err").textContent = e; };
  const act = async (cmd, args) => { try { await invoke(cmd, args); modelsKey = ""; await modelsPage(); } catch (e) { fail(e); } };
  for (const b of $view.querySelectorAll("[data-slot]")) b.onclick = () => { modelSlot = b.dataset.slot; deleting = null; modelsKey = ""; modelsPage(); };
  for (const r of $view.querySelectorAll("input[name=model]")) r.onchange = () => act("use_model", { slot: modelSlot, model: r.value });
  for (const b of $view.querySelectorAll("[data-get]")) b.onclick = (e) => { e.preventDefault(); act("download_model", { model: b.dataset.get }); };
  for (const b of $view.querySelectorAll("[data-cancel]")) b.onclick = (e) => { e.preventDefault(); act("cancel_model_download", { model: b.dataset.cancel }); };
  for (const b of $view.querySelectorAll("[data-del]")) b.onclick = (e) => {
    e.preventDefault();
    const id = b.dataset.del;
    if (deleting === id) { deleting = null; act("delete_model", { model: id }); }
    else { deleting = id; modelsKey = ""; modelsPage(); }
  };
}

/** The meeting's name inside a browser window's title ("Meet - Weekly sync - Camera and microphone recording - Google
 *  Chrome - Profile" → "Weekly sync"); the recorder cleans it the same way before sending it. */
const callName = (t) => (t ?? "").split(/ - (?:Camera and microphone recording|Microphone recording|Camera recording|Google Chrome|Microsoft Edge|Brave|Arc)\b/)[0]
  .replace(/^Meet [-–] /, "").replace(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/, "").trim();

function render(s) {
  switch (s.phase) {
    case "models": {
      const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
      const busy = s.done > 0 && !s.error;
      return `
        ${s.onboarded ? "" : steps(2)}
        <h2>Transcribe on this Mac</h2>
        <p class="muted">Recordem listens with Whisper, a speech model that runs here. It's ${mb(s.total)}, downloaded once.</p>
        ${busy ? `<div class="bar"><i style="width:${pct}%"></i></div><p class="small muted">${mb(s.done)} of ${mb(s.total)}</p>` : ""}
        ${s.error ? `<p class="error">${esc(s.error)}</p>` : ""}
        ${busy ? "" : `<button class="btn" data-cmd="download_models">Download</button>`}`;
    }
    case "permissions": {
      const missing = s.items.filter((i) => i.status !== "granted");
      const names = missing.length === 1 && missing[0].id === "accessibility";
      return `
        ${s.onboarded ? "" : steps(3)}
        <h2>${names ? "Who said what" : "Allow recording"}</h2>
        <p class="muted">${names ? "To put names on the voices, Recordem has to see who is speaking in the call." : "Recordem needs these to hear a call and tell who said what."}</p>
        <div class="group">${permRows(s.items)}</div>
        ${names ? `<div class="notice" style="margin-top:12px">${missing[0].status === "denied"
          ? `In the list in System Settings, turn on <b>${esc(appName())}</b>. Already on? Turn it off and on again.`
          : `macOS calls this “control this computer”. Recordem only reads the call’s window.`}</div>` : ""}
        <button class="btn" id="perm-done" style="margin-top:14px" ${missing.length ? "disabled" : ""}>Continue</button>
        ${names ? `<button class="btn ghost" id="perm-skip" style="margin-top:8px">Continue without names</button>` : ""}`;
    }
    case "idle":
      if (ready) return `
        ${steps(4)}
        <h1>You're ready.</h1>
        ${points([
          ["Join a call.", "A card at the top right of the screen asks whether to record."],
          ["Look at the menu bar.", "The time shows next to the icon. Click it to pause, mute or stop."],
          ["Hang up.", "Recording stops by itself, and the notes are in your browser a few minutes later."],
        ])}
        <div class="notice">Let the others know when a call is recorded.</div>
        <div class="row"><button class="btn ghost" data-cmd="open_portal">Open in browser</button><button class="btn" id="ready">Done</button></div>`;
      return `
        <h2>Waiting for a call</h2>
        <p class="muted">When Meet, Zoom or Teams takes the microphone, I'll ask whether to record.</p>
        <div class="row"><button class="btn ghost" data-cmd="lookup">Record now</button><button class="btn ghost" data-cmd="open_portal">Open in browser</button></div>${blind(s)}`;
    case "detected": {
      const m = s.matches;
      if (selected === null && m?.length) selected = m[0].meeting_id;
      const list = m === null ? `<p class="muted">Looking this call up…</p>` : [...m.map((x) => `
        <label class="opt card"><input type="radio" name="meeting" value="${esc(x.meeting_id)}" ${selected === x.meeting_id ? "checked" : ""}>
          <span><strong>${esc(x.title || "Untitled meeting")}</strong>
          <br><span class="small muted">${time(x.starts_at)}</span>
          ${x.matched_by === "link" ? `<span class="chip">same link</span>` : ""}</span></label>`),
        `<label class="opt card"><input type="radio" name="meeting" value="" ${selected === "" || !m.length ? "checked" : ""}>
          <span><strong>A new meeting</strong><br><span class="small muted">${esc(callName(s.call.title) || "Named after the call window")}</span></span></label>`].join("");
      return `
        <h2>${s.call.app_name ? `Call in ${esc(s.call.app_name)}` : "New recording"}</h2>
        ${s.error ? `<p class="error">${esc(s.error)}</p>` : `<p class="muted small">Which meeting is this?</p>`}
        ${list}
        <div class="notice">Let the others know the call will be recorded and transcribed.</div>
        <div class="row"><button class="btn ghost" data-cmd="dismiss">Not now</button><button class="btn rec" id="go" ${m === null ? "disabled" : ""}>Record</button></div>`;
    }
    case "recording":
      return `
        <h2>${s.paused ? "Paused" : `<span class="dot"></span>Recording`}</h2>
        <p class="muted">${esc(s.title ?? "Untitled meeting")}${s.app_name ? ` · ${esc(s.app_name)}` : ""}</p>
        <div class="timer" data-since="${esc(s.started_at)}">${clock(s.started_at)}</div>
        ${s.paused ? `<div class="notice">Paused: nothing said in the call is being recorded or transcribed.</div>` : s.muted ? `<div class="notice">Microphone muted: your voice isn't being recorded or transcribed.</div>` : `<p class="small muted">Stops by itself when the call ends.</p>`}
        <div class="row"><button class="btn ghost" data-cmd="toggle_mute">${s.muted ? "Unmute" : "Mute"}</button><button class="btn ghost" data-cmd="toggle_pause">${s.paused ? "Resume" : "Pause"}</button></div>
        <div class="row">${s.live ? `<button class="btn ghost" data-cmd="open_live">Open live</button>` : ""}<button class="btn" data-cmd="stop">Stop</button></div>${blind(s)}`;
    case "processing":
      return `
        <h2>${s.step === "sending" ? "Sending" : "Transcribing"}</h2>
        <p class="muted">${esc(s.title ?? "Untitled meeting")}</p>
        <div class="bar"><i style="width:${Math.round(s.progress / 10)}%"></i></div>
        <p class="small muted">${s.step === "sending" ? "Text and audio to your Recordem server." : "On this Mac."}</p>`;
    case "done":
      return `
        <h2>Transcript sent ✓</h2>
        <p class="muted">${esc(s.title ?? "Untitled meeting")}</p>
        ${s.warning ? `<div class="notice">${esc(s.warning)}</div>` : ""}
        <div class="row">${s.meeting_id ? `<button class="btn ghost" id="openit">Open in browser</button>` : ""}<button class="btn" data-cmd="dismiss">OK</button></div>`;
    case "failed":
      return `<h2>Something went wrong</h2><p class="error">${esc(s.message)}</p><button class="btn" data-cmd="dismiss">OK</button>`;
    default:
      return "";
  }
}

async function tick(force) {
  if (showPerms) { header({ title: "Permissions", back: "Settings", onBack: toSettings }); await permissionsPage(); return; }
  if (showModels) { header({ title: "Model", back: "Settings", onBack: toSettings }); await modelsPage().catch((e) => { $view.textContent = String(e); }); return; }
  if (showSettings) { header({ title: "Settings", back: "Back", onBack: toMain }); if (force) settings(); return; }
  header(null);
  const s = await invoke("status");
  if (s.phase === "setup") { if (last !== "setup" || force) { last = "setup"; settings(!s.onboarded); } return; }
  $foot.textContent = s.pending ? `${s.pending} recording${s.pending > 1 ? "s" : ""} waiting to be sent` : $foot.textContent;
  const key = JSON.stringify(s);
  if (!force && key === last) {
    const t = document.querySelector(".timer");
    if (t) t.textContent = clock(t.dataset.since);
    return;
  }
  if (s.phase !== "detected") selected = null;
  last = key;
  $view.innerHTML = render(s);
  for (const b of $view.querySelectorAll("[data-cmd]")) b.onclick = () => run(b.dataset.cmd, {});
  for (const r of $view.querySelectorAll("input[name=meeting]")) r.onchange = () => { selected = r.value; };
  bindPerms();
  const done = document.getElementById("perm-done");
  const finish = (unnamed) => { ready = !s.onboarded; run("finish_onboarding", { unnamed }); };
  if (done) done.onclick = () => finish(false);
  const skip = document.getElementById("perm-skip");
  if (skip) skip.onclick = () => finish(true);
  const seen = document.getElementById("ready");
  if (seen) seen.onclick = () => { ready = false; tick(true); };
  const go = document.getElementById("go");
  if (go) go.onclick = () => {
    const pick = (s.matches ?? []).find((x) => x.meeting_id === selected);
    run("start", { meetingId: pick?.meeting_id ?? null });
  };
  const open = document.getElementById("openit");
  if (open) open.onclick = () => run("open", { meetingId: s.meeting_id });
}

// Version in the footer, and the newer one when there is: a click installs it and restarts.
async function version() {
  try {
    const v = await invoke("version");
    const el = document.getElementById("ver") ?? Object.assign(document.createElement("p"), { id: "ver", className: "small muted" });
    el.textContent = `Version ${v.current}`;
    if (v.newer) {
      const a = Object.assign(document.createElement("a"), { href: "#", textContent: `Update to ${v.latest} and restart` });
      a.onclick = async (e) => {
        e.preventDefault();
        a.textContent = `Installing ${v.latest}…`;
        try { await invoke("install_update"); } catch (err) { a.textContent = String(err); }
      };
      el.append(" · ", a);
    }
    document.body.appendChild(el);
  } catch { /* no footer */ }
}

// A dev build shows it (violet, a DEV tag) so it never passes for the release.
invoke("flavor").then((f) => {
  document.documentElement.dataset.flavor = f.dev ? "dev" : "";
  document.getElementById("top").dataset.key = "";
  tick(true);
});
window.__TAURI__.event.listen("settings", () => { showSettings = true; showPerms = false; showModels = false; tick(true); });
tick(true);
setInterval(() => tick(false), 700);
version();
setInterval(version, 10 * 60 * 1000);
