import type { ReactNode } from "react";

/** Management's office screens; each page checks access itself (plan 04 C11). */
export default function OfficeLayout({ children }: { children: ReactNode }) {
  return <div className="screen">{children}</div>;
}
