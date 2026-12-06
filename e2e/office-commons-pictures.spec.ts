// Plan 04f, P4 (M2, M3): management searches Wikimedia Commons for a model on "Model
// şəkilləri", sees the free photos with author and licence, and picks one; it is stored
// with its credit, the board's card shows it, and the panel shows it with its credit, linked
// to the file's page. The server runs with COMMONS_SEARCH=fake (playwright.config.ts): a
// fixed answer in Commons' own shape, read by the real mapping, so no call leaves it.
import { expect, test, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { contragents, vehicleModelImages } from "../db/schema";
import { withActor } from "../lib/audit";
import { base32Decode, totp } from "../lib/auth/crypto";
import { openJob } from "../lib/jobs";
import { createVehicle } from "../lib/vehicles";
import az from "../messages/az.json" with { type: "json" };
import { FORMEN, IDLE_SECONDS, MANAGER } from "./fixtures";
import { db, idleSeconds, signedInTablet, userId } from "./tablet-kit";

let page: Page;
let jobId: string;

// The fake's first photo (lib/vehicles/commons.ts, FAKE_COMMONS_ANSWER).
const AUTHOR = "Test Fotoqraf";
const LICENCE = "CC BY-SA 4.0";
const SOURCE = "https://commons.wikimedia.org/wiki/File:Test_truck_in_Baku.jpg";
const CREDIT = az.images.credit.replace("{author}", AUTHOR).replace("{licence}", LICENCE);
const imageUrl = "/vehicle-image?make=Isuzu&model=NQR%2071&w=200";

test.describe.configure({ mode: "serial", timeout: 150_000 });

test.beforeAll(async ({ browser }) => {
  await idleSeconds(600);
  // An Isuzu NQR on the board without intake photos (opened through lib, as a contract
  // job may be): the panel shows the model's picture rather than a photo.
  const formen = await userId(FORMEN.phone);
  const vin = `JAANPR75${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  jobId = await withActor(db, { userId: formen }, async (tx) => {
    const [client] = await tx
      .insert(contragents)
      .values({ kind: "FIZIKI", name: "Commons Müştəri", isCustomer: true })
      .returning({ id: contragents.id });
    const { id: vehicleId } = await createVehicle(tx, { vin, make: "Isuzu", model: "NQR 71" });
    return (await openJob(tx, { vehicleId, contragentId: client!.id, formenId: formen })).id;
  });
  page = await signedInTablet(browser);
});

test.afterAll(async () => {
  await page?.context().close();
  await idleSeconds(IDLE_SECONDS);
});

test("management picks a Commons photo for the model; it is kept with its credit", async ({
  browser,
}) => {
  const office = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desk = await office.newPage();
  await desk.goto("/giris");
  await desk.getByLabel(az.auth.phone).fill(MANAGER.phone);
  await desk.getByLabel(az.auth.password).fill(MANAGER.password);
  await desk
    .getByLabel(az.auth.totp)
    .fill(totp(base32Decode(MANAGER.totpSecret), Math.floor(Date.now() / 1000)));
  await desk.getByRole("button", { name: az.auth.signIn }).click();
  await desk.getByRole("link", { name: az.home.imagesLink }).click();

  // The model without a picture offers its own Commons search.
  const row = desk
    .getByTestId("model-missing")
    .getByRole("listitem")
    .filter({ hasText: "Isuzu NQR 71" });
  await row.getByRole("link", { name: az.images.commonsSearch }).click();
  const commons = desk.getByTestId("commons");
  await expect(
    commons.getByRole("heading", {
      name: az.images.commonsTitle.replace("{model}", "Isuzu NQR 71"),
    }),
  ).toBeVisible();
  await expect(desk.getByLabel(az.images.commonsQuery)).toHaveValue("Isuzu NQR 71");

  // Only the free photos: CC BY-SA, CC0, public domain (the NC photo and the drawing are not).
  const photos = commons.getByTestId("commons-photo");
  await expect(photos).toHaveCount(3);
  await expect(commons).not.toContainText("CC BY-NC");
  const first = photos.filter({ hasText: AUTHOR });
  await expect(first).toContainText(az.images.commonsAuthor.replace("{author}", AUTHOR));
  await expect(first.getByRole("link", { name: LICENCE })).toHaveAttribute(
    "href",
    "https://creativecommons.org/licenses/by-sa/4.0",
  );
  await first.getByRole("button", { name: az.images.commonsPick }).click();

  await expect(desk.getByRole("status").filter({ hasText: az.images.saved })).toBeVisible();
  const shown = desk.getByTestId("model-image").filter({ hasText: "Isuzu NQR 71" });
  await expect(shown.getByTestId("model-credit")).toContainText(AUTHOR);
  await expect(shown.getByRole("link", { name: AUTHOR })).toHaveAttribute(
    "href",
    "https://commons.wikimedia.org/wiki/User:Test_Fotoqraf",
  );
  await expect(shown.getByRole("link", { name: az.images.commons })).toHaveAttribute(
    "href",
    SOURCE,
  );
  await office.close();

  const [image] = await db
    .select()
    .from(vehicleModelImages)
    .where(and(eq(vehicleModelImages.model, "NQR 71"), eq(vehicleModelImages.isActive, true)));
  expect(image).toMatchObject({
    source: "WIKIMEDIA",
    creditAuthor: AUTHOR,
    creditLicence: LICENCE,
    creditLicenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    creditSourceUrl: SOURCE,
  });
});

test("the card shows the picked photo, and the panel shows it with its credit, linked", async () => {
  await page.goto(`/isler?id=${jobId}`);
  const card = page.locator(`[data-card-id="${jobId}"]`);
  await expect(card.getByTestId("vehicle-image")).toHaveAttribute("data-state", "image");
  const [image] = await db
    .select({ attachmentId: vehicleModelImages.attachmentId })
    .from(vehicleModelImages)
    .where(and(eq(vehicleModelImages.model, "NQR 71"), eq(vehicleModelImages.isActive, true)));
  const res = await page.request.get(imageUrl, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe(`/fayl/${image!.attachmentId}`);

  const detail = page.getByTestId("detail");
  await expect(detail.getByTestId("vehicle-image")).toHaveAttribute("data-state", "image");
  const credit = detail.getByTestId("picture-credit");
  await expect(credit).toHaveText(CREDIT);
  await expect(credit).toHaveAttribute("href", SOURCE);
  await expect(credit).toHaveAttribute("target", "_blank");
});
