import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { ConnectPage } from "./Page";

hydrateRoot(document.getElementById("root")!, <StrictMode><ConnectPage /></StrictMode>);
