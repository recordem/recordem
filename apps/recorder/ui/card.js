// The card in the corner of the screen: a call started, the notes are ready, a newer version, or something that needs
// the person. It never takes the focus from the call; the app puts one up and takes it down (lib.rs, `card`).
const $view = document.getElementById("view");
const PLATFORMS = { google_meet: "Google Meet", zoom: "Zoom", microsoft_teams: "Teams", webex: "Webex" };
const icons = {};       // bundle id → data URL, or null when the app has none we can read
let choosing = false;   // "Another meeting?" was clicked
let shown = "";         // which card this is, to start over with the next one
let trouble = "";       // what went wrong with the button, in place of the last line
let working = false;

/** glyph, a small line, the title, a line under it, the button. */
const card = ({ glyph, over, title, under, button }, more = "") => `
  <div class="callcard">
    <span class="glyph ${glyph[0]}">${glyph[1]}</span>
    <div class="body">${over ? `<span>${over}</span>` : ""}<b title="${esc(title)}">${esc(title)}</b>${trouble ? `<span>${esc(trouble)}</span>` : under ?? ""}</div>
    <div class="acts">${button}<button class="btn btn-ghost btn-icon btn-sm" data-do="dismiss" aria-label="${t("m_not_now")}" title="${t("m_not_now")}">${ICONS.close}</button></div>
  </div>${more}`;
const button = (cls, what, label, arg = "", off = false) => `<button class="btn ${cls}" data-do="${what}" ${arg} ${off || working ? "disabled" : ""}>${label}</button>`;
const line = (s) => `<span>${esc(s)}</span>`;

const CARDS = {
  call(c, s) {
    const id = c.call.app_id, app = PLATFORMS[c.call.app] ?? c.call.app_name ?? t("m_call");
    if (id && !(id in icons)) { icons[id] = null; invoke("app_icon", { bundleId: id }).then((i) => { icons[id] = i; draw(last); }); }
    const best = c.matches?.[0], title = c.matches === null ? t("m_looking") : best ? best.title ?? t("untitled") : c.name ?? t("m_new_meeting");
    const another = c.matches?.length ? `<button class="link" data-do="other" aria-expanded="${choosing}">${t("m_other")}</button>` : "";
    const saved = c.saved !== undefined ? line(t("m_saved", { title: c.saved ?? t("untitled") })) : "";
    return card({
      glyph: ["", icons[id] ? `<img src="${icons[id]}" alt="">` : `<span class="dot"></span>`],
      over: `${esc(t("m_call_in", { app }))}${s.dev ? " · DEV" : ""}`, title, under: saved + another,
      button: button("btn-rec", "go", t("m_record"), best ? `data-arg="${esc(best.meeting_id)}"` : "", c.matches === null),
    }, choosing ? `
      <div class="choices"><p>${t("m_which")}</p><div class="list">${[...c.matches.map((m) => [m.meeting_id, m.title ?? t("untitled"), when(m.starts_at)]), ["", t("m_new_meeting"), c.name ?? ""]]
        .map(([id, title, sub]) => `<button class="row" data-do="go" data-arg="${esc(id)}"><span class="main"><b>${esc(title)}</b>${sub && sub !== title ? `<span>${esc(sub)}</span>` : ""}</span><span class="dot"></span></button>`).join("")}</div>
      <p>${t("o_tell")}</p></div>` : "");
  },
  notes: (c) => card({ glyph: ["ok", ICONS.check], over: t("m_notes_ready"), title: c.title ?? t("untitled"), button: button("btn-primary", "open", t("m_open_button"), `data-name="meetingId" data-arg="${esc(c.meeting_id)}"`) }),
  update: (c) => card({ glyph: ["ok", ICONS.down], title: t("m_update", { v: c.version }), under: line(t("m_update_sub")), button: button("btn-primary", "update", t(working ? "m_updating" : "m_update_button")) }),
  failed: (c) => card({ glyph: ["warn", ICONS.alert], over: c.title ? esc(c.title) : "", title: t("m_failed"), under: line(t("m_failed_sub")), button: button("", "retry", t("try_again"), `data-name="recordingId" data-arg="${esc(c.recording_id)}"`) }),
  silent: (c) => card({ glyph: ["warn", ICONS.alert], over: c.title ? esc(c.title) : "", title: t(`m_silent_${c.side}`), under: line(t("m_silent_sub")), button: button("", "page", t("s_review"), `data-arg="permissions"`) }),
  not_allowed: (c, s) => card({ glyph: ["warn", ICONS.alert], title: t("m_not_allowed", { app: s.app }), under: line(t("m_not_allowed_sub")), button: button("btn-primary", "page", t("s_review"), `data-arg="home"`) }),
  sign_in: () => card({ glyph: ["warn", ICONS.user], title: t("m_sign_in"), under: line(t("m_sign_in_sub")), button: button("btn-primary", "login", t("sign_in")) }),
  shortcut: () => card({ glyph: ["warn", ICONS.mic], title: t("dc_taken_card"), under: line(t("dc_shortcut_taken")), button: button("", "page", t("dc_shortcut_change"), `data-arg="dictation"`) }),
  engine: () => card({ glyph: ["warn", ICONS.alert], title: t("m_engine"), under: line(t("m_engine_sub")), button: button("", "quit_app", t("m_quit")) }),
};

DO.go = async (id) => { working = true; trouble = ""; draw(last); try { await invoke("record", { meetingId: id || null }); } catch (e) { trouble = String(e); } working = false; draw(last); };
DO.other = () => { choosing = !choosing; draw(last); };
DO.update = async () => { working = true; trouble = ""; draw(last); try { await invoke("install_update"); } catch (e) { trouble = String(e); } working = false; draw(last); };
// Opens first: with the card gone, so is this page.
DO.page = async (page) => { await invoke("show", { page }); await invoke("dismiss"); };

function draw(s) {
  const c = s.card;
  if (!c) return;
  const which = JSON.stringify([c.kind, c.call?.window_id, c.meeting_id, c.recording_id, c.version]);
  if (which !== shown) { shown = which; choosing = working = false; trouble = ""; }
  paint($view, CARDS[c.kind](c, s));
  document.fonts.ready.then(fit);
}
follow(draw);
