// What every window shares: texts, small pieces of the page, and the app's state. All state lives in Rust
// (src-tauri/src/lib.rs): a window asks for it when told that something changed, and paints what is different.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

let lang = "en";
const t = (key, vars) => (STRINGS[lang][key] ?? key).replace(/\{(\w+)\}/g, (all, name) => vars?.[name] ?? all);
/** A text that depends on a count. Zero is plural in the three languages, though Intl calls it "one" in Portuguese. */
const count = (key, n) => t(`${key}_${n !== 0 && new Intl.PluralRules(TAGS[lang]).select(n) === "one" ? "one" : "other"}`, { count: n });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const bold = (s) => esc(s).replace(/&lt;(\/?b)&gt;/g, "<$1>");

/** Today, 1:15 PM; yesterday; then the date. */
function when(iso) {
  const d = new Date(iso), now = new Date(), tag = TAGS[lang];
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 864e5);
  const time = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(d);
  if (days === 0) return t("today_at", { time });
  if (days === 1) return t("yesterday_at", { time });
  return `${new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" }).format(d)}, ${time}`;
}
const clock = (since) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(since)) / 1000)), two = (n) => String(n).padStart(2, "0");
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
const bytes = (n) => (n >= 1e9 ? `${new Intl.NumberFormat(TAGS[lang], { maximumFractionDigits: 1 }).format(n / 1e9)} GB` : `${Math.round(n / 1e6)} MB`);
const KEYS = { Meta: "⌘", Alt: "⌥", Control: "⌃", Shift: "⇧", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`", BracketLeft: "[", BracketRight: "]", Enter: "↩", Tab: "⇥" };
/** "Alt+Space" as people read it: ⌥ Space */
const shortcut = (s) => s.split("+").map((k) => KEYS[k] ?? k.replace(/^(Key|Digit)/, "")).join(" ");
const kbd = (s) => `<span class="kbd">${esc(shortcut(s))}</span>`;
const wave = (on, n = 11) => `<span class="wave ${on ? "live" : ""}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="--i:${(i * 2) % 7};--h:${on ? [0.35, 0.7, 1, 0.5, 0.85, 0.4, 0.95, 0.6, 0.3, 0.75, 0.45][i % 11] : 0.18}"></i>`).join("")}</span>`;

/** Who is speaking, or why nobody is heard. */
const voiceLine = (r) => (r.paused ? `<span class="t2 sm">${t("m_paused_sub")}</span>`
  : `${wave(r.speaking.length > 0)}<span class="t2 sm">${esc(r.speaking.length ? t("m_speaking", { name: new Intl.ListFormat(TAGS[lang]).format(r.speaking) }) : r.muted ? t("m_muted_sub") : r.has_call ? t("m_auto") : "")}</span>`);
const controls = (r) => `
  <button class="btn" data-do="toggle_mute">${r.muted ? ICONS.mic : ICONS["mic-off"]}${t(r.muted ? "m_unmute" : "m_mute")}</button>
  <button class="btn" data-do="toggle_pause">${r.paused ? ICONS.play : ICONS.pause}${t(r.paused ? "m_resume" : "m_pause")}</button>
  <button class="btn btn-primary" data-do="stop">${ICONS.stop}${t("m_stop")}</button>`;
const rowState = (r) => (r.state === "soon" ? t("notes_soon") : r.state === "waiting" ? t("m_waits") : r.state === "failed" ? t("m_not_saved") : when(r.at));

/** Replaces an element's content when it is different, keeping the keyboard where it was. */
function paint(el, html) {
  if (el.painted === html) return false;
  const had = el.contains(document.activeElement) ? document.activeElement : null;
  const key = had && (had.id ? `#${CSS.escape(had.id)}` : had.dataset.do ? `[data-do="${had.dataset.do}"]${had.dataset.arg ? `[data-arg="${CSS.escape(had.dataset.arg)}"]` : ""}` : null);
  const typed = had?.matches("input:not([type=checkbox]), textarea") ? had.value : null;
  el.painted = html;
  el.innerHTML = html;
  const again = key && el.querySelector(key);
  if (again) { if (typed !== null) again.value = typed; again.focus(); }
  return true;
}

/** What went wrong, where it can be read; alert() shows nothing in this webview. */
let oopsTimer;
function oops(e) {
  const el = document.getElementById("oops"), text = String(e?.message ?? e ?? "");
  if (!el || !text) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(oopsTimer);
  oopsTimer = setTimeout(() => { el.hidden = true; fit(); }, 7000);
  fit();
}

/** Buttons say what they do in data-do: a function of the page (DO), or a command of the app, with data-arg. */
const DO = {};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-do]");
  if (!b || b.disabled) return;
  e.preventDefault();
  const { do: what, arg, name } = b.dataset;
  try { await (DO[what] ? DO[what](arg, b) : invoke(what, name ? { [name]: arg } : {})); } catch (err) { oops(err); }
});

/** A button that asks before it does: the first click changes its text, the second does it. */
const asked = (b, question, f) => {
  if (b.dataset.asked) return f();
  const was = b.innerHTML;
  b.dataset.asked = "1";
  b.textContent = question;
  b.classList.add("btn-rec");
  setTimeout(() => { if (b.isConnected && b.dataset.asked) { delete b.dataset.asked; b.innerHTML = was; b.classList.remove("btn-rec"); } }, 4000);
};

/** A floating window is as tall as its content. */
const fit = () => { const el = document.querySelector("[data-fit]"); if (el) invoke("fit", { height: Math.ceil(el.getBoundingClientRect().height) }); };

/** Calls `draw` with the app's state, now and whenever it changes. */
let last;
function follow(draw) {
  let asking = false, again = false;
  const ask = async () => {
    if (asking) { again = true; return; }
    asking = true;
    do {
      again = false;
      try {
        last = await invoke("state");
        lang = last.lang;
        document.documentElement.lang = TAGS[lang];
        document.documentElement.dataset.flavor = last.dev ? "dev" : "";
        draw(last);
      } catch (e) { console.error(e); }
    } while (again);
    asking = false;
  };
  listen("changed", ask);
  // The system's language can change, and a window that was hidden may have missed something.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) ask(); });
  setInterval(() => { for (const el of document.querySelectorAll("[data-since]")) el.textContent = clock(el.dataset.since); }, 500);
  ask();
  return ask;
}
