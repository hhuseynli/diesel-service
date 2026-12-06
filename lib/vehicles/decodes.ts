import { and, eq, inArray } from "drizzle-orm";
import { vinDecodes } from "@/db/schema";
import type { Db, Tx } from "@/lib/db/types";
import { requirePermission } from "@/lib/permissions";
import {
  isComplete,
  isEmpty,
  mergeDecodes,
  withTimeout,
  type DecodedVehicle,
  type VinDecoder,
} from "./decode";
import { isValidVin } from "./vin";

// Decodes kept once per VIN and provider (plan 04e, V1; R19): a provider's answer is bought
// once and read from `vin_decodes` after that. Nothing here writes to `vehicles`: a decode
// only prefills the new-vehicle form, and the formen saves what he confirms.

export interface VinDecode {
  vehicle: DecodedVehicle;
  /** The providers whose answer filled at least one field, in chain order. */
  sources: string[];
}

/** Each provider's stored answer for a VIN. */
export async function storedDecodes(db: Db | Tx, vin: string, providers: string[]) {
  if (providers.length === 0) return new Map<string, unknown>();
  const rows = await db
    .select({ provider: vinDecodes.provider, raw: vinDecodes.rawResponse })
    .from(vinDecodes)
    .where(and(eq(vinDecodes.vin, vin), inArray(vinDecodes.provider, providers)));
  return new Map(rows.map((r) => [r.provider, r.raw as unknown]));
}

/** Keeps a provider's answer; a second answer for the same VIN and provider is dropped. */
export async function storeDecode(tx: Tx, vin: string, provider: string, raw: unknown) {
  await requirePermission(tx, "RECORD_VEHICLE");
  await tx
    .insert(vinDecodes)
    .values({ vin, provider, rawResponse: raw })
    .onConflictDoNothing({ target: [vinDecodes.vin, vinDecodes.provider] });
}

function merged(chain: VinDecoder[], answers: Map<string, unknown>): VinDecode | null {
  const result = mergeDecodes(
    chain.flatMap((d) =>
      answers.has(d.provider)
        ? [{ provider: d.provider, vehicle: d.map(answers.get(d.provider)) }]
        : [],
    ),
  );
  return isEmpty(result.vehicle) ? null : result;
}

/** What the stored answers say about a VIN, without asking any provider. */
export async function decodedVehicle(
  db: Db | Tx,
  vin: string,
  chain: VinDecoder[],
): Promise<VinDecode | null> {
  if (!isValidVin(vin)) return null;
  return merged(
    chain,
    await storedDecodes(
      db,
      vin,
      chain.map((d) => d.provider),
    ),
  );
}

/**
 * Decodes a VIN down the chain: a stored answer is used as it is; a provider not asked yet
 * is called (at most `timeoutMs` each) and its answer kept through `store`, which runs in a
 * short transaction of its own, so no transaction waits on the network. A provider that
 * fails or times out is skipped. Stops once make, model and year are known.
 */
export async function decodeVin(
  db: Db | Tx,
  vin: string,
  chain: VinDecoder[],
  store: (provider: string, raw: unknown) => Promise<void>,
  options: { timeoutMs?: number; onError?: (provider: string, e: unknown) => void } = {},
): Promise<VinDecode | null> {
  if (!isValidVin(vin)) return null;
  const answers = await storedDecodes(
    db,
    vin,
    chain.map((d) => d.provider),
  );
  for (const decoder of chain) {
    if (!answers.has(decoder.provider)) {
      try {
        const raw = await withTimeout(options.timeoutMs ?? 3000, (signal) =>
          decoder.fetchRaw(vin, signal),
        );
        await store(decoder.provider, raw);
        answers.set(decoder.provider, raw);
      } catch (e) {
        options.onError?.(decoder.provider, e);
        continue;
      }
    }
    const sofar = merged(chain, answers);
    if (sofar && isComplete(sofar.vehicle)) break;
  }
  return merged(chain, answers);
}
