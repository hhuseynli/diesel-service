"use client";

import { ErrorScreen } from "@/app/_ui/ErrorScreen";

// Inside the tablet's layout, so the offline guard and the remembered screen stay (plan 04d).
export default function TabletError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} />;
}
