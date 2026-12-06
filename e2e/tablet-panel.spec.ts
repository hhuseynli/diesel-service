// Plan 04c, P5: the formen panel. A card moves by its panel's button, by keyboard and by
// drag; a column that is not the formen's refuses the drop and says why; a step that needs
// a reason asks for it in the panel; a move the database refuses rolls back with a retry.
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
const column = (lane: string) => page.locator(`.pcol[data-lane="${lane}"]`);
const detail = () => page.getByTestId("detail");

/** Drags the card by mouse to the middle of a column, in small steps as a hand would. */
async function dragTo(lane: string) {
  // Other specs leave cars on the board: bring this one into view before reaching for it.
  await card().scrollIntoViewIfNeeded();
  const from = (await card().boundingBox())!;
  const to = (await column(lane).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 30, from.y + 24, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 200, { steps: 12 });
}

test("intake ends on the board; the finding comes first, then the panel sends it on", async () => {
  await t.newVehicle("Scania", "10-PN-404");
  await t.newPerson("Rəşad Hüseynov");
  await t.link(az.ui.continue).click();
  await t.takePhotos("64000");
  await t.complaintsAndSave();
  jobId = t.jobIdFromUrl();
  await expect(card()).toHaveAttribute("data-selected", "true");
  await expect(card()).toHaveAttribute("data-status", "QEBUL");
  await expect(card()).toContainText(az.panel.flags.noFinding);

  // Without a finding there is nothing to send: "Gözləyir" refuses the drop and says why.
  await dragTo("waiting");
  await expect(column("waiting")).toHaveAttribute("data-drop", "no");
  await expect(column("waiting")).toHaveAttribute("data-note", az.panel.refuse.needFinding);
  await page.mouse.up();
  await t.cardStatus(jobId, "QEBUL");

  await detail().getByRole("link", { name: az.panel.moves.addFinding }).click();
  await t.addFinding("Arxa körpüdən səs gəlir", { part: "Yataq" });
  // Now the drag goes through: the card lands in "Gözləyir", tagged with its own status.
  await page.goto(`/isler?id=${jobId}`);
  await dragTo("waiting");
  await expect(column("waiting")).toHaveAttribute("data-drop", "over");
  await page.mouse.up();
  await t.cardStatus(jobId, "BAXIS");
  await expect(column("waiting").locator(`[data-card-id="${jobId}"]`)).toContainText(
    az.status.BAXIS,
  );
  // Saved, not only drawn: once the database has it, a reload shows it too.
  await expect
    .poll(
      async () =>
        (await db.select({ s: jobOrders.status }).from(jobOrders).where(eq(jobOrders.id, jobId)))[0]
          ?.s,
    )
    .toBe("BAXIS");
  await page.reload();
  await t.cardStatus(jobId, "BAXIS");
  await expect(detail()).toContainText(az.panel.wait.warehouse);
});

test("a lane that is not the formen's step refuses the card and says whose it is", async () => {
  await dragTo("work");
  await expect(column("work")).toHaveAttribute("data-note", az.panel.refuse.warehouse);
  await page.mouse.up();
  await t.cardStatus(jobId, "BAXIS");
});

test("a move the database refuses rolls back, with a retry", async () => {
  // The estimate is approved, but the part was never settled: work cannot start (plan 04, B8).
  await withActor(db, { userId: await userId(WAREHOUSE.phone) }, async (tx) => {
    await moveJob(tx, jobId, "QIYMETLENDIRME", "e2e");
    await moveJob(tx, jobId, "TESDIQ_GOZLEYIR", "e2e");
  });
  await withActor(db, { userId: await userId(MANAGER.phone) }, (tx) =>
    moveJob(tx, jobId, "TESDIQLENDI", "e2e"),
  );
  await page.goto(`/isler?id=${jobId}`);
  await detail().getByRole("button", { name: az.panel.moves.startWork }).click();
  const toast = page.locator(".ptoast");
  await expect(toast).toContainText("10-PN-404");
  await t.cardStatus(jobId, "TESDIQLENDI");

  // Settled now: the retry goes through.
  await withActor(db, { userId: await userId(WAREHOUSE.phone) }, (tx) =>
    withReason(tx, "e2e: anbarda var", () =>
      tx
        .update(partsRequests)
        .set({ status: "CANCELLED" })
        .where(eq(partsRequests.jobOrderId, jobId)),
    ),
  );
  await toast.getByRole("button", { name: az.panel.states.retry }).click();
  await t.cardStatus(jobId, "TEMIRDE");
  await expect(toast).toHaveCount(0);
});

test("a step that needs a reason asks for it in the panel; keyboard opens and closes cards", async () => {
  await page.goto("/isler");
  await card().focus();
  await page.keyboard.press("Enter");
  await expect(detail()).toBeVisible();
  // In repair the menu is the "⋯" beside "Köhnə hissə" and "Əlavə tapıntı" (plan 04d, D7).
  await detail().getByTestId("more").click();
  await detail().getByRole("button", { name: az.panel.moves.waitForParts }).click();
  const reason = detail().getByLabel(az.panel.reason.title.waitForParts);
  await expect(reason).toBeFocused();
  await expect(detail().getByRole("button", { name: az.panel.reason.confirm })).toBeDisabled();
  await reason.fill("Diferensial yatağı gəlməyib");
  await detail().getByRole("button", { name: az.panel.reason.confirm }).click();
  await t.cardStatus(jobId, "HISSE_GOZLEYIR");
  await expect(column("waiting").locator(`[data-card-id="${jobId}"]`)).toContainText(
    az.status.HISSE_GOZLEYIR,
  );

  await page.keyboard.press("Escape");
  await expect(detail()).toHaveCount(0);
  await expect(card()).toBeFocused();
});

test("dropping on Hazır opens the quality check; Hazır back to Təmir asks why", async () => {
  await card().click();
  await detail().getByRole("button", { name: az.panel.moves.startWork }).click();
  await t.cardStatus(jobId, "TEMIRDE");
  await dragTo("ready");
  await expect(column("ready")).toHaveAttribute("data-drop", "over");
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/is/${jobId}/yoxlama$`));
  for (const label of Object.values(az.job.check)) await page.getByLabel(label).check();
  await page.getByLabel(az.job.dashboardPhoto, { exact: true }).setInputFiles(photo("dashboard"));
  await t.button(az.job.qcPass).click();
  // Back on the board, the card open (plan 04d, D7).
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}`));
  await t.cardStatus(jobId, "HAZIR");

  // A step back is a drag too, and the panel asks for its reason before anything moves.
  await page.goto("/isler");
  await dragTo("work");
  await page.mouse.up();
  const reason = detail().getByLabel(az.panel.reason.title.backToRepair);
  await expect(reason).toBeFocused();
  await t.cardStatus(jobId, "HAZIR");
  await reason.fill("Əyləc yenə səs salır");
  await detail().getByRole("button", { name: az.panel.reason.confirm }).click();
  await t.cardStatus(jobId, "TEMIRDE");
});
