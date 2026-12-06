// Plan 04d, W1 (D5, D6, D10): nothing typed is lost. A refused save comes back with every
// value; "Geri" in intake keeps the photos; a VIN typo keeps the VIN and names the slip;
// the idle lock returns to the same screen with its draft; offline, links and "Saxla"
// wait and say why; a stale usta pick is refused instead of overwriting another tablet.
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { jobOrders } from "../db/schema";
import { withActor } from "../lib/audit";
import { assignMechanic } from "../lib/intake";
import az from "../messages/az.json" with { type: "json" };
import { FORMEN, IDLE_SECONDS, MECHANIC, MECHANIC_2 } from "./fixtures";
import { db, idleSeconds, photo, pinIn, signedInTablet, tablet, userId } from "./tablet-kit";

let page: Page;
let t: ReturnType<typeof tablet>;
let jobId: string;

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async ({ browser }) => {
  await idleSeconds(600);
  page = await signedInTablet(browser);
  t = tablet(page);
});

test.afterAll(async () => {
  await page?.context().close();
  await idleSeconds(IDLE_SECONDS);
});

const detail = () => page.getByTestId("detail");
const restored = () => page.getByTestId("draft-restored");

test("a VIN typo keeps the VIN and its tab, names the slip and offers the fix", async () => {
  await page.goto("/qebul");
  await t.link(az.intake.mode.vin).click();
  // An O for a 0 in the 8th place, the classic slip.
  await page.getByLabel(az.intake.searchVin, { exact: true }).fill("WDB9634O31L123456");
  await t.button(az.intake.find).click();
  await expect(page).toHaveURL(/m=vin/);
  await expect(page.getByLabel(az.intake.searchVin, { exact: true })).toHaveValue(
    "WDB9634O31L123456",
  );
  await expect(t.main().getByRole("alert")).toContainText("O (8. simvol)");
  await t.button(az.intake.vinTryFixed).click();
  await expect(page.getByRole("heading", { name: az.intake.newVehicle })).toBeVisible();
  await expect(t.main().getByText("WDB9634031L123456")).toBeVisible();
});

test("intake: 'Geri' keeps the photos and km; a refused 'Saxla' keeps the complaint, driver and usta", async () => {
  await t.newVehicle("DAF", "10-NL-404");
  await t.newPerson("Nicat Lətifov");
  await t.link(az.ui.continue).click();
  await t.takePhotos("150000");

  // Step 4: no usta is preselected (B1).
  await expect(page.locator('input[name="mechanicId"]:checked')).toHaveCount(0);
  await t.link(az.ui.back).click();
  await expect(page.getByRole("heading", { name: az.intake.photosTitle })).toBeVisible();
  await expect(page.getByText(az.intake.photosCount.replace("{n}", "6"))).toBeVisible();
  await expect(page.getByLabel(az.intake.kmLabel)).toHaveValue("150000");
  // Nothing to retake: "Davam et" goes straight on with the photos already uploaded.
  await t.button(az.ui.continue).click();

  await page.getByLabel(az.intake.complaint).fill("Mühərrik gec işə düşür");
  await page.getByLabel(az.intake.signerName, { exact: true }).fill("Nicat Lətifov");
  await page.getByLabel(az.intake.signerPhone, { exact: true }).fill("+994551112233");
  // "Saxla" with no usta chosen: the browser's check speaks Azerbaijani (D10).
  await t.button(az.intake.saveOpen).click();
  const usta = page.locator('input[name="mechanicId"]').first();
  await expect(usta).toHaveJSProperty("validationMessage", az.validation.choose);

  await t.main().getByText(MECHANIC_2.name, { exact: true }).click();
  // No signature: refused, and every value comes back.
  await t.button(az.intake.saveOpen).click();
  await expect(t.main().getByRole("alert").first()).toHaveText(az.errors.signatureMissing);
  await expect(restored()).toBeVisible();
  await expect(page.getByLabel(az.intake.complaint)).toHaveValue("Mühərrik gec işə düşür");
  await expect(page.getByLabel(az.intake.signerName, { exact: true })).toHaveValue("Nicat Lətifov");
  await expect(page.getByLabel(az.intake.signerPhone, { exact: true })).toHaveValue(
    "+994551112233",
  );
  await expect(page.getByLabel(MECHANIC_2.name, { exact: true })).toBeChecked();

  await t.sign();
  await t.button(az.intake.saveOpen).click();
  await expect(page).toHaveURL(/\/isler\?yeni=[0-9a-f-]{36}/);
  jobId = t.jobIdFromUrl();
  // The new card is brought into view, and the open card is kept in the address.
  await expect(page.locator(`[data-card-id="${jobId}"]`)).toBeInViewport();
});

test("a finding refused for its photo keeps the text, service, parts and ustas", async () => {
  await page.goto(`/is/${jobId}/tapinti`);
  await page.getByLabel(az.job.what).fill("Turbin yağ buraxır");
  await page.getByLabel(az.job.service).fill("Turbinin dəyişdirilməsi");
  await page.getByLabel(az.job.part, { exact: true }).fill("Turbin");
  // The service's ustas are one line (the lead) until "Dəyiş" opens them (plan 04d, D1).
  const ustas = page.getByRole("group", { name: az.job.serviceUstas });
  await page.getByTestId("service-ustas-line").getByRole("button").click();
  await ustas.getByText(MECHANIC.name, { exact: true }).click();
  await t.button(az.ui.save).click();

  await expect(t.main().getByRole("alert").first()).toHaveText(az.errors.findingNeedsPhoto);
  await expect(restored()).toBeVisible();
  await expect(page.getByLabel(az.job.what)).toHaveValue("Turbin yağ buraxır");
  await expect(page.getByLabel(az.job.service)).toHaveValue("Turbinin dəyişdirilməsi");
  await expect(page.getByLabel(az.job.part, { exact: true })).toHaveValue("Turbin");
  await expect(ustas.getByLabel(MECHANIC.name, { exact: true })).toBeChecked();
  await expect(ustas.getByLabel(MECHANIC_2.name, { exact: true })).toBeChecked();

  await page.getByLabel(az.job.mediaTile, { exact: true }).setInputFiles(photo("turbo"));
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}$`));
  await expect(t.main().getByText("Turbinin dəyişdirilməsi")).toBeVisible();

  // Saved, so the next finding starts empty.
  await page.goto(`/is/${jobId}/tapinti`);
  await expect(page.getByLabel(az.job.what)).toHaveValue("");
  await expect(restored()).toHaveCount(0);
});

test("an empty finding is asked for in Azerbaijani, before anything is sent (C1)", async () => {
  await page.goto(`/is/${jobId}/tapinti`);
  await page.getByLabel(az.job.part, { exact: true }).fill("Yağ filtri");
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/tapinti$`));
  await expect(page.getByLabel(az.job.what)).toHaveJSProperty(
    "validationMessage",
    az.validation.fill,
  );
});

test("the idle lock: the PIN returns to the same screen, with what was typed", async () => {
  await page.goto(`/is/${jobId}/tapinti`);
  await page.getByLabel(az.job.what).fill("Sol güzgü sınıb");
  await page.getByLabel(az.job.mediaTile, { exact: true }).setInputFiles(photo("mirror"));
  await idleSeconds(IDLE_SECONDS);
  await page.waitForTimeout((IDLE_SECONDS + 1) * 1000);
  // The save reaches a locked tablet: it goes to the PIN, not into thin air.
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(/\/pin\?next=/);
  await idleSeconds(600);
  await pinIn(page);
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/tapinti$`));
  await expect(restored()).toBeVisible();
  await expect(page.getByLabel(az.job.what)).toHaveValue("Sol güzgü sınıb");
  await expect(page.locator("label.tile.done")).toHaveCount(1);
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}$`));
  await expect(t.main().getByText("Sol güzgü sınıb")).toBeVisible();
});

test("a lock from the board returns to the same open card", async () => {
  await page.goto("/isler");
  await page.locator(`[data-card-id="${jobId}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}$`));
  await page.getByRole("navigation").getByRole("button", { name: az.ui.lock }).click();
  await expect(page).toHaveURL(/\/pin$/);
  await pinIn(page);
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}$`));
  await expect(detail()).toBeVisible();
});

test("offline: links and 'Saxla' wait and say why; nothing typed is lost", async () => {
  // Everything the form needs, so only the connection holds "Saxla" back.
  await page.goto(`/is/${jobId}/kohne`);
  await page.getByText(az.job.otherPart, { exact: true }).click();
  await page.getByLabel(az.job.otherPartName).fill("Köhnə turbin");
  await page.getByLabel(az.job.removedPhoto, { exact: true }).setInputFiles(photo("old"));
  await page.getByText(az.job.disp.DISPOSED, { exact: true }).click();
  await page.context().setOffline(true);
  await expect(page.getByTestId("offline-banner")).toHaveText(az.ui.offline);

  // The back link does not leave for the browser's error page.
  await page.getByRole("link", { name: /IS-\d{4}-\d{6}/ }).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/kohne$`));
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/kohne$`));
  await expect(page.getByLabel(az.job.otherPartName)).toHaveValue("Köhnə turbin");

  await page.context().setOffline(false);
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await page.goto("/isler");
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await page.context().setOffline(true);
  await page.getByRole("link", { name: az.panel.receive }).click();
  await expect(page).toHaveURL(/\/isler/);
  await page.context().setOffline(false);
});

test("pages that fail or do not exist speak Azerbaijani", async () => {
  await page.goto("/is/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: az.app.notFound.title })).toBeVisible();
});

test("a stale usta pick is refused, not written over another tablet's (D6)", async () => {
  // A car with no usta yet ("Sonra"), open on this tablet.
  await t.newVehicle("MAN", "10-ST-505");
  await t.newPerson("Səbinə Quliyeva");
  await t.link(az.ui.continue).click();
  await t.takePhotos("90000");
  await t.complaintsAndSave(az.intake.mechanicLater);
  const stale = t.jobIdFromUrl();
  await expect(detail()).toContainText(az.panel.card.noUsta);
  // The panel has loaded what it shows; only then does the other tablet change it.
  await expect(detail().getByRole("button", { name: az.panel.detail.changeLead })).toBeEnabled();

  // Another tablet gives it to MECHANIC meanwhile.
  const formenId = await userId(FORMEN.phone);
  const mechanic = await userId(MECHANIC.phone);
  await withActor(db, { userId: formenId }, (tx) => assignMechanic(tx, stale, mechanic, null));

  // This tablet still shows "no usta" and picks MECHANIC_2: refused, and the board refreshes.
  await detail().getByRole("button", { name: az.panel.detail.changeLead }).click();
  await detail().getByRole("button", { name: MECHANIC_2.name, exact: true }).click();
  await expect(page.locator(".ptoast")).toContainText(az.panel.why.assignChanged);
  await expect(detail()).toContainText(MECHANIC.name);
  const [job] = await db
    .select({ mechanicId: jobOrders.mechanicId })
    .from(jobOrders)
    .where(eq(jobOrders.id, stale));
  expect(job!.mechanicId).toBe(mechanic);

  // Now it shows MECHANIC, so a change is checked against him and goes through.
  await detail().getByRole("button", { name: az.panel.detail.changeLead }).click();
  await detail().getByRole("button", { name: MECHANIC_2.name, exact: true }).click();
  await expect(detail()).toContainText(MECHANIC_2.name);
});
