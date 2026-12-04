import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { ConnectPage } from "./connect/Page";

/** Each page by its file in dist/. */
export const pages = {
  "index.html": () => renderToString(<StrictMode><App /></StrictMode>),
  "connect.html": () => renderToString(<StrictMode><ConnectPage /></StrictMode>),
};
