// A tiny history router: the portal has a handful of screens, not worth a dependency.
import { useEffect, useState } from "react";

/** The list as it was left (its month and day), for the links back to it. */
export const list = () => sessionStorage.getItem("recordem.list") ?? "/";

export function navigate(to: string, replace = false) {
  if (location.pathname === "/") sessionStorage.setItem("recordem.list", location.pathname + location.search);
  history[replace ? "replaceState" : "pushState"](null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath() {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return path;
}

/** Click handler for <a href> that stays in the app. */
export const link = (to: string) => ({
  href: to,
  onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  },
});
