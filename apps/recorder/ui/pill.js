// Dictation's pill, at the foot of the screen: the voice's level while it listens, then that it's writing. Every bar
// shows the level of a moment, the newest in the middle.
const $pill = document.getElementById("pill");
const BARS = 9;
let state = "", levels = Array(BARS).fill(0);

listen("pill", ({ payload: p }) => {
  if (p.state === "listening") {
    if (state !== "listening") {
      levels = Array(BARS).fill(0);
      $pill.innerHTML = `<span class="dot live"></span><span class="wave" aria-hidden="true">${"<i></i>".repeat(BARS)}</span><span class="kbd">Esc</span>`;
    }
    levels = [p.level, ...levels.slice(0, BARS - 1)];
    const mid = (BARS - 1) / 2;
    $pill.querySelectorAll(".wave i").forEach((bar, i) => { bar.style.transform = `scaleY(${0.14 + 0.86 * (levels[Math.abs(i - mid)] ?? 0)})`; });
  } else {
    $pill.textContent = p.state === "writing" ? t("dc_writing") : p.text;
  }
  state = p.state;
});
follow(() => {});
