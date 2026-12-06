"use client";

import { ErrorScreen } from "./_ui/ErrorScreen";

// A page that failed to load or a save that failed, outside the tablet's layout (plan 04d).
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="screen">
      <ErrorScreen error={error} retry={retry} />
    </div>
  );
}
