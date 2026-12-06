"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { releasePending } from "./drafts";

// Back to the same screen after the PIN (plan 04d, D5). The tablet remembers who was on
// which screen; after a lock the same person's PIN returns there, and its draft comes back
// (FormDraft). Someone else's PIN goes to the board. The server checks the path again.

const PLACE = "ds.place";
/** A place older than a shift is forgotten. */
const KEEP_MS = 8 * 60 * 60 * 1000;

interface Place {
  user: string;
  path: string;
  savedAt: number;
}

function readPlace(): Place | null {
  try {
    const place = JSON.parse(localStorage.getItem(PLACE) ?? "null") as Place | null;
    return place && Date.now() - place.savedAt < KEEP_MS ? place : null;
  } catch {
    return null;
  }
}

function keep(user: string, path: string) {
  try {
    localStorage.setItem(PLACE, JSON.stringify({ user, path, savedAt: Date.now() }));
  } catch {
    // No storage: the PIN goes to the board, as before.
  }
}

/** Remembers the screen the person signed in is on; once in the tablet layout. */
export function PlaceKeeper({ user }: { user: string }) {
  const pathname = usePathname();
  const query = useSearchParams();
  useEffect(() => {
    const q = new URLSearchParams(query);
    // A refusal shown then is not shown again on return.
    q.delete("e");
    keep(user, q.size > 0 ? `${pathname}?${q}` : pathname);
  }, [user, pathname, query]);
  // The address can change without a render yet (the board keeps the open card with
  // replaceState), and the lock is a form: save the screen as it is at that moment too.
  useEffect(() => {
    const now = () => {
      const q = new URLSearchParams(location.search);
      q.delete("e");
      keep(user, q.size > 0 ? `${location.pathname}?${q}` : location.pathname);
    };
    window.addEventListener("submit", now, true);
    window.addEventListener("pagehide", now);
    return () => {
      window.removeEventListener("submit", now, true);
      window.removeEventListener("pagehide", now);
    };
  }, [user]);
  return null;
}

/**
 * The PIN form's return fields. `next` is the screen whose save the lock cut off (from the
 * server); its draft is unsent input again. Otherwise the screen remembered on this tablet.
 */
export function ResumeFields({ next }: { next?: string }) {
  const [place, setPlace] = useState<{ user: string; path: string } | null>(null);
  useEffect(() => {
    const kept = readPlace();
    if (next) void releasePending(new URL(next, location.origin).pathname);
    // Reading the tablet's storage happens after hydration, by design.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlace(kept && { user: kept.user, path: next ?? kept.path });
  }, [next]);
  return (
    <>
      <input type="hidden" name="next" value={place?.path ?? ""} />
      <input type="hidden" name="nextUser" value={place?.user ?? ""} />
    </>
  );
}
