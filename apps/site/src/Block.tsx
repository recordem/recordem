// One thing the product does: the words on one side, its screen on the other.
import type { ReactNode } from "react";

export function Block({ id, title, children, screen }: { id: string; title: string; children: ReactNode; screen: ReactNode }) {
  return (
    <section className="site-in block" id={id} aria-labelledby={`${id}-h`}>
      <div className="words"><h2 id={`${id}-h`}>{title}</h2>{children}</div>
      {screen}
    </section>
  );
}
