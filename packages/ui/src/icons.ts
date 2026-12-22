// Line icons on a 24 grid, round ends like the logo's bars. Most are Lucide's (ISC license), the rest drawn to match.
// Strings, so the Mac app's plain HTML uses the same ones. `play`, `pause` and `stop` are drawn filled.
export const ICONS = {
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  "mic-off": '<path d="m2 2 20 20"/><path d="M18.9 13.2A7 7 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.3V5a3 3 0 0 0-5.7-1.3"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M12 19v3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  /** What a language model does. */
  spark: '<path d="M11 3.5 12.9 9a3 3 0 0 0 1.9 1.9l5.7 1.9-5.7 1.9a3 3 0 0 0-1.9 1.9L11 22l-1.9-5.4a3 3 0 0 0-1.9-1.9L1.5 12.8l5.7-1.9A3 3 0 0 0 9.1 9z"/><path d="M19.5 2v5"/><path d="M17 4.5h5"/>',
  settings: '<path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h2"/><path d="M10 12h10"/><circle cx="8" cy="12" r="2"/><path d="M4 18h10"/><path d="M18 18h2"/><circle cx="16" cy="18" r="2"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5"/><path d="M12 16h.01"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4"/><path d="M16 2v4"/><path d="M3 10h18"/>',
  notes: '<path d="M5 6h14"/><path d="M5 12h14"/><path d="M5 18h9"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.4-4 4.4-6 8-6s6.6 2 8 6"/>',
  agent: '<path d="M12 3v3"/><rect x="4" y="6" width="16" height="13" rx="3"/><path d="M9 12v1.5"/><path d="M15 12v1.5"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m14 6 4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
} as const;
export type IconName = keyof typeof ICONS;
export const FILLED: ReadonlySet<string> = new Set(["play", "pause", "stop"]);

export const icon = (name: IconName) =>
  `<svg class="icon${FILLED.has(name) ? " fill" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

/** The mark: someone spoke (the dot), and it is written (the bars). Under 20 px, `small`, drawn on whole pixels. */
export const MARK = '<circle class="mark-dot" cx="8.5" cy="11" r="5.5"/><rect x="17" y="8" width="12" height="6" rx="3"/><rect x="3" y="19.5" width="20" height="6" rx="3"/>';
export const MARK_SMALL = '<circle class="mark-dot" cx="4.5" cy="5.5" r="3"/><rect x="9" y="4" width="6" height="3" rx="1.5"/><rect x="1.5" y="10" width="10.5" height="3" rx="1.5"/>';
export const mark = (o: { small?: boolean; mono?: boolean } = {}) =>
  `<svg class="mark${o.mono ? " mono" : ""}" viewBox="0 0 ${o.small ? "16 16" : "32 32"}" aria-hidden="true">${o.small ? MARK_SMALL : MARK}</svg>`;
