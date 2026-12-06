// Plan 04d, W2 (D1): the job's usta is its lead. Intake names him; the finding form has one
// usta choice, with the service following the finder; an apprentice is added to one service
// on its row in the panel, and taken off with a reason; a lead change asks whether the
// services he did alone follow, and can be undone; later records default to the lead.
import { expect, test, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import az from "../messages/az.json" with { type: "json" };
import { IDLE_SECONDS, MECHANIC, MECHANIC_2 } from "./fixtures";
import { db, idleSeconds, photo, signedInTablet, tablet } from "./tablet-kit";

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

const BRAKES = "Ön əyləc disklərinin dəyişdirilməsi";
const CARDAN = "Kardan xaçının dəyişdirilməsi";
const detail = () => page.getByTestId("detail");
const serviceRow = (name: string) => detail().getByTestId("pd-service").filter({ hasText: name });
const line = (testId: string) => page.getByTestId(testId).locator(".usta-line-text");
const fill = (text: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), text);

/** The ustas on the job's service, as the database has them, by name. */
async function ustasOf(service: string) {
  const { rows } = await db.execute<{ names: string }>(sql`
    SELECT string_agg(u.full_name, ', ' ORDER BY u.full_name) AS names
      FROM planned_services s
      JOIN service_mechanics m ON m.planned_service_id = s.id AND m.ended_at IS NULL
      JOIN users u ON u.id = m.mechanic_id
     WHERE s.job_order_id = ${jobId} AND s.description = ${service}`);
  return rows[0]?.names ?? null;
}

async function leadOf() {
  const { rows } = await db.execute<{ name: string | null }>(sql`
    SELECT u.full_name AS name FROM job_orders j LEFT JOIN users u ON u.id = j.mechanic_id
     WHERE j.id = ${jobId}`);
  return rows[0]!.name;
}

test("intake names the lead usta", async () => {
  await t.newVehicle("Volvo", "10-LD-606");
  await t.newPerson("Elçin Sadıqov");
  await t.link(az.ui.continue).click();
  await t.takePhotos("210000");
  await expect(t.main().getByText(az.intake.mechanic, { exact: true })).toBeVisible();
  await t.complaintsAndSave(MECHANIC.name);
  jobId = t.jobIdFromUrl();
  await expect(detail().getByTestId("pd-lead")).toContainText(MECHANIC.name);
  await expect(detail().getByText(az.panel.detail.lead, { exact: true })).toBeVisible();
});

test("a finding has one usta choice: the service follows the finder (C3)", async () => {
  // The defaults: the lead found it and does the work, each shown as one line.
  await page.goto(`/is/${jobId}/tapinti`);
  await expect(line("finder")).toHaveText(fill(az.job.usta.finder, { names: MECHANIC.name }));
  await expect(line("service-ustas-line")).toHaveText(
    fill(az.job.usta.service, { names: MECHANIC.name }),
  );
  await expect(page.getByRole("group", { name: az.job.serviceUstas })).toBeHidden();
  await page.getByLabel(az.job.what).fill("Ön əyləc diski yeyilib");
  await page.getByLabel(az.job.mediaTile, { exact: true }).setInputFiles(photo("brakes"));
  await page.getByLabel(az.job.service).fill(BRAKES);
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}`));
  expect(await ustasOf(BRAKES)).toBe(MECHANIC.name);

  // Another usta found it: the service line follows him, so nothing changes unseen.
  await page.goto(`/is/${jobId}/tapinti`);
  await page.getByLabel(az.job.what).fill("Kardan xaçı boşdur");
  await page.getByLabel(az.job.mediaTile, { exact: true }).setInputFiles(photo("cardan"));
  await page.getByLabel(az.job.service).fill(CARDAN);
  await page.getByTestId("finder").getByRole("button", { name: /dəyiş/ }).click();
  await page
    .getByRole("group", { name: az.job.usta.finderLabel })
    .getByText(MECHANIC_2.name, { exact: true })
    .click();
  await expect(line("service-ustas-line")).toHaveText(
    fill(az.job.usta.service, { names: MECHANIC_2.name }),
  );
  await t.button(az.ui.save).click();
  await expect(page).toHaveURL(new RegExp(`/isler\\?id=${jobId}`));
  expect(await ustasOf(CARDAN)).toBe(MECHANIC_2.name);
  const { rows } = await db.execute<{ name: string }>(sql`
    SELECT u.full_name AS name FROM inspection_findings f JOIN users u ON u.id = f.mechanic_id
     WHERE f.job_order_id = ${jobId} ORDER BY f.created_at`);
  expect(rows.map((r) => r.name)).toEqual([MECHANIC.name, MECHANIC_2.name]);
});

test("an apprentice joins one service on its row in the panel, and leaves with a reason", async () => {
  await page.goto(`/isler?id=${jobId}`);
  const brakes = serviceRow(BRAKES);
  await brakes
    .getByRole("button", { name: fill(az.panel.detail.serviceUstas, { service: BRAKES }) })
    .click();
  await brakes.getByRole("button", { name: MECHANIC_2.name, exact: true }).click();
  await expect(brakes.getByTestId("service-ustas")).toHaveText(
    `${MECHANIC.name}, ${MECHANIC_2.name}`,
  );
  await expect.poll(() => ustasOf(BRAKES)).toBe(`${MECHANIC.name}, ${MECHANIC_2.name}`);
  // The other service is untouched.
  expect(await ustasOf(CARDAN)).toBe(MECHANIC_2.name);

  // Taking him off asks why, in the panel's footer, before anything is written.
  await brakes.getByRole("button", { name: MECHANIC_2.name, exact: true }).click();
  const reason = detail().getByLabel(
    fill(az.panel.reason.title.removeUsta, { name: MECHANIC_2.name, service: BRAKES }),
  );
  await expect(reason).toBeFocused();
  expect(await ustasOf(BRAKES)).toBe(`${MECHANIC.name}, ${MECHANIC_2.name}`);
  await reason.fill("Başqa maşına keçdi");
  await detail().getByRole("button", { name: az.panel.reason.confirm }).click();
  await expect(brakes.getByTestId("service-ustas")).toHaveText(MECHANIC.name);
  await expect.poll(() => ustasOf(BRAKES)).toBe(MECHANIC.name);
  const { rows } = await db.execute<{ reason: string }>(sql`
    SELECT m.end_reason AS reason FROM service_mechanics m
      JOIN planned_services s ON s.id = m.planned_service_id
     WHERE s.job_order_id = ${jobId} AND m.ended_at IS NOT NULL`);
  expect(rows).toEqual([{ reason: "Başqa maşına keçdi" }]);
});

test("a lead change asks whether the services he did alone follow, and can be undone", async () => {
  await page.goto(`/isler?id=${jobId}`);
  await detail().getByRole("button", { name: az.panel.detail.changeLead }).click();
  const picker = detail().getByRole("group", { name: az.panel.detail.chooseLead });
  // The picker sits in the footer: the current lead is in view (C8).
  await expect(picker.getByRole("button", { name: MECHANIC.name, exact: true })).toBeInViewport();
  await picker.getByRole("button", { name: MECHANIC_2.name, exact: true }).click();

  // Only the brakes were the old lead's alone; the cardan is MECHANIC_2's already.
  const question = detail().getByTestId("follow-question");
  await expect(question).toContainText(BRAKES);
  await expect(question).not.toContainText(CARDAN);
  expect(await leadOf()).toBe(MECHANIC.name);
  await question
    .getByRole("button", { name: fill(az.panel.follow.yes, { to: MECHANIC_2.name }) })
    .click();
  await expect(detail().getByTestId("pd-lead")).toContainText(MECHANIC_2.name);
  await expect.poll(leadOf).toBe(MECHANIC_2.name);
  expect(await ustasOf(BRAKES)).toBe(MECHANIC_2.name);

  // "Geri al" puts back the lead and the service that moved.
  const toast = page.locator(".ptoast").filter({ hasText: "10-LD-606" });
  await toast.getByRole("button", { name: az.panel.states.undo }).click();
  await expect.poll(leadOf).toBe(MECHANIC.name);
  expect(await ustasOf(BRAKES)).toBe(MECHANIC.name);
  expect(await ustasOf(CARDAN)).toBe(MECHANIC_2.name);
  await expect(detail().getByTestId("pd-lead")).toContainText(MECHANIC.name);

  // "Xeyr": the lead changes, the services stay.
  await detail().getByRole("button", { name: az.panel.detail.changeLead }).click();
  await picker.getByRole("button", { name: MECHANIC_2.name, exact: true }).click();
  await question.getByRole("button", { name: az.panel.follow.no }).click();
  await expect.poll(leadOf).toBe(MECHANIC_2.name);
  expect(await ustasOf(BRAKES)).toBe(MECHANIC.name);
});

test("later records default to the new lead, as one line (C4)", async () => {
  await page.goto(`/is/${jobId}/kohne`);
  await expect(line("record-usta")).toHaveText(
    fill(az.job.usta.record, { names: MECHANIC_2.name }),
  );
  await page.goto(`/is/${jobId}/yoxlama`);
  await expect(line("record-usta")).toHaveText(
    fill(az.job.usta.record, { names: MECHANIC_2.name }),
  );
  await page.goto(`/is/${jobId}/tapinti`);
  await expect(line("finder")).toHaveText(fill(az.job.usta.finder, { names: MECHANIC_2.name }));
});
