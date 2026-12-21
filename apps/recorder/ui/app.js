// The window: Home, Dictation and Settings, with the speech model and the permissions inside Settings. Before that, the
// first setup: signing in, the permissions (the speech model downloads behind), ready.
const $ = (id) => document.getElementById(id);
let page = "home";
let config = null;        // the settings, as `get_config` gives them
let models = null;        // the list of Settings → Speech model
let slot = "final";       // which of the two that page picks: the pass after the call, or the live draft
let history = [];         // the last dictations
let welcome = false;      // the setup just ended: "You're ready", until they close it
let waiting = false;      // the browser has the sign-in
let choosing = false;     // a new shortcut is about to be pressed
let unfit = false;        // and the last one pressed can't be one
let advanced = false;     // Settings → Advanced is open
const LANGS = ["en", "pt", "es", "fr", "de"];

const toggle = (key, on, label) => `<input type="checkbox" class="switch" data-set="${key}" ${on ? "checked" : ""} aria-label="${esc(label)}">`;
const setting = (label, sub, control, cls = "") => `<div class="setting ${cls}"><div class="lab"><b>${esc(label)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</div>${control}</div>`;
const select = (key, label, options, value) => `<select class="select" data-set="${key}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const switchRow = (key, label, sub, on) => setting(label, sub, toggle(key, on, label));
const langName = (code, long) => { const n = new Intl.DisplayNames([long ? code : TAGS[lang]], { type: "language" }).of(code); return n[0].toLocaleUpperCase(TAGS[lang]) + n.slice(1); };

// --- the first setup ---------------------------------------------------------------------------------------------------

const steps = (n) => `<div class="steps" role="img" aria-label="${t("o_step", { n, of: 3 })}">${[1, 2, 3].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div>`;
const points = (keys) => `<ul class="points">${keys.map((k) => `<li><b>${t(k)}</b><span>${t(`${k}_sub`)}</span></li>`).join("")}</ul>`;
const server = () => `<details><summary>${ICONS.right}${t("s_server")}</summary>${addresses("data-address")}</details>`;
const addresses = (attr) => `<div class="group">${[["web_url", t("s_portal")], ["api_url", "API"], ["auth_url", t("s_signin_url")]]
  .map(([k, l]) => `<div class="setting stack"><label class="lab" for="${k}"><b>${esc(l)}</b></label><input class="input" id="${k}" ${attr}="${k}" type="url" spellcheck="false" value="${esc(config?.[k])}"></div>`).join("")}</div>`;

/** A text as macOS says it: in the system's language, which the app's may not be. */
const mac = (key) => STRINGS[last.system][key];
/** What to do in System Settings about one that is off: which list, what to turn on. */
const how = (id) => (id === "accessibility" ? t("o_names_how", { app: last.app }) : t(id === "automation" ? "p_how_automation" : "p_how", { app: last.app, list: mac(`p_list_${id}`) }));

function permissionRows(items) {
  const action = { granted: () => `<span class="badge badge-ok">${ICONS.check}${t("p_allowed")}</span>`, unknown: () => `<span class="t2 sm">${t("p_browser")}</span>`,
    denied: (id) => `<button class="btn btn-sm" data-do="open_permission" data-name="id" data-arg="${id}">${t("p_open")}</button>`,
    not_asked: (id) => `<button class="btn btn-sm btn-primary" data-do="ask" data-arg="${id}">${t("p_allow")}</button>` };
  return `<div class="group">${items.map((i) => `<div class="setting ${i.status === "denied" ? "stack" : ""}"><div class="lab"><b>${t(`p_${i.id}`)}</b><span>${i.status === "denied" ? bold(how(i.id)) : t(`p_${i.id}_sub`)}</span></div>${action[i.status](i.id)}</div>`).join("")}</div>`;
}

const SETUP = {
  sign_in: (s) => `${MARK}
    ${s.onboarded ? `<h1>${t("m_sign_in")}</h1>` : `<h1>${t("o_title")}</h1>${points(["o_1", "o_2", "o_3"])}`}
    <div class="acts"><button class="btn btn-primary btn-lg" data-do="signin">${t(s.onboarded ? "sign_in" : "o_signin")}</button><p class="hint">${t(waiting ? "o_signin_wait" : "o_signin_sub")}</p></div>
    ${s.kept ? `<div class="notice plain"><div class="body">${t("m_kept")}</div></div>` : ""}${server()}`,
  permissions: (s) => {
    const missing = s.permissions.filter((i) => i.status !== "granted");
    const names = missing.length === 1 && missing[0].id === "accessibility", m = s.models;
    const toAsk = missing.some((i) => i.required && i.status === "not_asked");
    // Set up before: macOS forgot what was allowed, or somebody turned it off. The window goes on by itself once it's back.
    const title = s.onboarded ? (toAsk ? "o_again" : "o_off") : names ? "o_names" : "o_perms";
    return `${s.onboarded ? "" : steps(2)}<h1>${t(title, { app: s.app })}</h1><p class="t2">${t(`${title}_sub`, { app: s.app })}</p>
      ${toAsk ? `<p>${bold(t("o_perms_ask", { allow: mac("p_allow") }))}</p>` : names && missing[0].status === "not_asked" ? `<p>${bold(t("o_names_ask", { open: mac("p_open"), app: s.app }))}</p>` : ""}${permissionRows(s.permissions)}
      ${names ? `<p class="hint">${t("o_names_why")}</p>` : ""}
      ${s.onboarded ? "" : `<div class="acts"><button class="btn btn-primary btn-lg" data-do="go_on" ${missing.length ? "disabled" : ""}>${t("continue")}</button>
      ${names ? `<button class="link" data-do="go_on" data-arg="unnamed">${t("o_names_skip")}</button>` : ""}</div>`}
      ${!s.onboarded && m.total && m.done < m.total && !m.error ? `<p class="hint">${t("o_getting", { n: Math.round((m.done / m.total) * 100) })}</p>` : ""}`;
  },
  models: ({ models: m, onboarded }) => `${onboarded ? "" : steps(2)}<h1>${t("o_download")}</h1><p class="t2">${t("o_download_sub", { size: m.total ? bytes(m.total) : "500 MB" })}</p>
    ${m.error ? `<p class="hint warn">${esc(m.error)}</p><div class="acts"><button class="btn btn-primary btn-lg" data-do="download_models">${t("try_again")}</button></div>`
      : `<div class="bar" role="progressbar" aria-valuenow="${m.done}" aria-valuemax="${m.total}"><i style="width:${m.total ? (m.done / m.total) * 100 : 0}%"></i></div><p class="hint">${bytes(m.done)} / ${bytes(m.total)}</p>`}`,
  welcome: () => `${steps(3)}<h1>${t("o_done")}</h1>${points(["o_done_1", "o_done_2", "o_done_3"])}<div class="notice plain"><div class="body">${t("o_tell")}</div></div>
    <div class="acts"><button class="btn btn-primary btn-lg" data-do="welcomed">${t("done")}</button></div>`,
};
DO.signin = async () => {
  const at = (k) => $(k)?.value ?? config?.[k] ?? "";
  await invoke("login", { apiUrl: at("api_url"), authUrl: at("auth_url"), webUrl: at("web_url") });
  waiting = true;
  draw(last);
};
DO.ask = async (id, b) => { b.disabled = true; try { await invoke("request_permission", { id }); } finally { b.disabled = false; } await reload(); };
DO.go_on = async (unnamed) => { const first = !last.onboarded; await invoke("finish_onboarding", { unnamed: !!unnamed }); welcome = first; draw(last); };
DO.welcomed = () => { welcome = false; draw(last); };

// --- Home --------------------------------------------------------------------------------------------------------------

/** Recordings that don't say whose they are: how many, and the way to say they are yours. */
const nobodys = (s) => (s.nobodys ? `<div class="notice plain">${ICONS.user}<div class="body"><b>${esc(count("m_nobodys", s.nobodys))}</b><span>${t("m_nobodys_sub")}</span></div><button class="btn btn-sm" data-do="claim">${t("m_nobodys_claim")}</button></div>` : "");
DO.claim = (_, b) => asked(b, t("m_nobodys_ask"), () => invoke("claim_recordings"));

function home(s) {
  const r = s.recording;
  const top = r ? `<div class="group now"><div class="hstack"><span class="dot ${r.paused ? "idle" : "live"}"></span><h2 class="grow">${esc(r.title ?? t("untitled"))}</h2><span class="timer" data-since="${esc(r.started_at)}">${clock(r.started_at)}</span></div>
      <div class="hstack" style="color:var(--voice-2);min-height:22px">${voiceLine(r)}</div><div class="panel-foot">${controls(r)}${r.live ? `<button class="btn" data-do="open_live">${t("m_live")}${ICONS.external}</button>` : ""}</div></div>`
    : `<div class="panel-row"><div class="lab"><h2>${t("m_ready")}</h2><p class="t2">${t("m_ready_win")}</p></div><button class="btn btn-dot" data-do="record_now">${t("m_record_now")}</button></div>`;
  const action = (x) => (x.state === "failed" ? `<button class="btn btn-sm" data-do="retry" data-name="recordingId" data-arg="${esc(x.recording_id)}">${t("try_again")}</button>`
    : x.meeting_id && !x.state ? `<button class="btn btn-sm" data-do="open" data-name="meetingId" data-arg="${esc(x.meeting_id)}">${t("m_open_notes")}</button>` : "");
  return `${top}
    ${s.step === "sign_in" ? `<div class="notice">${ICONS.user}<div class="body"><b>${t("m_sign_in")}</b><span>${t(waiting ? "o_signin_wait" : "m_sign_in_sub")}</span></div><button class="btn btn-sm btn-primary" data-do="signin">${t("sign_in")}</button></div>` : ""}
    ${s.blind ? `<div class="notice">${ICONS.user}<div class="body"><b>${t("m_names_off")}</b><span>${s.blind.status === "denied" ? bold(how("accessibility")) : `${t("m_names_again")} ${bold(t("o_names_ask", { open: mac("p_open"), app: s.app }))}`}</span></div>${s.blind.status === "denied"
      ? `<button class="btn btn-sm" data-do="open_permission" data-name="id" data-arg="accessibility">${t("p_open")}</button>` : `<button class="btn btn-sm" data-do="ask" data-arg="accessibility">${t("p_allow")}</button>`}</div>` : ""}
    ${s.waiting ? `<div class="notice plain">${ICONS.alert}<div class="body"><b>${esc(count("m_waiting", s.waiting))}</b><span>${t("m_waiting")}</span></div></div>` : ""}
    ${nobodys(s)}
    <div><h3>${t("m_recent")}</h3>${s.recent.length ? `<div class="group">${s.recent.map((x) => setting(x.title ?? t("untitled"), rowState(x), action(x))).join("")}</div>` : `<div class="empty"><p>${t("m_none")}</p></div>`}</div>
    <div><button class="btn" data-do="open_portal">${t("m_in_browser")}${ICONS.external}</button></div>`;
}

// --- Dictation ---------------------------------------------------------------------------------------------------------

const words = () => config.dictation.words.split("\n").map((w) => w.trim()).filter(Boolean);
function dictation(s) {
  if (!config) return "";
  const d = config.dictation, problem = s.dictation.problem;
  const key = choosing ? `<span class="t2 sm">${t("dc_shortcut_press")}</span><button class="btn btn-sm" data-do="keep_shortcut">${t("cancel")}</button>` : `${kbd(d.shortcut)}<button class="btn btn-sm" data-do="new_shortcut">${t("dc_shortcut_change")}</button>`;
  const warn = unfit ? t("dc_unfit") : problem === "taken" && d.on && !choosing ? t("dc_shortcut_taken") : "";
  return `<div class="panel-row"><div class="lab"><h2>${t("dc")}</h2><p class="t2">${t("dc_sub")}</p></div>${toggle("dictation.on", d.on, t("dc"))}</div>
    ${d.on && problem === "access" ? `<div class="notice">${ICONS.alert}<div class="body"><b>${t("dc_need_access")}</b><span>${bold(t("o_names_how", { app: s.app }))}</span></div><button class="btn btn-sm" data-do="ask" data-arg="accessibility">${t("p_allow")}</button></div>` : ""}
    <div><div class="group">
      <div class="setting"><div class="lab"><b>${t("dc_shortcut")}</b><span>${t("dc_shortcut_sub")}</span>${warn ? `<span class="hint warn" role="alert">${esc(warn)}</span>` : ""}</div><div class="ctl">${key}</div></div>
      ${switchRow("dictation.fillers", t("dc_fillers"), t("dc_fillers_sub"), d.fillers)}
      ${switchRow("dictation.send", t("dc_send"), t("dc_send_sub"), d.send)}
      ${d.send ? switchRow("dictation.send_audio", t("dc_send_audio"), t("dc_send_audio_sub"), d.send_audio) : ""}
    </div><p class="hint" style="margin-top:8px">${t("dc_kept_out")}</p></div>
    <div><h3>${t("dc_words")}</h3><div class="tags">${words().map((w) => `<span class="tag"><span>${esc(w)}</span><button data-do="drop_word" data-arg="${esc(w)}" aria-label="${esc(t("dc_remove", { name: w }))}">${ICONS.close}</button></span>`).join("")}
      <input class="input" id="word" placeholder="${t("dc_add_hint")}" aria-label="${t("dc_add_hint")}" spellcheck="false"><button class="btn btn-sm" data-do="add_word">${t("dc_add")}</button></div></div>
    <div><div class="panel-row" style="margin-bottom:8px"><h3 style="margin:0">${t("dc_recent")}</h3>${history.length ? `<button class="btn btn-sm btn-ghost" data-do="clear_history">${t("dc_clear")}</button>` : ""}</div>
      ${history.length ? `<div class="group">${history.map((h, i) => `<div class="setting"><div class="lab"><span class="said">${esc(h.text)}</span><span>${esc(when(h.at))}</span></div><button class="btn btn-sm" data-do="copy" data-arg="${i}">${t("copy")}</button></div>`).join("")}</div>` : `<div class="empty"><p>${t("dc_none")}</p></div>`}</div>`;
}
const setDictation = (change) => save({ dictation: { ...config.dictation, ...change } });
DO.add_word = async () => { const w = $("word").value.trim().replace(/\s+/g, " "); $("word").value = ""; if (w && !words().includes(w)) await setDictation({ words: [...words(), w].join("\n") }); $("word").focus(); };
DO.drop_word = (w) => setDictation({ words: words().filter((x) => x !== w).join("\n") });
DO.copy = async (i, b) => { await invoke("copy_text", { text: history[i].text }); b.textContent = t("copied"); setTimeout(() => { b.textContent = t("copy"); }, 1500); };
DO.clear_history = (_, b) => asked(b, t("dc_clear_ask"), async () => { await invoke("dictation_clear"); await reload(); });
DO.new_shortcut = () => { choosing = true; unfit = false; invoke("choose_shortcut", { on: true }); draw(last); };
DO.keep_shortcut = () => { choosing = unfit = false; invoke("choose_shortcut", { on: false }); draw(last); };
document.addEventListener("keydown", async (e) => {
  if (e.key === "Enter" && e.target.id === "word") return DO.add_word();
  if (!choosing) return;
  e.preventDefault();
  if (e.key === "Escape") return DO.keep_shortcut();
  if (["Meta", "Alt", "Control", "Shift", "CapsLock", "Fn"].includes(e.key)) return;
  const pressed = [e.metaKey && "Meta", e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.code].filter(Boolean);
  unfit = !(e.metaKey || e.ctrlKey || e.altKey || /^F\d+$/.test(e.code));
  if (unfit) return draw(last);
  choosing = false;
  await setDictation({ shortcut: pressed.join("+") });
  invoke("choose_shortcut", { on: false });
});
addEventListener("blur", () => { if (choosing) DO.keep_shortcut(); });

// --- Settings ----------------------------------------------------------------------------------------------------------

function settings(s) {
  const c = config;
  if (!c) return "";
  const missing = c.permissions.filter((i) => i.status !== "granted").length;
  const name = (id) => models?.models.find((m) => m.id === id)?.name ?? id;
  const best = models?.models.find((m) => m.best)?.id;
  const model = !models ? "" : models.asr_final === best && (!c.live || models.asr_live === best) ? `${t("md_best")} (${name(best)})` : c.live && models.asr_live !== models.asr_final ? `${name(models.asr_final)}, ${name(models.asr_live)}` : name(models.asr_final);
  return `<h2>${t("nav_settings")}</h2>
    <div class="group">
      ${setting(t("s_when_call"), "", select("on_call", t("s_when_call"), [["ask", t("s_ask")], ["auto", t("s_auto")], ["off", t("s_off")]], c.on_call))}
      ${setting(t("s_mic"), "", select("mic_device", t("s_mic"), [["", t("s_mic_default")], ...[...new Set([...c.mics, ...(c.mic_device ? [c.mic_device] : [])])].map((m) => [m, m])], c.mic_device ?? ""))}
      ${setting(t("language"), t("s_language_sub"), select("ui_language", t("language"), [["", t("language_system")], ["en", "English"], ["pt", "Português"], ["es", "Español"]], c.ui_language))}
      ${setting(t("s_call_langs"), t("s_call_langs_sub"), `<div class="tags">${[...new Set([...LANGS, ...c.languages])].map((l) => `<button class="chip" data-do="speak" data-arg="${l}" aria-pressed="${c.languages.includes(l)}">${esc(langName(l))}</button>`).join("")}</div>`, "stack")}
      ${switchRow("launch_at_login", t("s_login"), "", c.launch_at_login)}
    </div>
    <div class="group">${c.signed_in ? setting(c.account || t("signed_in"), c.account ? t("signed_in") : "", `<button class="btn" data-do="signout">${t("sign_out")}</button>`)
      : setting(t("m_sign_in"), t("m_sign_in_sub"), `<button class="btn btn-primary" data-do="signin">${t("sign_in")}</button>`)}</div>
    <details id="advanced" ${advanced ? "open" : ""}><summary>${ICONS.right}${t("s_advanced")}</summary>
      <div class="group">
        ${setting(t("s_model"), model, `<button class="btn" data-do="go_to" data-arg="models">${t("dc_shortcut_change")}</button>`)}
        ${switchRow("live", t("s_live"), t("s_live_sub"), c.live)}
        ${switchRow("voice_hq", t("s_hq"), t("s_hq_sub"), c.voice_hq)}
        ${switchRow("send_audio", t("s_send_audio"), t("s_send_audio_sub"), c.send_audio)}
        ${switchRow("keep_audio", t("s_keep"), t("s_keep_sub"), c.keep_audio)}
        ${switchRow("share_reader_dumps", t("s_dumps"), t("s_dumps_sub"), c.share_reader_dumps)}
        <div class="setting stack"><label class="lab" for="vocabulary"><b>${t("s_vocab")}</b><span>${t("s_vocab_sub")}</span></label><textarea class="input" id="vocabulary" data-set="vocabulary" rows="3" spellcheck="false">${esc(c.vocabulary)}</textarea></div>
        ${setting(t("s_perms"), missing ? t("s_perms_missing", { n: missing }) : t("s_perms_ok"), `<button class="btn" data-do="go_to" data-arg="permissions">${t("s_review")}</button>`)}
      </div>
      <h3 style="margin-top:20px">${t("s_server")}</h3>${addresses("data-set")}<p class="hint">${t("s_server_sub")}</p>
    </details>`;
}
DO.speak = (l) => { const on = config.languages.includes(l); if (!on || config.languages.length > 1) return save({ languages: on ? config.languages.filter((x) => x !== l) : [...config.languages, l] }); };
DO.signout = (_, b) => asked(b, t("s_sign_out_ask"), async () => { waiting = false; await invoke("logout"); await reload(); });
document.addEventListener("toggle", (e) => { if (e.target.id === "advanced") advanced = e.target.open; }, true);

const back = (title) => `<div><button class="back" style="border:0;background:none;padding:0;margin:0 0 8px" data-do="go_to" data-arg="settings">${ICONS.left}${t("nav_settings")}</button><h2>${title}</h2></div>`;
function permissionsPage() {
  if (!config) return "";
  return `${back(t("s_perms"))}<div><h3>${t("p_needed")}</h3>${permissionRows(config.permissions.filter((i) => i.required))}</div><div><h3>${t("p_recommended")}</h3>${permissionRows(config.permissions.filter((i) => !i.required))}<p class="hint" style="margin-top:8px">${t("p_note")}</p></div>`;
}

const meter = (n) => `<span class="meter" role="img" aria-label="${t("md_of", { n })}">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</span>`;
function modelsPage() {
  if (!models) return back(t("s_model"));
  const current = slot === "final" ? models.asr_final : models.asr_live, other = slot === "final" ? models.asr_live : models.asr_final;
  const action = (m) => {
    if (m.progress) return `${m.progress[1] ? Math.round((m.progress[0] / m.progress[1]) * 100) : 0}%<button class="btn btn-ghost btn-icon btn-sm" data-do="cancel_model_download" data-name="model" data-arg="${m.id}" aria-label="${t("md_stop")}" title="${t("md_stop")}">${ICONS.close}</button>`;
    if (!m.installed) return `<button class="btn btn-sm" data-do="get_model" data-arg="${m.id}">${t("md_download")}</button>`;
    if (m.id === current) return `<span class="badge badge-ok">${t("md_in_use")}</span>`;
    // The other tab's model stays even with the live transcript off: dictation and the engine use it.
    if (m.id === other) return t(slot === "final" ? "md_live" : "md_after");
    return `<button class="btn btn-ghost btn-sm btn-icon" data-do="drop_model" data-arg="${m.id}" aria-label="${t("md_delete_hint")}" title="${t("md_delete_hint")}">${ICONS.trash}</button>`;
  };
  return `${back(t("s_model"))}
    <div class="seg" role="tablist">${["final", "live"].map((x) => `<button role="tab" data-do="slot" data-arg="${x}" aria-selected="${slot === x}">${t(x === "final" ? "md_after" : "md_live")}</button>`).join("")}</div>
    <p class="hint">${t(slot === "final" ? "md_after_sub" : config?.live === false ? "md_live_off" : "md_live_sub")}</p>
    <div class="group">${models.models.map((m) => `<div class="model"><input type="radio" name="model" id="model-${m.id}" value="${m.id}" ${m.id === current ? "checked" : ""} ${m.installed ? "" : "disabled"}>
      <label class="name" for="model-${m.id}">${esc(m.name)}${m.best ? `<span class="badge">${t("md_best")}</span>` : ""}</label><span class="act">${action(m)}</span>
      <span class="more">${t(`md_about_${m.id.replace(":", "-")}`)}. ${bytes(m.size)}. <span class="speed">${t("md_speed")} ${meter(m.speed)}</span></span>
      ${m.progress ? `<span class="bar"><i style="width:${m.progress[1] ? (m.progress[0] / m.progress[1]) * 100 : 0}%"></i></span>` : ""}${m.error ? `<span class="hint warn">${esc(m.error)}</span>` : ""}</div>`).join("")}</div>
    <p class="hint">${t("md_foot")}</p>`;
}
DO.slot = (x) => { slot = x; draw(last); };
DO.get_model = async (model) => { await invoke("download_model", { model }); await reload(); };
DO.drop_model = (model, b) => asked(b, t("md_delete"), async () => { await invoke("delete_model", { model }); await reload(); });

// --- putting it together -----------------------------------------------------------------------------------------------

const PAGES = { home, dictation, settings, models: modelsPage, permissions: permissionsPage };
const under = { models: "settings", permissions: "settings" };
DO.go_to = async (to) => { if (choosing) DO.keep_shortcut(); page = to; unfit = false; $("page").scrollTop = 0; draw(last); await reload(); };
DO.install = async (_, b) => { b.disabled = true; b.textContent = t("m_updating"); try { await invoke("install_update"); } finally { b.disabled = false; $("side").painted = ""; draw(last); } };

async function save(patch) {
  Object.assign(config, patch);
  await invoke("set_config", { patch });
  await reload();
}
document.addEventListener("change", async (e) => {
  const el = e.target, key = el.dataset.set;
  try {
    if (el.name === "model") { await invoke("use_model", { slot, model: el.value }); return await reload(); }
    if (!key) return;
    const value = el.type === "checkbox" ? el.checked : el.value;
    if (key.startsWith("dictation.")) await setDictation({ [key.slice(10)]: value }); else await save({ [key]: value });
  } catch (err) { oops(err); }
});

/** What the page needs besides the state, asked again when something changed. */
async function reload() {
  const want = [invoke("get_config").then((c) => { config = c; })];
  if (page === "settings" || page === "models") want.push(invoke("models").then((m) => { models = m; }));
  if (page === "dictation") want.push(invoke("dictation_history").then((h) => { history = h; }));
  if (page === "home") want.push(invoke("looked"));
  await Promise.allSettled(want);
  if (last) draw(last);
}

function draw(s) {
  const setup = s.step !== "ready" && !s.recording ? s.step : welcome ? "welcome" : null;
  if (s.step !== "sign_in") waiting = false;
  $("setup").hidden = !setup;
  $("win").hidden = !!setup;
  if (setup) return paint($("setup"), `<div>${SETUP[setup](s)}</div>`);
  paint($("side"), [["home", "home", t("w_home")], ["dictation", "mic", t("dc")], ["settings", "settings", t("nav_settings")]]
    .map(([id, icon, label]) => `<button class="side-item" data-do="go_to" data-arg="${id}" ${(under[page] ?? page) === id ? 'aria-current="page"' : ""}>${ICONS[icon]}${label}</button>`).join("")
    + `<div class="foot">${s.update ? `<button class="link" data-do="install">${esc(t("w_update_to", { v: s.update }))}</button>` : ""}<span class="ver">${t("w_version", { v: s.version })}${s.dev ? " DEV" : ""}</span></div>`);
  paint($("page"), PAGES[page](s));
}

let soon;
follow((s) => {
  draw(s);
  // Downloads and permissions move while their page is open.
  if (page !== "home") { clearTimeout(soon); soon = setTimeout(reload, 150); }
});
listen("page", ({ payload }) => DO.go_to(payload));
listen("dictated", () => { if (page === "dictation") reload(); });
listen("oops", ({ payload }) => oops(payload));
document.addEventListener("visibilitychange", () => { if (!document.hidden) reload(); });
reload();
