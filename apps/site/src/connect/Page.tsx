import { Footer, Header } from "../Chrome";
import { ConnectGuide } from "./Guide";
import { HOSTED } from "./guides";
import "../styles.css";

export function ConnectPage() {
  return (
    <div className="page">
      <Header />
      <main id="main">
        <header className="connect-head wrap">
          <h1>Connect your agent to your meetings.</h1>
          <p>Then ask it what was said, what was decided, and what you promised to do.</p>
        </header>
        <div className="connect-guide wrap"><ConnectGuide urls={HOSTED} /></div>
      </main>
      <Footer />
    </div>
  );
}
