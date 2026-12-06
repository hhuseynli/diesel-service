// Plan 04d, W4 and W5 (D7, D8, D9): the panel is the job's home and tells the truth. Every
// recording screen names the car by its plate and comes back to the board with the card
// open; jump chips reach the panel's sections; a failed check's notes stay on the card and
// in the panel until a check passes; "Bu gün təhvil" opens today's handovers.
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { jobOrders, partsRequests } from "../db/schema";
import { withActor, withReason } from "../lib/audit";
import { moveJob } from "../lib/jobs";
import az from "../messages/az.json" with { type: "json" };
import { IDLE_SECONDS, MANAGER, WAREHOUSE } from "./fixtures";
import { db, idleSeconds, photo, signedInTablet, tablet, userId } from "./tablet-kit";

let page: Page;
let t: ReturnType<typeof tablet>;
let jobId: string;

const PLATE = "10-HM-707";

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

const card = () => page.locator(`[data-card-id="${jobId}"]`);
const detail = () => page.getByTestId("detail");
const barBack = () => page.getByTestId("bar-back");
const toast = (text: string) => page.locator(".ptoast", { hasText: text });
const fill = (text: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
const onPanel = () => expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}`));

test("a recording screen shows the plate, and going back or saving returns to the open card", async () => {
  await t.newVehicle("Scania", PLATE);
  await t.newPerson("Nərmin Quliyeva");
  await t.link(az.ui.continue).click();
  await t.takePhotos("71000");
  await t.complaintsAndSave();
  jobId = t.jobIdFromUrl();

  // The bar names the car, not "IS-2026-…", and leads back to its panel.
  await detail().getByRole("link", { name: az.panel.moves.addFinding }).click();
  await expect(barBack()).toHaveText(PLATE);
  await barBack().click();
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}$`));
  await expect(detail().getByRole("heading", { name: PLATE })).toBeVisible();
  await expect(card()).toHaveAttribute("data-selected", "true");

  // "Saxla" comes back to the same card, and says what was saved.
  await detail().getByRole("link", { name: az.panel.moves.addFinding }).click();
  await t.addFinding("Sükan sağa çəkir", {
    service: "Sükanın tənzimlənməsi",
    part: "Sükan tyagası",
  });
  await onPanel();
  await expect(toast(fill(az.panel.saved.finding, { plate: PLATE }))).toBeVisible();
  await expect(card()).toHaveAttribute("data-selected", "true");
  // The address no longer carries what was saved, so a reload does not say it again.
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}$`));
});

test("jump chips bring the findings, services and parts into view", async () => {
  await page.goto(`/isler?id=${jobId}`);
  await expect(detail().getByTestId("jump-findings")).toContainText("1");
  await expect(detail().getByTestId("jump-services")).toContainText("1");
  await expect(detail().getByTestId("jump-parts")).toContainText("1");

  await detail().getByTestId("jump-parts").click();
  await expect(detail().locator("#pd-sec-parts")).toBeInViewport();
  await expect(detail().locator("#pd-sec-parts")).toContainText("Sükan tyagası");
  await detail().getByTestId("jump-services").click();
  await expect(detail().locator("#pd-sec-services")).toBeInViewport();
  await detail().getByTestId("jump-findings").click();
  await expect(detail().locator("#pd-sec-findings")).toBeInViewport();
  await expect(detail().locator("#pd-sec-findings")).toContainText("Sükan sağa çəkir");
});

test("a failed check's notes stay on the card and in the panel until a check passes", async () => {
  // The formen sends it on; the warehouse settles the part and the client approves
  // (milestones 5 and 6, through lib); work starts from the panel.
  await page.goto(`/isler?id=${jobId}`);
  await detail().getByRole("button", { name: az.panel.moves.sendToWarehouse }).click();
  await expect
    .poll(
      async () =>
        (await db.select({ s: jobOrders.status }).from(jobOrders).where(eq(jobOrders.id, jobId)))[0]
          ?.s,
    )
    .toBe("BAXIS");
  await withActor(db, { userId: await userId(WAREHOUSE.phone) }, async (tx) => {
    await withReason(tx, "e2e: anbarda var", () =>
      tx
        .update(partsRequests)
        .set({ status: "CANCELLED" })
        .where(eq(partsRequests.jobOrderId, jobId)),
    );
    await moveJob(tx, jobId, "QIYMETLENDIRME", "e2e");
    await moveJob(tx, jobId, "TESDIQ_GOZLEYIR", "e2e");
  });
  await withActor(db, { userId: await userId(MANAGER.phone) }, (tx) =>
    moveJob(tx, jobId, "TESDIQLENDI", "e2e"),
  );
  await page.goto(`/isler?id=${jobId}`);
  await detail().getByRole("button", { name: az.panel.moves.startWork }).click();
  await t.cardStatus(jobId, "TEMIRDE");
  // In repair, the old part and the extra finding are actions of their own (C7).
  await expect(detail().getByTestId("quick-removed")).toHaveText(az.panel.detail.removedPart);
  await expect(detail().getByTestId("quick-finding")).toHaveText(az.panel.detail.extraFinding);

  // "Keyfiyyət yoxlaması" opens the checklist (D8); the bar names the car.
  await detail().getByRole("link", { name: az.panel.moves.qualityCheck }).click();
  await expect(barBack()).toHaveText(PLATE);
  await page.getByLabel(az.job.dashboardPhoto, { exact: true }).setInputFiles(photo("dash"));
  // Failing needs a note, asked for in Azerbaijani before anything is sent.
  await t.button(az.job.qcFail).click();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/yoxlama$`));
  await expect(page.getByLabel(az.job.qcNotes)).toHaveJSProperty(
    "validationMessage",
    az.job.qcNotesMissing,
  );
  await page.getByLabel(az.job.qcNotes).fill("ABS lampası yanır");
  await t.button(az.job.qcFail).click();

  await onPanel();
  await expect(toast(fill(az.panel.saved.qcFailed, { plate: PLATE }))).toBeVisible();
  await expect(card().getByTestId("card-note")).toHaveText(
    fill(az.panel.card.qcNote, { notes: "ABS lampası yanır" }),
  );
  await expect(detail().getByTestId("pd-failed")).toContainText(az.panel.detail.failedCheck);
  await expect(detail().getByTestId("pd-failed")).toContainText("ABS lampası yanır");
  // It is the database's, not this tablet's: still there after a reload.
  await page.reload();
  await expect(card().getByTestId("card-note")).toContainText("ABS lampası yanır");

  // A passed check clears it.
  await detail().getByRole("link", { name: az.panel.moves.qualityCheck }).click();
  for (const label of Object.values(az.job.check)) await page.getByLabel(label).check();
  await page.getByLabel(az.job.dashboardPhoto, { exact: true }).setInputFiles(photo("dash2"));
  await t.button(az.job.qcPass).click();
  await onPanel();
  await t.cardStatus(jobId, "HAZIR");
  await expect(card().getByTestId("card-note")).toHaveCount(0);
  await expect(detail().getByTestId("pd-failed")).toHaveCount(0);
});

test("'Bu gün təhvil' opens today's handovers", async () => {
  await page.goto(`/isler?id=${jobId}`);
  // Not paid: said by icon and words in the panel (D8).
  await expect(detail().getByTestId("pd-payment")).toContainText(az.panel.detail.unpaid);
  await detail().getByRole("link", { name: az.panel.moves.handOver }).click();
  await expect(barBack()).toHaveText(PLATE);
  await page.getByLabel(az.intake.signerName, { exact: true }).fill("Nərmin Quliyeva");
  await page.getByLabel(az.intake.signerPhone, { exact: true }).fill("+994551234567");
  await t.sign();
  await t.button(az.job.handOver).click();
  await onPanel();
  // "10-HM-707 təhvil verildi · TT-2026-…": the act's number comes with it.
  const handed = fill(az.panel.saved.handedOver, { plate: PLATE }).split("{akt}")[0]!;
  await expect(toast(handed)).toContainText(/TT-\d{4}-\d+/);

  await page.getByTestId("left-today").click();
  await expect(page).toHaveURL(/\/tarixce\?gun=bu-gun$/);
  await expect(page.getByRole("heading", { name: az.panel.lists.today })).toBeVisible();
  await expect(page.getByTestId("history-row").filter({ hasText: PLATE })).toHaveCount(1);
  // "Bütün tarixçə" leads back to the whole history.
  await page.getByRole("link", { name: az.panel.lists.allHistory }).click();
  await expect(page).toHaveURL(/\/tarixce$/);
});
