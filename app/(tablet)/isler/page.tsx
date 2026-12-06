import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { isUuid } from "@/lib/db/uuid";
import { boardData } from "@/lib/intake/panel";
import { mechanics } from "@/lib/intake/queries";
import { Shell } from "../_pos/Shell";
import { Board, type Saved } from "./Board";
import { worstCase, worstPanel, WORST_MECHANICS, WORST_THRESHOLDS } from "./worst-case";

// The formen panel (plan 04c): the board on the database. In development `?data=worst`
// and `?data=empty` swap in fixtures at this one boundary to stress the layout (K13).

const SAVED: Saved["kind"][] = [
  "finding",
  "findingFixed",
  "ustas",
  "removedPart",
  "qcPassed",
  "qcFailed",
  "handedOver",
];

/** What a recording screen saved (`ok`), and the handover act's number (`akt`). */
function savedOf(q: Record<string, string | undefined>): Saved | null {
  const kind = SAVED.find((k) => k === q.ok);
  if (!kind) return null;
  const akt = q.akt && /^[A-Z]{1,4}-\d{4}-\d{1,8}$/.test(q.akt) ? q.akt : null;
  return { kind, akt };
}

export default async function BoardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireSessionUser();
  const q = await searchParams;
  const dev = process.env.NODE_ENV !== "production";
  const fixture = dev && (q.data === "worst" || q.data === "empty") ? q.data : null;
  const db = getDb();
  const data = fixture
    ? fixture === "worst"
      ? worstCase()
      : { cards: [], bays: [], thresholds: WORST_THRESHOLDS }
    : await boardData(db);
  const staff = fixture ? WORST_MECHANICS : await mechanics(db);
  const newJob = q.yeni && isUuid(q.yeni) ? q.yeni : null;
  const openJob = newJob ?? (q.id && isUuid(q.id) ? q.id : null);
  const sticker = q.st && /^[0-9a-f]{32}$/.test(q.st) ? q.st : null;
  const t = await getTranslations("panel.dev");

  return (
    <Shell active="board">
      <Board
        key={fixture ?? "db"}
        initial={data}
        mechanics={staff}
        newJob={newJob}
        openJob={openJob}
        sticker={sticker}
        odometerFlag={q.od === "1"}
        bayTaken={q.bt && isUuid(q.bt) ? q.bt : null}
        saved={openJob ? savedOf(q) : null}
        fixturePanels={
          fixture ? Object.fromEntries(data.cards.map((c) => [c.id, worstPanel(c)])) : null
        }
      />
      {dev && (
        <nav className="pdev" aria-label={t("label")}>
          {(["real", "worst", "empty"] as const).map((k) => (
            <Link
              key={k}
              href={k === "real" ? "/isler" : `/isler?data=${k}`}
              aria-current={(fixture ?? "real") === k ? "page" : undefined}
            >
              {t(k)}
            </Link>
          ))}
        </nav>
      )}
    </Shell>
  );
}
