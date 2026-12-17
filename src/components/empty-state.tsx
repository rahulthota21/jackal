import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <Icon className="size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden />
      <h2 className="mt-4 text-tagline">{title}</h2>
      {children ? (
        <p className="mt-2 max-w-md text-body text-muted-foreground">{children}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
