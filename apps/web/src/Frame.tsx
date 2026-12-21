// What every signed-in page has around it.
import { Icon, Logo } from "@recordem/ui";
import type { ReactNode } from "react";
import { useT } from "./i18n";
import { link, list } from "./router";

export function Frame({ back = true, children }: { back?: boolean; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="portal-in">
      <header className="topbar">
        <a className="home-link" aria-label="Recordem" {...link("/")}><Logo /></a>
        <nav>
          <a {...link("/dictations")}>{t("nav_dictations")}</a>
          <a {...link("/agents")}>{t("nav_agents")}</a>
          <a {...link("/settings")}>{t("nav_settings")}</a>
        </nav>
      </header>
      {back && <a className="back" {...link(list())}><Icon name="left" />{t("nav_all")}</a>}
      {children}
    </div>
  );
}
export const Loading = () => <p className="t2" role="status">{useT().t("loading")}</p>;
