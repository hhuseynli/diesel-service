import { notFound } from "next/navigation";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { isUuid } from "@/lib/db/uuid";
import { jobCard, mechanics } from "@/lib/intake/queries";

/** The job and the mechanics for a job-card sub-screen, signed in, or 404. */
export async function loadJob(params: Promise<{ id: string }>) {
  await requireSessionUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = getDb();
  const job = await jobCard(db, id);
  if (!job) notFound();
  return { job, staff: await mechanics(db) };
}

/**
 * The recording screens' way back (plan 04d, D7): the board with this job's card open,
 * named by the car's plate (or "Nömrəsiz" and the VIN's last six), not the job number.
 */
export function panelBack(
  job: { id: string; plate: string | null; vin: string },
  noPlate: string,
): { href: string; label: string } {
  return { href: `/isler?id=${job.id}`, label: job.plate ?? `${noPlate} …${job.vin.slice(-6)}` };
}
