import type { Bay, BoardData, JobPanel, PanelCard } from "@/lib/intake/panel";
import { laneThresholds, type LaneThresholds } from "@/lib/jobs/board";
import type { JobStatus } from "@/lib/jobs/types";

// Worst-case board data for development only (plan 04c, K13; Emil Kowalski's break-ui):
// plausible values that break layouts, mixed across the first rows. Fictional people,
// companies and cars; never shown in production. `?data=worst` on /isler.

export const WORST_MECHANICS = [
  { id: "00000000-0000-4000-8000-000000000a01", name: "Vuqar" },
  { id: "00000000-0000-4000-8000-000000000a02", name: "Rustəm" },
  { id: "00000000-0000-4000-8000-000000000a03", name: "Natiq" },
  { id: "00000000-0000-4000-8000-000000000a04", name: "İsmayıl" },
  { id: "00000000-0000-4000-8000-000000000a05", name: "Sabir" },
  { id: "00000000-0000-4000-8000-000000000a06", name: "Fərhad" },
  { id: "00000000-0000-4000-8000-000000000a07", name: "Şəhriyar Ağayev-Qüdrətli" },
];

// The owner's fleet (PRODUCT.md), mostly light and medium trucks, with the workshop's own
// spellings ("Ateko", "H45", "R200", "Larguse") and the longest names it writes.
const CARS: [string | null, string | null, number | null][] = [
  ["Isuzu", "NPR75 L-Series Long Wheelbase", 2019],
  ["Hyundai", "HD78", 2016],
  ["Mercedes-Benz", "Sprinter 516 CDI", 2019],
  ["Isuzu", "NQR90", 2018],
  ["Mitsubishi", "Canter FE85DG", 2015],
  ["Mercedes-Benz", "Ateko 1218", 2008],
  ["Hyundai", "H45", 2014],
  ["Ford", "Transit Custom", 2017],
  ["Mercedes-Benz", "Aksur 1840", 2006],
  [null, null, null],
  ["Hyundai", "EX8", 2022],
  ["Isuzu", "NMR85", 2020],
  ["Hyundai", "H100", 2012],
  ["Hyundai", "County", 2011],
  ["Mitsubishi", "R200", 2017],
  ["Toyota", "Land Cruiser Prado", 2021],
  ["Lada", "Larguse", 2020],
  ["Infiniti", "FX37", 2012],
];

const CLIENTS = [
  "Azərbaycan Dəmir Yolları Logistika və Nəqliyyat Xidmətləri QSC",
  "Azər Logistika MMC",
  "Gülşən Ömərova",
  "Əli Çələbiyev",
  "Şirvan Tikinti-Quraşdırma və Ticarət MMC",
  "Jo",
];

/** The placeholder lane thresholds of migration 0039 (plan 04d, D4). */
export const WORST_THRESHOLDS: LaneThresholds = laneThresholds(
  { intake: [2, 4], waiting: [24, 72], work: [8, 24], ready: [2, 8] },
  { amberHours: 24, redHours: 48 },
);

// Long waiting reasons and a failed check's notes (plan 04d, D9).
const PARTS_REASONS = [
  "Arxa əyləc kolodkası anbarda yoxdur, Bakıdan sifariş edilib, sabah gələcək",
  "Sinxronizator dəsti",
];
const QC_NOTES = "ABS lampası yanır, test sürüşündə sağa çəkir; yenidən yoxlanılmalı";

const PLATES = ["10-AB-123", "90-CD-456", "77-XY-909", "99-ZZ-001", "01-KM-771", "10-XX-555"];

// Per step: how many cars, and their statuses in turn. Təmir gets 16 (a long column).
const LAYOUT: [JobStatus[], number][] = [
  [["QEBUL"], 5],
  [["BAXIS", "QIYMETLENDIRME"], 6],
  [["TESDIQ_GOZLEYIR"], 7],
  [["TEMIRDE", "HISSE_GOZLEYIR", "TESDIQLENDI", "TEMIRDE"], 16],
  [["HAZIR"], 9],
  [["TEHVIL_VERILDI", "ODENILDI"], 5],
  [["BAGLANDI"], 18],
];

function vin(n: number): string {
  const tail = String(100000 + n * 7919).slice(-6);
  return `WDB9634031L4F${tail}`.slice(0, 17);
}

export function worstCase(): BoardData {
  const cards: PanelCard[] = [];
  let n = 0;
  for (const [statuses, count] of LAYOUT) {
    for (let i = 0; i < count; i++, n++) {
      const status = statuses[i % statuses.length]!;
      const [make, model, year] = CARS[n % CARS.length]!;
      // Row 1 of each column carries a different break: no plate, a shared plate, a long name.
      const plate = n % 11 === 3 ? null : n % 9 === 1 ? "10-AB-123" : PLATES[n % PLATES.length]!;
      const mechanic =
        n % 7 === 2 ? null : WORST_MECHANICS[n % 5 === 0 ? 0 : n % WORST_MECHANICS.length]!.name;
      const minutes =
        status === "TESDIQ_GOZLEYIR" && i === 0
          ? 3 * 24 * 60 + 17
          : status === "HISSE_GOZLEYIR" && i === 1
            ? 50 * 60
            : [4, 25, 75, 135, 26 * 60, 49 * 60, 9][n % 7]!;
      cards.push({
        id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        number: `IS-2026-${String(1200 + n).padStart(6, "0")}`,
        status,
        vin: vin(n),
        plate,
        make,
        model,
        year,
        client: CLIENTS[n % CLIENTS.length]!,
        mechanic,
        findings: status === "QEBUL" && i % 2 === 0 ? 0 : 1 + (n % 4),
        held: n % 13 === 6,
        checked: status === "HAZIR" && i % 3 !== 2,
        carReleased: status === "TEHVIL_VERILDI" || status === "BAGLANDI",
        bay:
          n % 5 === 1 && !["TEHVIL_VERILDI", "BAGLANDI"].includes(status)
            ? `L${(n % 4) + 1}`
            : null,
        since: new Date(Date.UTC(2026, 11, 6, 6, n)).toISOString(),
        minutesInStatus: minutes,
        statusReason: status === "HISSE_GOZLEYIR" ? PARTS_REASONS[i % PARTS_REASONS.length]! : null,
        qcFailed: status === "TEMIRDE" && i % 4 === 0,
        qcNotes: status === "TEMIRDE" && i % 4 === 0 ? QC_NOTES : null,
      });
    }
  }
  const onBay = cards.filter((c) => c.bay);
  const bays: Bay[] = [
    ...[1, 2, 3, 4].map((i) => ({
      id: `00000000-0000-4000-8000-0000000b000${i}`,
      code: `L${i}`,
      name: `Lift ${i}`,
      kind: "LIFT" as const,
      col: i,
      row: 1,
      colSpan: 1,
      rowSpan: 1,
      jobId: onBay.find((c) => c.bay === `L${i}`)?.id ?? null,
    })),
    {
      id: "00000000-0000-4000-8000-0000000b0005",
      code: "B1",
      name: "Yük maşınları boksu",
      kind: "BAY",
      col: 1,
      row: 2,
      colSpan: 2,
      rowSpan: 1,
      jobId: null,
    },
    {
      id: "00000000-0000-4000-8000-0000000b0006",
      code: "B2",
      name: "Boya-qaynaq boksu",
      kind: "BAY",
      col: 3,
      row: 2,
      colSpan: 2,
      rowSpan: 1,
      jobId: null,
    },
  ];
  return { cards, bays, thresholds: WORST_THRESHOLDS };
}

// A grey square stands in for a photo, so ten of them render without files.
const PHOTO =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#dce3ec"/></svg>',
  );

/** The detail panel for a fixture card: ten photos on one finding, none on another. */
export function worstPanel(card: PanelCard): JobPanel {
  return {
    id: card.id,
    vehicleId: card.id,
    number: card.number,
    status: card.status,
    vin: card.vin,
    plate: card.plate,
    vehicle: [card.make, card.model].filter(Boolean).join(" "),
    year: card.year,
    client: { name: card.client, phone: "+994 50 123 45 67", kind: "HUQUQI" },
    mechanic: card.mechanic ? { id: WORST_MECHANICS[0]!.id, name: card.mechanic } : null,
    complaints:
      "Soyuq işə düşmür, səhərlər mühərrik titrəyir; sürət qutusundan səs gəlir, xüsusilə 3-cü ötürücüdə.",
    km: 177732,
    frontPhotoId: PHOTO,
    bay: null,
    held: card.held,
    checked: card.checked,
    failedCheck: card.qcFailed
      ? { notes: card.qcNotes, at: card.since, usta: WORST_MECHANICS[6]!.name }
      : null,
    events: [
      { to: "QEBUL", at: "2026-12-04T05:40:00Z", by: "Fuad", reason: null },
      { to: card.status, at: card.since, by: "Fuad", reason: card.statusReason },
    ],
    findings: [
      {
        id: "f1",
        description: "Yanacaq filtri tutulub, forsunkalarda çöküntü var",
        mechanic: "Vuqar",
        photoIds: Array.from({ length: 10 }, () => PHOTO),
      },
      {
        id: "f2",
        description: "Ön sol amortizator yağ buraxır",
        mechanic: "Şəhriyar Ağayev-Qüdrətli",
        photoIds: [],
      },
    ],
    services: [
      {
        id: "s1",
        description: "Forsunkaların təmizlənməsi",
        ustas: [WORST_MECHANICS[0]!, WORST_MECHANICS[4]!],
      },
      { id: "s2", description: "Amortizatorun dəyişdirilməsi", ustas: [WORST_MECHANICS[5]!] },
    ],
    parts: [
      { id: "p1", description: "Yanacaq filtri", quantity: "1", unit: "ədəd", status: "MATCHED" },
      { id: "p2", description: "Amortizator, ön sol", quantity: "1", unit: "ədəd", status: "NEW" },
    ],
  };
}
