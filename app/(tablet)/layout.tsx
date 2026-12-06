import type { ReactNode } from "react";
import { TabletSession } from "@/app/_ui/TabletSession";
import { requireSessionUser } from "@/lib/auth/context";

// The formen's tablet screens (plan 04, B12; design canvas "Planşet (formen)"): landscape
// 1280x800, each screen with its own bar. Every page checks the session itself as well
// (Next renders a page in parallel with its layout); actions check permissions again.
// The session on the client keeps drafts and the screen for after a lock (plan 04d, D5).
export default async function TabletLayout({ children }: { children: ReactNode }) {
  const user = await requireSessionUser();
  return (
    <div className="screen">
      <TabletSession user={user.userId}>{children}</TabletSession>
    </div>
  );
}
