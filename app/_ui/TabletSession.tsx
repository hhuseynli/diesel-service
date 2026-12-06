"use client";

import { Suspense, type ReactNode } from "react";
import { DraftUser } from "./drafts";
import { OfflineGuard } from "./Offline";
import { PlaceKeeper } from "./Resume";

/**
 * What every tablet screen shares on the client (plan 04d, D5): who is signed in, for the
 * forms' drafts; the screen remembered for after the PIN; the offline guard.
 */
export function TabletSession({ user, children }: { user: string; children: ReactNode }) {
  return (
    <DraftUser value={user}>
      <Suspense fallback={null}>
        <PlaceKeeper user={user} />
      </Suspense>
      <OfflineGuard />
      {children}
    </DraftUser>
  );
}
