import type { ReactNode } from "react";

export function Section({
  title,
  description,
  children,
  id,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="surface-card scroll-mt-20" id={id}>
      <h2 className="text-tagline">{title}</h2>
      {description ? <p className="mt-1 text-caption text-muted-foreground">{description}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}
