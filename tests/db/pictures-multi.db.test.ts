// Plan 04f, P3: a Wikimedia Commons picture is stored with its credit, which it must carry
// (lib and the 0043 check), and an upload carries none; the panel finds the credit the way
// the picture chain finds the picture (M3); the monthly provider counters move forward by
// one, atomically, stop at the cap, and are never reset, jumped or deleted (M4; 0043-0044).
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { providerCalls, vehicleModelImages } from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { jobPanel } from "@/lib/intake/panel";
import { openJob } from "@/lib/jobs";
import { createVehicle } from "@/lib/vehicles";
import type { PictureCredit } from "@/lib/vehicles/credit";
import {
  modelImages,
  ModelImageInputError,
  ownModelImage,
  pictureCreditFor,
  setModelImage,
} from "@/lib/vehicles/model-images";
import { providerCallsThisMonth, reserveProviderCall } from "@/lib/vehicles/provider-calls";
import { createUser } from "./fixtures";
import { createTestDb, sqlstateOf, type TestDb } from "./helpers";
import { fakeAttachment, newClient, newJob } from "./jobs-fixtures";

let t: TestDb;
let manager: string;
let formen: string;

beforeAll(async () => {
  t = await createTestDb();
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  formen = await createUser(t.migratorPool, { roles: ["FORMEN"] });
});
afterAll(() => t.close());

const as = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
  withActor(t.db, { userId, reason: "test" }, fn);

const CREDIT: PictureCredit = {
  author: "Bahnfrend",
  authorUrl: "https://commons.wikimedia.org/wiki/User:Bahnfrend",
  licence: "CC BY-SA 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Nairobi_Isuzu_NQR,_River_Road,_2025_(01).jpg",
};

const picture = (make: string, model: string, credit?: PictureCredit | null) =>
  as(manager, async (tx) =>
    setModelImage(tx, {
      make,
      model,
      yearFrom: null,
      yearTo: null,
      attachmentId: await fakeAttachment(tx),
      credit,
    }),
  );

describe("Commons pictures and their credit", () => {
  it("are stored with all their credit, as WIKIMEDIA; an upload is UPLOAD with none", async () => {
    const commons = await picture("Isuzu", "NQR", CREDIT);
    const upload = await picture("Isuzu", "NPR", null);
    const rows = await t.db
      .select()
      .from(vehicleModelImages)
      .where(sql`${vehicleModelImages.id} IN (${commons}, ${upload})`);
    expect(rows.find((r) => r.id === commons)).toMatchObject({
      source: "WIKIMEDIA",
      creditAuthor: "Bahnfrend",
      creditAuthorUrl: CREDIT.authorUrl,
      creditLicence: "CC BY-SA 4.0",
      creditLicenceUrl: CREDIT.licenceUrl,
      creditSourceUrl: CREDIT.sourceUrl,
    });
    expect(rows.find((r) => r.id === upload)).toMatchObject({
      source: "UPLOAD",
      creditAuthor: null,
      creditAuthorUrl: null,
      creditLicence: null,
      creditLicenceUrl: null,
      creditSourceUrl: null,
    });
    expect((await ownModelImage(t.db, "ISUZU", "NQR 71", null))?.credit).toEqual(CREDIT);
    expect((await ownModelImage(t.db, "Isuzu", "NPR 75", null))?.credit).toBeNull();
    const listed = await modelImages(t.db);
    expect(listed.find((r) => r.id === commons)?.credit).toEqual(CREDIT);
    expect(listed.find((r) => r.id === upload)?.credit).toBeNull();
  });

  it("the audit row keeps the credit", async () => {
    const id = await picture("Mercedes-Benz", "Atego", { ...CREDIT, authorUrl: null });
    const { rows } = await t.migratorPool.query(
      "SELECT after, user_id FROM audit_log WHERE table_name = 'vehicle_model_images' AND record_id = $1",
      [id],
    );
    expect(rows[0].user_id).toBe(manager);
    expect(rows[0].after).toMatchObject({
      source: "WIKIMEDIA",
      credit_author: "Bahnfrend",
      credit_licence: "CC BY-SA 4.0",
    });
  });

  it("a Commons picture needs all four credit fields and a free licence (lib)", async () => {
    for (const credit of [
      { ...CREDIT, author: " " },
      { ...CREDIT, licence: "CC BY-NC 2.0" },
      { ...CREDIT, licenceUrl: "" },
      { ...CREDIT, sourceUrl: "https://example.com/File:X.jpg" },
      { ...CREDIT, authorUrl: "javascript:alert(1)" },
    ]) {
      await expect(picture("Hyundai", "County", credit)).rejects.toBeInstanceOf(
        ModelImageInputError,
      );
    }
  });

  it("and in the database: WIKIMEDIA without its credit, or UPLOAD with one, is refused", async () => {
    const insert = (values: Partial<typeof vehicleModelImages.$inferInsert>) =>
      sqlstateOf(
        as(manager, async (tx) =>
          tx.insert(vehicleModelImages).values({
            make: "Hyundai",
            model: "County",
            attachmentId: await fakeAttachment(tx),
            ...values,
          }),
        ),
      );
    expect(await insert({ source: "WIKIMEDIA" })).toBe("23514");
    expect(
      await insert({
        source: "WIKIMEDIA",
        creditAuthor: "X",
        creditLicence: "CC0",
        creditLicenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      }),
    ).toBe("23514");
    expect(await insert({ source: "UPLOAD", creditAuthor: "X" })).toBe("23514");
    expect(await insert({ source: "FLICKR" })).toBe("23514");
  });

  it("a credit is never changed afterwards; the picture is only taken down", async () => {
    const id = await picture("Mitsubishi", "Canter", CREDIT);
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx
            .update(vehicleModelImages)
            .set({ creditAuthor: "Somebody else" })
            .where(eq(vehicleModelImages.id, id)),
        ),
      ),
    ).toBe("DM005");
  });

  it("the panel shows the credit of the picture the chain shows: none over an intake photo", async () => {
    // The Mighty's picture covers the HD78 (lib/vehicles/models.ts).
    await picture("Hyundai", "Mighty", CREDIT);
    expect(await pictureCreditFor(t.db, "Hyundai", "HD78", 2015)).toEqual(CREDIT);
    expect(await pictureCreditFor(t.db, "Hyundai", "Elantra", 2015)).toBeNull();
    expect(await pictureCreditFor(t.db, "Hyundai", null, null)).toBeNull();

    const client = await newClient(t.db, manager);
    const hd78 = (vin: string) =>
      as(formen, (tx) => createVehicle(tx, { vin, make: "Hyundai", model: "HD78" }));
    // Opened without intake photos: the panel shows the model's picture, and its credit.
    const bare = await as(formen, async (tx) =>
      openJob(tx, {
        vehicleId: (
          await createVehicle(tx, { vin: "KMFGA17PPDC000001", make: "Hyundai", model: "HD78" })
        ).id,
        contragentId: client,
        formenId: formen,
      }),
    );
    // Through intake: the front photo is shown, so no credit.
    const photographed = await newJob(t.db, formen, {
      vehicleId: (await hd78("KMFGA17PPDC000002")).id,
      contragentId: client,
    });
    expect((await jobPanel(t.db, bare.id))?.pictureCredit).toEqual(CREDIT);
    expect((await jobPanel(t.db, photographed.id))?.pictureCredit).toBeNull();
  });
});

describe("monthly provider counters (M4)", () => {
  const count = async (provider: string) => (await providerCallsThisMonth(t.db))[provider] ?? 0;

  it("count each call this month, as the user who asked, and stop at the cap", async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      results.push(await as(formen, (tx) => reserveProviderCall(tx, "CARIMAGES", 3)));
    }
    expect(results).toEqual([true, true, true, false]);
    expect(await count("CARIMAGES")).toBe(3);
    // Without a cap every call is counted; a cap of 0 makes none.
    expect(await as(formen, (tx) => reserveProviderCall(tx, "CARIMAGES", null))).toBe(true);
    expect(await count("CARIMAGES")).toBe(4);
    expect(await as(formen, (tx) => reserveProviderCall(tx, "CARIMAGES", 0))).toBe(false);
    const [row] = await t.db
      .select()
      .from(providerCalls)
      .where(eq(providerCalls.provider, "CARIMAGES"));
    expect(row!.createdBy).toBe(formen);
    const { rows } = await t.migratorPool.query(
      "SELECT month = date_trunc('month', now() AT TIME ZONE 'UTC')::date AS this_month, extract(day FROM month) AS day FROM provider_calls WHERE provider = 'CARIMAGES'",
    );
    expect(rows[0]).toMatchObject({ this_month: true, day: "1" });
  });

  it("are atomic: many requests at once never pass the cap", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        as(formen, (tx) => reserveProviderCall(tx, "VEHICLEIMAGERY", 7)),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(7);
    expect(await count("VEHICLEIMAGERY")).toBe(7);
  });

  it("cannot be started elsewhere, jumped, turned back, moved to another month or deleted", async () => {
    const write = (statement: ReturnType<typeof sql>) =>
      sqlstateOf(as(formen, (tx) => tx.execute(statement)));
    expect(
      await write(sql`INSERT INTO provider_calls (provider, month, count)
                       VALUES ('OTHER', date_trunc('month', now() AT TIME ZONE 'UTC')::date, 50)`),
    ).toBe("DM005");
    expect(
      await write(sql`INSERT INTO provider_calls (provider, month, count)
                       VALUES ('OTHER', date '2020-01-01', 1)`),
    ).toBe("DM005");
    expect(
      await write(sql`UPDATE provider_calls SET count = count + 5 WHERE provider = 'CARIMAGES'`),
    ).toBe("DM005");
    expect(await write(sql`UPDATE provider_calls SET count = 1 WHERE provider = 'CARIMAGES'`)).toBe(
      "DM005",
    );
    expect(
      await write(
        sql`UPDATE provider_calls SET month = date '2020-01-01', count = count + 1 WHERE provider = 'CARIMAGES'`,
      ),
    ).toBe("DM005");
    expect(await write(sql`DELETE FROM provider_calls WHERE provider = 'CARIMAGES'`)).toBe("42501");
    expect(
      await write(sql`INSERT INTO provider_calls (provider, month, count)
                             VALUES ('lower case', date_trunc('month', now() AT TIME ZONE 'UTC')::date, 1)`),
    ).toBe("23514");
    expect(await count("CARIMAGES")).toBe(4);
  });

  it("a past month stays as it was; the migration role may load one", async () => {
    await t.migratorPool.query(
      `BEGIN;
       SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000001', true);
       INSERT INTO provider_calls (provider, month, count) VALUES ('CARIMAGES', date '2026-01-01', 4321);
       COMMIT;`,
    );
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx.execute(
            sql`UPDATE provider_calls SET count = count + 1 WHERE month = date '2026-01-01'`,
          ),
        ),
      ),
    ).toBe("DM005");
    expect(
      await sqlstateOf(
        t.migratorPool.query("DELETE FROM provider_calls WHERE month = date '2026-01-01'"),
      ),
    ).toBe("DM002");
  });
});
