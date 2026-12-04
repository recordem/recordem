// What every page of the site has around it.
import { APP, GITHUB } from "./content";

function Wordmark() {
  return <a className="wordmark" href="/" aria-label="Recordem home"><span className="dot" aria-hidden="true" />recordem</a>;
}

export function Header() {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="nav">
        <div className="wrap nav-in">
          <Wordmark />
          <nav aria-label="Main">
            <a className="always" href="/connect">Connect agents</a>
            <a href="/#developers">Developers</a>
            <a href="/#self-host">Self-host</a>
            <a href="/#pricing">Pricing</a>
            <a href={GITHUB}>GitHub</a>
          </nav>
          <a className="btn ghost small" href={APP}>Sign in</a>
        </div>
      </header>
    </>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap foot-in">
        <div>
          <Wordmark />
          <p>Meeting memory, without the bot.</p>
        </div>
        <nav aria-label="Footer">
          <a href="/connect">Connect agents</a>
          <a href={APP}>Sign in</a>
          <a href={GITHUB}>GitHub</a>
          <a href={`${GITHUB}/blob/main/LICENSING.md`}>License</a>
        </nav>
      </div>
    </footer>
  );
}
