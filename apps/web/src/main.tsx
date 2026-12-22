import { Logo } from "@recordem/ui";
import "@recordem/ui/styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Agents } from "./Agents";
import { Dictations } from "./Dictations";
import { completeSignIn, maySignInQuietly, signedIn, signIn } from "./auth";
import { Loading } from "./Frame";
import { Home } from "./Home";
import { useT } from "./i18n";
import { MeetingPage } from "./Meeting";
import { navigate, usePath } from "./router";
import { Settings } from "./Settings";
import { SharedPage } from "./Shared";
import "./styles.css";

function Callback() {
  const { t } = useT();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { completeSignIn().then((to) => navigate(to, true), (e: Error) => setError(e.message)); }, []);
  return (
    <div className="center">
      {error
        ? <><p className="notice error">{error}</p><button className="btn btn-primary btn-lg" onClick={() => signIn("/")}>{t("sign_in_again")}</button></>
        : <p className="t2">{t("signing_in")}</p>}
    </div>
  );
}

function Welcome() {
  const { t } = useT();
  const [quiet] = useState(maySignInQuietly);
  useEffect(() => { if (quiet && maySignInQuietly()) signIn(undefined, true); }, [quiet]);
  if (quiet) return <div className="center"><p className="t2">{t("signing_in")}</p></div>;
  return (
    <div className="center">
      <Logo />
      <h1>{t("welcome")}</h1>
      <button className="btn btn-primary btn-lg" onClick={() => signIn()}>{t("sign_in")}</button>
    </div>
  );
}

function App() {
  const path = usePath();
  const shared = path.match(/^\/s\/([\w-]+)/);
  if (shared) return <SharedPage token={shared[1]!} />;
  if (path.startsWith("/callback")) return <Callback />;
  if (!signedIn()) return <Welcome />;
  if (path.startsWith("/agents")) return <Agents />;
  if (path.startsWith("/dictations")) return <Dictations />;
  if (path.startsWith("/settings")) return <Settings />;
  const m = path.match(/^\/m\/([0-9a-f-]{36})/);
  return m ? <MeetingPage key={m[1]} id={m[1]!} /> : <Home />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
