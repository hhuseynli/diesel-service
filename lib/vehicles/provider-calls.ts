import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/types";
import type { PaidProvider } from "./images";

// Monthly caps for the paid picture providers (plan 04f, M4). Each call is counted in
// provider_calls, one row per provider and calendar month (UTC, as the providers bill),
// and a provider at its cap is skipped until the month turns. The cap comes from the
// environment (CARIMAGES_MONTHLY_CAP, VEHICLEIMAGERY_MONTHLY_CAP); without one, calls are
// still counted.

export const CAP_ENV: Record<PaidProvider, string> = {
  CARIMAGES: "CARIMAGES_MONTHLY_CAP",
  VEHICLEIMAGERY: "VEHICLEIMAGERY_MONTHLY_CAP",
};

/** A cap from the environment: a whole number of calls, or null for none. */
export function monthlyCap(value: string | undefined): number | null {
  const text = value?.trim().replace(/[\s_]/g, "") ?? "";
  if (!/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}

/**
 * Counts one call to `provider` this month, unless it is at `cap`: true when the call may
 * be made. One statement, so two servers or two requests can never both take the last call:
 * the update only happens while the count is below the cap. Runs in the caller's
 * transaction, as the signed-in user whose screen asked for the picture.
 */
export async function reserveProviderCall(
  tx: Tx,
  provider: PaidProvider,
  cap: number | null,
): Promise<boolean> {
  if (cap !== null && cap <= 0) return false;
  const { rows } = await tx.execute<{ count: number }>(sql`
    INSERT INTO provider_calls (provider, month, count)
    VALUES (${provider}, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 1)
    ON CONFLICT (provider, month) DO UPDATE SET count = provider_calls.count + 1
     WHERE ${cap}::int IS NULL OR provider_calls.count < ${cap}::int
    RETURNING count`);
  return rows.length === 1;
}

/** This month's count for each provider that was called. */
export async function providerCallsThisMonth(db: Db | Tx): Promise<Record<string, number>> {
  const { rows } = await db.execute<{ provider: string; count: number }>(sql`
    SELECT provider, count FROM provider_calls
     WHERE month = date_trunc('month', now() AT TIME ZONE 'UTC')::date`);
  return Object.fromEntries(rows.map((r) => [r.provider, r.count]));
}
