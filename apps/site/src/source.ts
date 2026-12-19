// Where a visit came from: a campaign's labels, else the site that linked here. It goes along in the links to the portal,
// so a sign-up can say what brought it. Read from the address when needed: no cookie, nothing stored on the device.
import { useEffect, useState } from "react";
import { APP } from "./links";

const LABELS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
/** Links opened inside apps say "l.instagram.com", "t.co"…: one name per network, the one campaigns use too. */
const NETWORKS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, "instagram"], [/(^|\.)facebook\.com$/, "facebook"], [/^(t\.co|(.+\.)?(x|twitter)\.com)$/, "x"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"], [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"], [/(^|\.)google\.[a-z.]+$/, "google"],
  [/(^|\.)reddit\.com$/, "reddit"], [/(^|\.)github\.com$/, "github"], [/^news\.ycombinator\.com$/, "hackernews"],
];

export function labels(address: string, referrer: string): string {
  const here = new URL(address), out = new URLSearchParams();
  for (const k of LABELS) { const v = here.searchParams.get(k)?.trim(); if (v) out.set(k, v.slice(0, 100)); }
  if (!out.has("utm_source")) {
    let host = "";
    try { host = new URL(referrer).hostname; } catch { /* typed, or a site that doesn't say */ }
    // Our own pages (the portal, the other languages) brought nobody.
    if (host && host !== here.hostname && !host.endsWith(`.${here.hostname}`)) {
      out.set("utm_source", NETWORKS.find(([re]) => re.test(host))?.[1] ?? host.slice(0, 100));
      out.set("utm_medium", "referral");
    }
  }
  return out.toString();
}

/** An address of the portal. The page is the same for everyone until it is in the browser; then it carries the labels. */
export function usePortal(path = "/"): string {
  const [carried, setCarried] = useState("");
  useEffect(() => setCarried(labels(location.href, document.referrer)), []);
  return `${APP}${path}${carried && `?${carried}`}`;
}
