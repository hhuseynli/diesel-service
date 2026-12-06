// Plan 04d, W3 (D2, D3): bays where the formen works. The last intake step offers the free
// bays (occupied ones greyed with their plate) and "Boksda yer yoxdur"; a bay another tablet
// takes meanwhile leaves the job open without one, and the panel says so. On the bay map a
// long press lifts a car: a free bay places it, another car's bay asks, then swaps, and the
// list of cars outside takes it off its bay after a reason. The keyboard does the same.
// The e2e database starts without bays: management adds them through lib, and takes them out
// of use at the end so the other specs see a workshop without bays, as before.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { withActor } from "../lib/audit";
import { addBay, assignBay, releaseBay, setBayInUse } from "../lib/workshop";
import az from "../messages/az.json" with { type: "json" };
import { FORMEN, IDLE_SECONDS, MANAGER, MECHANIC } from "./fixtures";
import { db, idleSeconds, signedInTablet, tablet, userId } from "./tablet-kit";

let page: Page;
let t: ReturnType<typeof tablet>;
const bays: Record<string, string> = {};
const jobs: Record<"a" | "b" | "c", string> = { a: "", b: "", c: "" };

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async ({ browser }) => {
  await idleSeconds(600);
  const manager = await userId(MANAGER.phone);
  await withActor(db, { userId: manager }, async (tx) => {
    bays.E1 = await addBay(tx, { code: "E1", name: "Lift E1", kind: "LIFT", col: 1, row: 1 });
    bays.E2 = await addBay(tx, { code: "E2", name: "Lift E2", kind: "LIFT", col: 2, row: 1 });
    bays.E3 = await addBay(tx, {
      code: "E3",
      name: "Yük boksu E3",
      kind: "BAY",
      col: 1,
      row: 2,
      colSpan: 2,
    });
  });
  page = await signedInTablet(browser);
  t = tablet(page);
});

test.afterAll(async () => {
  await page?.context().close();
  const manager = await userId(MANAGER.phone);
  await withActor(db, { userId: manager }, async (tx) => {
    for (const job of Object.values(jobs)) if (job) await releaseBay(tx, job, "e2e sonu");
    for (const id of Object.values(bays)) await setBayInUse(tx, id, false);
  });
  await idleSeconds(IDLE_SECONDS);
});

const fill = (text: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
const detail = () => page.getByTestId("detail");
const tile = (code: string) => page.getByTestId(`bay-${code}`);
const carOn = (code: string) => tile(code).locator("button[data-job]");
const waiting = () => page.getByTestId("bays-waiting");
const chipOf = (job: string) => waiting().locator(`[data-job="${job}"]`);

/** The bay the database has the car on, by code, or null. */
async function bayOf(job: string) {
  const { rows } = await db.execute<{ code: string }>(sql`
    SELECT b.code FROM bay_assignments a JOIN workshop_bays b ON b.id = a.bay_id
     WHERE a.job_order_id = ${job} AND a.ended_at IS NULL`);
  return rows[0]?.code ?? null;
}

/** Intake up to its last step: a new car, a new person, six photos. */
async function upToLastStep(make: string, plate: string, person: string, km: string) {
  await t.newVehicle(make, plate);
  await t.newPerson(person);
  await t.link(az.ui.continue).click();
  await t.takePhotos(km);
  await page.getByLabel(az.intake.complaint).fill("Mühərrik gec işə düşür");
  await t.main().getByText(MECHANIC.name, { exact: true }).click();
  await page.getByLabel(az.intake.signerName, { exact: true }).fill("Əli Məmmədov");
  await page.getByLabel(az.intake.signerPhone, { exact: true }).fill("+994551234567");
  await t.sign();
}

async function save() {
  await t.button(az.intake.saveOpen).click();
  await expect(page).toHaveURL(/\/isler\?yeni=[0-9a-f-]{36}/);
  return t.jobIdFromUrl();
}

async function bayMap() {
  await page.goto("/isler");
  await page.getByRole("button", { name: az.panel.view.bays }).click();
  await expect(page.getByTestId("bay-grid")).toBeVisible();
}

/** A long press (held past 300 ms), then a drag to the target, then the release. */
async function longDrag(from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(450);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

test("intake with a bay: the car is on it as the job opens", async () => {
  await upToLastStep("MAN", "10-BX-701", "Bəxtiyar Xəlilov", "120000");
  const step = page.getByTestId("intake-bays");
  await expect(step.getByText(fill(az.intake.bayCounts, { free: "3", taken: "0" }))).toBeVisible();
  // Nothing is chosen for him: the step may be skipped.
  await expect(page.locator('input[name="bayId"]:checked')).toHaveCount(0);
  await step.getByRole("radio", { name: /^E1 · Lift E1/ }).check();
  jobs.a = await save();
  expect(await bayOf(jobs.a)).toBe("E1");
  await expect(detail()).toContainText(
    fill(az.panel.detail.bayLine, { code: "E1", name: "Lift E1" }),
  );
});

test("intake with 'Boksda yer yoxdur': no bay, and the 'Boksda deyil' filter finds it", async () => {
  await upToLastStep("Volvo", "10-BX-702", "Nərmin Cəfərova", "80000");
  const step = page.getByTestId("intake-bays");
  // The occupied bay is greyed with its car's plate, and cannot be chosen.
  const taken = step.locator(".ibay.taken", { hasText: "E1" });
  await expect(taken).toContainText("10-BX-701");
  await expect(taken).toHaveAttribute("aria-disabled", "true");
  await expect(step.getByRole("radio", { name: /^E1 ·/ })).toHaveCount(0);
  await step.getByRole("radio", { name: new RegExp(`^${az.intake.bayNone}`) }).check();
  jobs.b = await save();
  expect(await bayOf(jobs.b)).toBeNull();
  await expect(detail()).toContainText(az.panel.detail.noBay);

  await page.getByTestId("filter-noBay").click();
  await expect(page.locator(`[data-card-id="${jobs.b}"]`)).not.toHaveAttribute("data-dimmed");
  await expect(page.locator(`[data-card-id="${jobs.a}"]`)).toHaveAttribute("data-dimmed");
});

test("a bay another tablet takes meanwhile: the job opens without it, and the panel says so", async () => {
  await upToLastStep("DAF", "10-BX-703", "Samir Rəsulov", "95000");
  await page.getByTestId("intake-bays").getByRole("radio", { name: /^E3 ·/ }).check();
  // Another tablet puts car B on E3 before "Saxla".
  await withActor(db, { userId: await userId(FORMEN.phone) }, (tx) =>
    assignBay(tx, jobs.b, bays.E3!),
  );
  jobs.c = await save();
  expect(await bayOf(jobs.c)).toBeNull();
  expect(await bayOf(jobs.b)).toBe("E3");
  await expect(page.getByTestId("bay-taken-note")).toHaveText(
    fill(az.panel.detail.bayTakenAtIntake, { code: "E3" }),
  );
  // The bay picker is already open, with E3 offered as a swap.
  await expect(detail().locator("#pd-bays")).toBeVisible();
});

test("long press on the bay map: a car from the list goes to a free bay; a tap opens it", async () => {
  await bayMap();
  await longDrag(chipOf(jobs.c), tile("E2"));
  await expect.poll(() => bayOf(jobs.c)).toBe("E2");
  await expect(carOn("E2")).toHaveAttribute("data-job", jobs.c);
  // A tap is still a tap: it opens the panel and writes nothing.
  await carOn("E2").click();
  await expect(detail()).toContainText("10-BX-703");
  expect(await bayOf(jobs.c)).toBe("E2");
});

test("a drop on another car's bay asks, then swaps; 'Geri' writes nothing", async () => {
  await bayMap();
  await longDrag(carOn("E1"), tile("E2"));
  const ask = page.getByTestId("swap-question");
  await expect(ask).toContainText(fill(az.panel.swap.title, { code: "E2", plate: "10-BX-703" }));
  await ask.getByRole("button", { name: az.panel.swap.back }).click();
  await expect(ask).toBeHidden();
  expect(await bayOf(jobs.a)).toBe("E1");
  expect(await bayOf(jobs.c)).toBe("E2");

  await longDrag(carOn("E1"), tile("E2"));
  await page
    .getByTestId("swap-question")
    .getByRole("button", { name: az.panel.swap.confirm })
    .click();
  await expect.poll(() => bayOf(jobs.a)).toBe("E2");
  expect(await bayOf(jobs.c)).toBe("E1");
  const { rows } = await db.execute<{ reason: string }>(sql`
    SELECT end_reason AS reason FROM bay_assignments
     WHERE job_order_id = ${jobs.a} AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1`);
  expect(rows[0]!.reason).toBe("audit.baySwapped");
});

test("dropped on the list of cars outside, a car comes off its bay with a reason", async () => {
  await bayMap();
  await longDrag(carOn("E2"), waiting());
  const form = page.getByTestId("reason-form");
  await expect(form).toBeVisible();
  // "Geri" writes nothing.
  await form.getByRole("button", { name: az.panel.reason.back }).click();
  await expect(form).toBeHidden();
  expect(await bayOf(jobs.a)).toBe("E2");

  await longDrag(carOn("E2"), waiting());
  await form.getByRole("button", { name: az.panel.reason.bayQuick.testDrive }).click();
  await expect(form.getByRole("textbox")).toHaveValue(az.panel.reason.bayQuick.testDrive);
  await form.getByRole("button", { name: az.panel.reason.confirm }).click();
  await expect.poll(() => bayOf(jobs.a)).toBeNull();
  const { rows } = await db.execute<{ reason: string }>(sql`
    SELECT end_reason AS reason FROM bay_assignments
     WHERE job_order_id = ${jobs.a} ORDER BY ended_at DESC NULLS FIRST LIMIT 1`);
  expect(rows[0]!.reason).toBe(az.panel.reason.bayQuick.testDrive);
  await expect(chipOf(jobs.a)).toBeVisible();
});

test("the keyboard: Space picks a car up, the arrows choose, Enter puts it down, Esc cancels", async () => {
  await bayMap();
  const live = page.locator('p[aria-live="polite"]');
  // Esc cancels, and nothing moves.
  await carOn("E1").focus();
  await page.keyboard.press("Space");
  await expect(live).toHaveText(fill(az.panel.bays.lifted, { plate: "10-BX-703" }));
  await page.keyboard.press("ArrowRight");
  await expect(live).toHaveText(fill(az.panel.bays.overFree, { code: "E2" }));
  await page.keyboard.press("Escape");
  await expect(live).toHaveText(az.panel.bays.cancelled);
  expect(await bayOf(jobs.c)).toBe("E1");

  await carOn("E1").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect.poll(() => bayOf(jobs.c)).toBe("E2");
  await expect(live).toHaveText(fill(az.panel.bays.placed, { plate: "10-BX-703", code: "E2" }));
});
