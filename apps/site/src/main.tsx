import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import { loadContent } from "./load";
import { pageAt } from "./locales";

const root = document.getElementById("root")!;
const { locale, kind } = pageAt(location.pathname);
const app = <StrictMode><App locale={locale} kind={kind} content={await loadContent(locale)} /></StrictMode>;
// The dev server's page is empty; the built one is prerendered.
if (root.firstElementChild) hydrateRoot(root, app);
else createRoot(root).render(app);
