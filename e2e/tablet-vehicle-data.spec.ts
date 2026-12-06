// Plan 04e, P4 (V1-V4): a new VIN is prefilled by the decoder, each field marked "VIN-dən",
// and saved as the formen confirmed it; a car without any picture shows its icon on the
// board; management uploads the model's picture on "Model şəkilləri" and the card shows it.
// The server runs with the fake decoder and empty provider keys (playwright.config.ts), so
// no provider is ever called: a truck gets no logo, only the icon or the workshop's picture.
import { expect, test, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { vehicleModelImages, vehicles, vinDecodes } from "../db/schema";
import { base32Decode, totp } from "../lib/auth/crypto";
import az from "../messages/az.json" with { type: "json" };
import { IDLE_SECONDS, MANAGER } from "./fixtures";
import { db, idleSeconds, signedInTablet, tablet, vin } from "./tablet-kit";

let page: Page;
let t: ReturnType<typeof tablet>;
let jobId: string;
let carVin: string;

const PLATE = "10-VD-801";
// A real 1×1 PNG: the card's picture must decode in the browser.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test.describe.configure({ mode: "serial", timeout: 150_000 });

test.beforeAll(async ({ browser }) => {
  await idleSeconds(600);
  page = await signedInTablet(browser);
  t = tablet(page);
});

test.afterAll(async () => {
  await page?.context().close();
  await idleSeconds(IDLE_SECONDS);
});

const card = () => page.locator(`[data-card-id="${jobId}"]`);
const picture = () => card().getByTestId("vehicle-image");
const imageUrl = "/vehicle-image?make=Mercedes-Benz&model=Actros&year=2016&w=200";

test("a new VIN is prefilled by the decoder, marked, editable, and saved as confirmed", async () => {
  carVin = vin();
  await page.goto("/qebul");
  await t.link(az.intake.mode.vin).click();
  await page.getByLabel(az.intake.searchVin, { exact: true }).fill(carVin);
  await t.button(az.intake.find).click();
  await expect(page.getByRole("heading", { name: az.intake.newVehicle })).toBeVisible();

  // The fake decoder's truck (lib/vehicles/decode.ts, FAKE_DECODE), each field marked.
  await expect(t.main().getByText(az.intake.decodedTitle)).toBeVisible();
  await expect(page.getByLabel(az.intake.make, { exact: true })).toHaveValue("Mercedes-Benz");
  await expect(page.getByLabel(az.intake.model, { exact: true })).toHaveValue("Actros");
  await expect(page.getByLabel(az.intake.year, { exact: true })).toHaveValue("2016");
  await expect(page.getByLabel(az.intake.engine, { exact: true })).toHaveValue(
    `OM471 · ${az.intake.litres.replace("{value}", "12,8")} · ${az.intake.fuel.DIESEL}`,
  );
  await expect(page.getByTestId("from-vin")).toHaveCount(4);
  await expect(page.getByLabel(az.intake.make, { exact: true })).toHaveAccessibleDescription(
    az.intake.fromVin,
  );
  await expect(t.main()).toContainText(az.intake.body.TRUCK);

  // Editable: the formen types the plate, and keeps the rest as decoded.
  await page.getByLabel(az.intake.plate, { exact: true }).fill(PLATE);
  await t.button(az.ui.continue).click();
  await expect(page.getByRole("heading", { name: az.intake.clientTitle })).toBeVisible();

  const [car] = await db.select().from(vehicles).where(eq(vehicles.vin, carVin));
  expect(car).toMatchObject({
    make: "Mercedes-Benz",
    model: "Actros",
    year: 2016,
    decodeSource: "FAKE",
  });
  const decodes = await db.select().from(vinDecodes).where(eq(vinDecodes.vin, carVin));
  expect(decodes.map((d) => d.provider)).toEqual(["FAKE"]);

  await t.newPerson("Vüsal Hüseynov");
  await t.link(az.ui.continue).click();
  await t.takePhotos("410000");
  await t.complaintsAndSave();
  jobId = t.jobIdFromUrl();
});

test("a truck without any picture shows the icon before its plate; make and model only in its name", async () => {
  await expect(picture()).toHaveAttribute("data-state", "icon");
  await expect(picture().locator("svg")).toBeVisible();
  await expect(card()).toHaveAttribute("aria-label", /Mercedes-Benz Actros 2016/);
  await expect(card()).not.toContainText("Actros");
  // The route says "draw the icon": no own picture, and no provider without keys.
  const res = await page.request.get(imageUrl, { maxRedirects: 0 });
  expect(res.status()).toBe(404);
});

test("the picture route is for signed-in staff only, and the office screen for management", async ({
  browser,
}) => {
  const stranger = await browser.newContext();
  const res = await stranger.request.get(imageUrl, { maxRedirects: 0 });
  expect(res.status()).toBe(401);
  await stranger.close();

  await page.goto("/idare/sekiller");
  await expect(page).not.toHaveURL(/\/idare\/sekiller/);
  await expect(page.getByRole("heading", { name: az.images.title })).toHaveCount(0);
});

test("management uploads the truck model's picture, and the card shows it", async ({ browser }) => {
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
  await expect(desk).toHaveURL(/\/idare\/sekiller$/);

  // The models on record without a picture are offered first, each with its own upload.
  const row = desk
    .getByTestId("model-missing")
    .getByRole("listitem")
    .filter({ hasText: "Mercedes-Benz Actros" });
  await row.getByLabel(az.images.photo).setInputFiles({
    name: "actros.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await row.getByRole("button", { name: az.images.upload }).click();
  await expect(desk.getByRole("status").filter({ hasText: az.images.saved })).toBeVisible();
  const shown = desk.getByTestId("model-image").filter({ hasText: "Mercedes-Benz Actros" });
  await expect(shown).toContainText(az.images.allYears);
  await office.close();

  const [image] = await db
    .select({ attachmentId: vehicleModelImages.attachmentId })
    .from(vehicleModelImages)
    .where(and(eq(vehicleModelImages.model, "Actros"), eq(vehicleModelImages.isActive, true)));
  expect(image).toBeTruthy();

  // On the tablet the card now shows the workshop's picture (the icon answer is never cached).
  await page.goto(`/isler?id=${jobId}`);
  await expect(picture()).toHaveAttribute("data-state", "image");
  const res = await page.request.get(imageUrl, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe(`/fayl/${image!.attachmentId}`);
});
