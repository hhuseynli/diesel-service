// Plan 04e, P3: VIN decodes kept once per VIN and provider, never touching a vehicle (V1);
// the workshop's own model pictures, set by management only, never deleted, one active per
// make, model and years (V2; migrations 0040-0041). Providers are fakes behind the interface.
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachments, vehicleModelImages, vehicles, vinDecodes } from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { PermissionError } from "@/lib/permissions";
import { createVehicle } from "@/lib/vehicles";
import { EMPTY_DECODE, fakeDecoder, FAKE_DECODE, type VinDecoder } from "@/lib/vehicles/decode";
import { decodedVehicle, decodeVin, storeDecode } from "@/lib/vehicles/decodes";
import {
  modelImageFor,
  modelImages,
  modelsWithoutImage,
  ModelImageInputError,
  retireModelImage,
  setModelImage,
} from "@/lib/vehicles/model-images";
import { createUser } from "./fixtures";
import { createTestDb, sqlstateOf, type TestDb } from "./helpers";
import { fakeAttachment } from "./jobs-fixtures";

let t: TestDb;
let formen: string;
let manager: string;
let owner: string;
let cashier: string;

beforeAll(async () => {
  t = await createTestDb();
  formen = await createUser(t.migratorPool, { roles: ["FORMEN"] });
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  owner = await createUser(t.migratorPool, { roles: ["OWNER"] });
  cashier = await createUser(t.migratorPool, { roles: ["CASHIER"] });
});
afterAll(() => t.close());

const as = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
  withActor(t.db, { userId, reason: "test" }, fn);

/** The fake truck decoder, counting the calls it answers. */
function counted(decoder: VinDecoder = fakeDecoder()) {
  const calls: string[] = [];
  return {
    calls,
    decoder: {
      ...decoder,
      fetchRaw: (vin: string, signal: AbortSignal) => {
        calls.push(vin);
        return decoder.fetchRaw(vin, signal);
      },
    } satisfies VinDecoder,
  };
}

const store = (userId: string, vin: string) => (provider: string, raw: unknown) =>
  as(userId, (tx) => storeDecode(tx, vin, provider, raw));

const decodesOf = (vin: string) => t.db.select().from(vinDecodes).where(eq(vinDecodes.vin, vin));

describe("VIN decodes (V1)", () => {
  it("are bought once per VIN and provider, then read from vin_decodes", async () => {
    const vin = "WDB9634031L700001";
    const { calls, decoder } = counted();
    const first = await decodeVin(t.db, vin, [decoder], store(formen, vin));
    expect(first).toEqual({ vehicle: FAKE_DECODE, sources: ["FAKE"] });
    const again = await decodeVin(t.db, vin, [decoder], store(formen, vin));
    expect(again).toEqual(first);
    expect(calls).toEqual([vin]);
    expect(await decodedVehicle(t.db, vin, [decoder])).toEqual(first);

    // A second answer for the same VIN and provider is dropped by lib, refused by the table.
    await as(formen, (tx) => storeDecode(tx, vin, "FAKE", { fake: null }));
    expect(await decodesOf(vin)).toHaveLength(1);
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx.insert(vinDecodes).values({ vin, provider: "FAKE", rawResponse: {} }),
        ),
      ),
    ).toBe("23505");
    // Stored answers are evidence: never changed.
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx.update(vinDecodes).set({ rawResponse: {} }).where(eq(vinDecodes.vin, vin)),
        ),
      ),
    ).toBeDefined();
  });

  it("never write to a vehicle, even one already on record", async () => {
    const vin = "WDB9634031L700002";
    const { id } = await as(formen, (tx) =>
      createVehicle(tx, { vin, make: "MAN", model: "TGX", decodeSource: "MANUAL" }),
    );
    const before = await t.db.select().from(vehicles).where(eq(vehicles.id, id));
    await decodeVin(t.db, vin, [fakeDecoder()], store(formen, vin));
    expect(await t.db.select().from(vehicles).where(eq(vehicles.id, id))).toEqual(before);
    expect(await decodesOf(vin)).toHaveLength(1);
  });

  it("a provider that fails or times out is skipped and not stored; the next one answers", async () => {
    const vin = "XLRTE47MS0E700003";
    const broken: VinDecoder = {
      provider: "BROKEN",
      fetchRaw: async () => {
        throw new Error("503");
      },
      map: () => EMPTY_DECODE,
    };
    const slow: VinDecoder = {
      provider: "SLOW",
      fetchRaw: () => new Promise(() => undefined),
      map: () => EMPTY_DECODE,
    };
    const daf: VinDecoder = {
      provider: "OTHER",
      fetchRaw: async () => ({ make: "DAF" }),
      map: (raw) => ({ ...EMPTY_DECODE, make: (raw as { make: string }).make }),
    };
    const failed: string[] = [];
    const result = await decodeVin(t.db, vin, [broken, slow, daf], store(formen, vin), {
      timeoutMs: 50,
      onError: (provider) => failed.push(provider),
    });
    expect(failed).toEqual(["BROKEN", "SLOW"]);
    expect(result).toEqual({ vehicle: { ...EMPTY_DECODE, make: "DAF" }, sources: ["OTHER"] });
    expect((await decodesOf(vin)).map((r) => r.provider)).toEqual(["OTHER"]);
  });

  it("an answer that knew nothing is kept (not bought again) but prefills nothing", async () => {
    const vin = "XLRTE47MS0E700004";
    const { calls, decoder } = counted();
    expect(await decodeVin(t.db, vin, [decoder], store(formen, vin))).toBeNull();
    expect(await decodeVin(t.db, vin, [decoder], store(formen, vin))).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("are stored by those who record vehicles only", async () => {
    await expect(
      as(cashier, (tx) => storeDecode(tx, "WDB9634031L700005", "FAKE", {})),
    ).rejects.toBeInstanceOf(PermissionError);
  });
});

/** An image attachment (the guard wants an image). */
const image = (tx: Tx) => fakeAttachment(tx);

describe("model pictures (V2)", () => {
  it("are set by management (and the owner) only, in lib and in the database", async () => {
    const id = await as(manager, async (tx) =>
      setModelImage(tx, {
        make: "Mercedes-Benz",
        model: "Arocs",
        yearFrom: null,
        yearTo: null,
        attachmentId: await image(tx),
      }),
    );
    expect(id).toBeTruthy();
    await as(owner, async (tx) =>
      setModelImage(tx, {
        make: "Scania",
        model: "R",
        yearFrom: null,
        yearTo: null,
        attachmentId: await image(tx),
      }),
    );
    await expect(
      as(formen, async (tx) =>
        setModelImage(tx, {
          make: "DAF",
          model: "XF",
          yearFrom: null,
          yearTo: null,
          attachmentId: await image(tx),
        }),
      ),
    ).rejects.toBeInstanceOf(PermissionError);
    expect(
      await sqlstateOf(
        as(formen, async (tx) =>
          tx
            .insert(vehicleModelImages)
            .values({ make: "DAF", model: "XF", attachmentId: await image(tx) }),
        ),
      ),
    ).toBe("DM007");
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .update(vehicleModelImages)
            .set({ isActive: false })
            .where(eq(vehicleModelImages.id, id)),
        ),
      ),
    ).toBe("DM007");
  });

  it("match by make, the model's beginning and the years; the closest wins", async () => {
    const pic = (model: string, yearFrom: number | null, yearTo: number | null) =>
      as(manager, async (tx) => {
        const attachmentId = await image(tx);
        await setModelImage(tx, { make: "Volvo", model, yearFrom, yearTo, attachmentId });
        return attachmentId;
      });
    const any = await pic("FH", null, null);
    const old = await pic("FH", 2008, 2012);
    const fh16 = await pic("FH16", null, null);
    expect(await modelImageFor(t.db, "VOLVO", "FH 500", 2010)).toBe(old);
    expect(await modelImageFor(t.db, "Volvo", "FH 500", 2020)).toBe(any);
    expect(await modelImageFor(t.db, "Volvo", "FH 500", null)).toBe(any);
    expect(await modelImageFor(t.db, "Volvo", "FH-16 750", 2010)).toBe(fh16);
    expect(await modelImageFor(t.db, "Volvo", "FM 420", 2010)).toBeNull();
    expect(await modelImageFor(t.db, "Volvo", "", 2010)).toBeNull();
  });

  it("one active per make, model and years: a new upload replaces, the old one stays inactive", async () => {
    const set = () =>
      as(manager, async (tx) =>
        setModelImage(tx, {
          make: "MAN",
          model: "TGX",
          yearFrom: 2010,
          yearTo: 2015,
          attachmentId: await image(tx),
        }),
      );
    const first = await set();
    const second = await set();
    const rows = await t.db
      .select({ id: vehicleModelImages.id, active: vehicleModelImages.isActive })
      .from(vehicleModelImages)
      .where(eq(vehicleModelImages.makeKey, "MAN"));
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: first, active: false },
        { id: second, active: true },
      ]),
    );
    // The database refuses a second active one for the same years, written around lib.
    expect(
      await sqlstateOf(
        as(manager, async (tx) =>
          tx.insert(vehicleModelImages).values({
            make: "M.A.N.",
            model: "tgx",
            yearFrom: 2010,
            yearTo: 2015,
            attachmentId: await image(tx),
          }),
        ),
      ),
    ).toBe("23505");
  });

  it("are never deleted: taken down once, never changed or brought back", async () => {
    const id = await as(manager, async (tx) =>
      setModelImage(tx, {
        make: "Iveco",
        model: "Stralis",
        yearFrom: null,
        yearTo: null,
        attachmentId: await image(tx),
      }),
    );
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx
            .update(vehicleModelImages)
            .set({ model: "Daily" })
            .where(eq(vehicleModelImages.id, id)),
        ),
      ),
    ).toBe("DM005");
    await as(manager, (tx) => retireModelImage(tx, id));
    expect(await modelImageFor(t.db, "Iveco", "Stralis", null)).toBeNull();
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx
            .update(vehicleModelImages)
            .set({ isActive: true })
            .where(eq(vehicleModelImages.id, id)),
        ),
      ),
    ).toBe("DM001");
    expect(
      await sqlstateOf(
        as(manager, (tx) => tx.execute(sql`DELETE FROM vehicle_model_images WHERE id = ${id}`)),
      ),
    ).toBeDefined();
    const [row] = await t.db.select().from(vehicleModelImages).where(eq(vehicleModelImages.id, id));
    expect(row?.isActive).toBe(false);
  });

  it("are images, with a make, a model and sensible years", async () => {
    const pdf = await as(manager, async (tx) => {
      const [row] = await tx
        .insert(attachments)
        .values({
          storageKey: "f".repeat(64),
          sha256: "f".repeat(64),
          mimeType: "application/pdf",
          sizeBytes: 10,
        })
        .returning({ id: attachments.id });
      return row!.id;
    });
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx.insert(vehicleModelImages).values({ make: "Kamaz", model: "5490", attachmentId: pdf }),
        ),
      ),
    ).toBe("DM005");
    for (const bad of [
      { make: " ", model: "X", yearFrom: null, yearTo: null },
      { make: "Kamaz", model: "5490", yearFrom: 2020, yearTo: 2010 },
      { make: "Kamaz", model: "5490", yearFrom: 1800, yearTo: null },
    ]) {
      await expect(
        as(manager, async (tx) => setModelImage(tx, { ...bad, attachmentId: await image(tx) })),
      ).rejects.toBeInstanceOf(ModelImageInputError);
    }
  });

  it("the office lists the pictures and the models on record still without one", async () => {
    await as(formen, (tx) =>
      createVehicle(tx, { vin: "WDB9634031L700010", make: "Mercedes-Benz", model: "Arocs 2645" }),
    );
    await as(formen, (tx) =>
      createVehicle(tx, { vin: "XLRTE47MS0E700011", make: "DAF", model: "XF 480" }),
    );
    const missing = await modelsWithoutImage(t.db);
    expect(missing).toContainEqual({ make: "DAF", model: "XF 480", vehicles: 1 });
    expect(missing.some((m) => m.model.startsWith("Arocs"))).toBe(false);
    const arocs = (await modelImages(t.db)).find((r) => r.model === "Arocs");
    expect(arocs?.vehicles).toBe(1);
  });
});
