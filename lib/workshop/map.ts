import type { Bay, PanelCard } from "@/lib/intake/panel";

// The bay map's rules on the client (plan 04d, D2, D3), pure so the map, the panel and the
// tests agree: what a drop on each target means, and the board as it looks right after a
// move, before the server answers. The database still decides (lib/workshop, 0037-0038).

/** The drop zone for "take the car off its bay": the list of cars waiting outside. */
export const OFF_BAYS = "list";

/**
 * A car dropped on a target:
 * - place: a free bay;
 * - swap: a bay with another car on it (asked first);
 * - release: the list, for a car on a bay (the reason asked first);
 * - same: where the car already is; nothing is written.
 */
export type BayDrop = "place" | "swap" | "release" | "same";

export function bayDrop(bays: Pick<Bay, "id" | "jobId">[], jobId: string, target: string): BayDrop {
  const mine = bays.find((b) => b.jobId === jobId);
  if (target === OFF_BAYS) return mine ? "release" : "same";
  const bay = bays.find((b) => b.id === target);
  if (!bay || bay.jobId === jobId) return "same";
  return bay.jobId ? "swap" : "place";
}

/** The bay a car stands on, or null. */
export function bayOf(bays: Pick<Bay, "id" | "jobId">[], jobId: string): string | null {
  return bays.find((b) => b.jobId === jobId)?.id ?? null;
}

export interface BayChange {
  jobId: string;
  /** The bay the car goes to, or null: off the bays. */
  to: string | null;
}

/** The changes a swap makes: A to B's bay, B to A's (or off the bays when A had none). */
export function swapChanges(bays: Pick<Bay, "id" | "jobId">[], jobA: string, jobB: string) {
  return [
    { jobId: jobA, to: bayOf(bays, jobB) },
    { jobId: jobB, to: bayOf(bays, jobA) },
  ] satisfies BayChange[];
}

/**
 * The bays and cards after these changes (optimistic, K10): every car named leaves its bay
 * first, then each goes to its new one, so a swap never shows two cars on one bay.
 */
export function moveOnMap<C extends Pick<PanelCard, "id" | "bay">>(
  bays: Bay[],
  cards: C[],
  changes: BayChange[],
): { bays: Bay[]; cards: C[] } {
  if (changes.length === 0) return { bays, cards };
  const moving = new Set(changes.map((c) => c.jobId));
  const to = new Map(changes.filter((c) => c.to).map((c) => [c.to!, c.jobId]));
  const nextBays = bays.map((b) => {
    const arriving = to.get(b.id);
    if (arriving) return { ...b, jobId: arriving };
    return b.jobId && moving.has(b.jobId) ? { ...b, jobId: null } : b;
  });
  const code = new Map(nextBays.filter((b) => b.jobId).map((b) => [b.jobId!, b.code]));
  const nextCards = cards.map((c) =>
    moving.has(c.id) ? { ...c, bay: code.get(c.id) ?? null } : c,
  );
  return { bays: nextBays, cards: nextCards };
}
