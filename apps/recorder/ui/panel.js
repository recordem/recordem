// The panel under the menu-bar icon: ready (record, dictate, the last calls), or the call being recorded.
const $view = document.getElementById("view");

const item = (r) => {
  const inside = `<b>${esc(r.title ?? t("untitled"))}</b><span>${esc(rowState(r))}</span>`;
  if (r.state === "failed") return `<button class="panel-item" data-do="show" data-name="page" data-arg="home">${inside}</button>`;
  return `<button class="panel-item" ${r.meeting_id ? `data-do="open" data-name="meetingId" data-arg="${esc(r.meeting_id)}"` : "disabled"}>${inside}</button>`;
};

function dictate(d) {
  const sub = d.problem === "access" ? t("dc_need_access") : d.problem === "taken" ? t("dc_shortcut_taken") : d.on ? t("dc_short") : t("dc_sub");
  const right = !d.on ? `<button class="btn btn-sm" data-do="show" data-name="page" data-arg="dictation">${t("dc_turn_on")}</button>`
    : d.problem ? `<button class="btn btn-sm" data-do="show" data-name="page" data-arg="dictation">${t("s_review")}</button>` : kbd(d.shortcut);
  return `<div class="panel-sec panel-row"><div class="lab"><b>${t("dc_dictate")}</b><span class="t2 sm">${esc(sub)}</span></div>${right}</div>`;
}

const recordingPanel = (r) => `
  <div class="panel-sec">
    <div class="hstack"><span class="dot ${r.paused ? "idle" : "live"}"></span><b class="grow">${esc(r.title ?? t("untitled"))}</b><span class="badge ${r.paused ? "" : "badge-rec"}">${t(r.paused ? "m_paused" : "recording")}</span></div>
    <div class="hstack" style="margin:14px 0 6px"><span class="timer" data-since="${esc(r.started_at)}">${clock(r.started_at)}</span></div>
    <div class="hstack" style="margin-bottom:16px;min-height:22px;color:var(--voice-2)">${voiceLine(r)}</div>
    <div class="panel-foot">${controls(r)}</div>
  </div>`;

follow((s) => {
  const foot = `<div class="panel-sec panel-foot"><button class="btn" data-do="show" data-name="page" data-arg="home">${t("m_open")}</button>${s.recording?.live
    ? `<button class="btn" data-do="open_live">${t("m_live")}</button>` : `<button class="btn" data-do="show" data-name="page" data-arg="settings">${t("nav_settings")}</button>`}</div>`;
  const html = s.recording ? recordingPanel(s.recording) + foot : `
    <div class="panel-sec panel-row"><div class="lab"><b>${t("m_ready")}</b><span class="t2 sm">${t("m_ready_sub")}</span></div><button class="btn btn-dot" data-do="record_now">${t("m_record_now")}</button></div>
    ${dictate(s.dictation)}
    ${s.nobodys ? `<div class="panel-sec panel-row"><div class="lab"><span class="sm">${esc(count("m_nobodys", s.nobodys))}</span></div><button class="btn btn-sm" data-do="show" data-name="page" data-arg="home">${t("s_review")}</button></div>` : ""}
    <div class="panel-sec"><div class="t2 sm" style="margin-bottom:4px">${t("m_recent")}</div>${s.recent.slice(0, 3).map(item).join("") || `<p class="t2 sm">${t("m_none")}</p>`}</div>
    ${foot}`;
  paint($view, html);
  document.fonts.ready.then(fit);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) invoke("looked"); });
invoke("looked");
document.addEventListener("keydown", (e) => { if (e.key === "Escape") invoke("close_panel"); });
