import type { JobStatus } from "@/lib/jobs/types";

/**
 * The job's seven steps, as the formen sees them on the board and on the job card's step
 * bar: Qəbul, Baxış, Təsdiq, Təmir, Hazır, Təhvil, Bağlandı (plan 04, C31). Labels are
 * `job.progress.p0` to `p6`.
 */
export const STEPS = [0, 1, 2, 3, 4, 5, 6] as const;
export type Step = (typeof STEPS)[number];

export const PROGRESS: Record<JobStatus, Step> = {
  QEBUL: 0,
  BAXIS: 1,
  QIYMETLENDIRME: 1,
  TESDIQ_GOZLEYIR: 2,
  TESDIQLENDI: 3,
  HISSE_GOZLEYIR: 3,
  TEMIRDE: 3,
  HAZIR: 4,
  ODENILDI: 5,
  TEHVIL_VERILDI: 5,
  BAGLANDI: 6,
  LEGV: 1,
};

/** The statuses on each step, in lifecycle order (LEGV is never on the board). */
export const STEP_STATUSES: Record<Step, JobStatus[]> = {
  0: ["QEBUL"],
  1: ["BAXIS", "QIYMETLENDIRME"],
  2: ["TESDIQ_GOZLEYIR"],
  3: ["TESDIQLENDI", "HISSE_GOZLEYIR", "TEMIRDE"],
  4: ["HAZIR"],
  5: ["ODENILDI", "TEHVIL_VERILDI"],
  6: ["BAGLANDI"],
};
