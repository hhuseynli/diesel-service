"use server";

import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { redirect, unstable_rethrow } from "next/navigation";
import { vehicles } from "@/db/schema";
import { storeAttachment } from "@/lib/attachments";
import { NotSignedInError, type SessionUser } from "@/lib/auth";
import { getDeviceToken, withSessionActor } from "@/lib/auth/context";
import { safeReturnPath } from "@/lib/auth/return-path";
import { DbGuardError } from "@/lib/db/errors";
import type { Tx } from "@/lib/db/types";
import { isUuid } from "@/lib/db/uuid";
import { FileRejectedError } from "@/lib/files";
import {
  AssignmentChangedError,
  CheckNotesRequiredError,
  setServiceMechanics,
  assignMechanic,
  checkOdometer,
  ClientInputError,
  createClient,
  DispositionRequiredError,
  findByQrToken,
  FindingPhotoRequiredError,
  FindingRequiredError,
  handOver,
  INTAKE_SLOTS,
  intakeUsta,
  IntakePhotoReusedError,
  InvalidVoenError,
  ReasonRequiredError,
  UstaRequiredError,
  OdometerReasonRequiredError,
  OwnerQuestionRequiredError,
  qualityCheck,
  type ReceiveInput,
  recordRemovedPart,
  reprintSticker,
  saveFinding,
  sendToWarehouse,
  startWork,
  type Disposition,
} from "@/lib/intake";
import { cancelJob, ContractDecisionRequiredError, OpenJobExistsError } from "@/lib/jobs";
import { PermissionError, requirePermission } from "@/lib/permissions";
import { getDb } from "@/lib/db/client";
import { createVehicle, isValidVin, normalizeVin, recordPlate } from "@/lib/vehicles";
import { decoderChain, decodeSource } from "@/lib/vehicles/decode";
import { decodedVehicle, decodeVin, storeDecode } from "@/lib/vehicles/decodes";
import { receiveOntoBay } from "@/lib/workshop";

// Server actions for the formen's tablet (spec 01; plan 04). Each runs as the signed-in
// user (withSessionActor); a known refusal returns to the page as a translation key (?e=).
// The form's values are not sent back: the page keeps them as a draft on the tablet and
// puts them back after a refusal, a lock or a dropped connection (app/_ui/FormDraft).

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function errorKey(e: unknown): string {
  if (e instanceof PermissionError) return "notPermitted";
  if (e instanceof OwnerQuestionRequiredError) return "ownerQuestion";
  if (e instanceof ContractDecisionRequiredError) return "contractDecision";
  if (e instanceof OdometerReasonRequiredError) return "odometerReason";
  if (e instanceof OpenJobExistsError) return "openJob";
  if (e instanceof FileRejectedError) return "fileRejected";
  if (e instanceof IntakePhotoReusedError) return "photosReused";
  if (e instanceof InvalidVoenError) return "voenInvalid";
  if (e instanceof ReasonRequiredError) return "reasonRequired";
  if (e instanceof UstaRequiredError) return "chooseMechanic";
  if (e instanceof AssignmentChangedError) return "assignChanged";
  if (e instanceof FindingRequiredError) return "findingRequired";
  if (e instanceof FindingPhotoRequiredError) return "findingNeedsPhoto";
  if (e instanceof DispositionRequiredError) return "chooseDisposition";
  if (e instanceof CheckNotesRequiredError) return "qcNotesRequired";
  if (e instanceof DbGuardError) return "conditionsMissing";
  if (e instanceof ClientInputError) return "invalidInput";
  return "generic";
}

function withError(back: string, key: string): string {
  return `${back}${back.includes("?") ? "&" : "?"}e=${key}`;
}

/** A `back` URL from a form: only a path on the intake screen, never anywhere else. */
function intakeBack(form: FormData): string {
  const back = text(form, "back");
  return /^\/qebul\?[\w=&%.+-]*$/.test(back) ? back : "/qebul";
}

/**
 * The board with the job's card open (plan 04d, D7): every recording screen returns there,
 * and `ok` says what was saved, once, in the panel.
 */
function toPanel(jobId: string, ok: string, extra = ""): string {
  return `/isler?id=${jobId}&ok=${ok}${extra}`;
}

/** A job id from a form, as a path segment that cannot leave /is/. */
function jobIdOf(form: FormData): string {
  const id = text(form, "jobId");
  return isUuid(id) ? id : "";
}

/**
 * Runs fn as the signed-in user in one transaction. A redirect from inside fn rolls the
 * transaction back and is passed on; a known refusal goes back to `back` with its key.
 * A tablet that locked meanwhile goes to the PIN, which returns to `back` with the form's
 * draft (plan 04d, D5).
 */
async function act<T>(back: string, fn: (tx: Tx, user: SessionUser) => Promise<T>): Promise<T> {
  try {
    return await withSessionActor(fn);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof NotSignedInError) redirect(await signInAgain(back));
    const key = errorKey(e);
    if (key === "generic") console.error(e);
    redirect(withError(back, key));
  }
}

/** The PIN screen, told where to return, on a tablet; elsewhere the sign-in page. */
async function signInAgain(back: string): Promise<string> {
  if (!(await getDeviceToken())) return "/";
  const next = safeReturnPath(back);
  return next ? `/pin?next=${encodeURIComponent(next)}` : "/pin";
}

async function fileBytes(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size === 0) return null;
  return { bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type };
}

function dataUrlBytes(dataUrl: string) {
  const m = /^data:(image\/png);base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  return { bytes: new Uint8Array(Buffer.from(m[2]!, "base64")), mimeType: m[1]! };
}

/** Stores every file in `name`; the permission is checked before any byte is kept. */
async function storeFiles(tx: Tx, form: FormData, name: string): Promise<string[]> {
  const ids: string[] = [];
  for (const f of form.getAll(name)) {
    const file = await fileBytes(f);
    if (file) ids.push((await storeAttachment(tx, file)).id);
  }
  return ids;
}

/** A whole number of km, or NaN; an empty field is not 0. */
function kilometres(value: string): number {
  const digits = value.replace(/\s/g, "");
  return /^\d{1,9}$/.test(digits) ? Number(digits) : NaN;
}

// --- Intake wizard (spec 01, 3.2-3.5) --------------------------------------------------

export async function identifyByQr(form: FormData) {
  // The sticker holds a URL ending in the token, or the token itself.
  const token = text(form, "token").split("/").pop() ?? "";
  const found = await act("/qebul", (tx) => findByQrToken(tx, token));
  if (!found) redirect("/qebul?e=notFound");
  redirect(`/qebul?v=${found.vehicleId}${found.replaced ? "&rs=1" : ""}`);
}

export async function identifyByVin(form: FormData) {
  const vin = normalizeVin(text(form, "vin"));
  // The VIN tab stays open with what was typed; the page names what is wrong (B4).
  if (!isValidVin(vin)) {
    redirect(`/qebul?m=vin&vin=${encodeURIComponent(vin.slice(0, 40))}&e=invalidVin`);
  }
  const [v] = await act("/qebul", (tx) =>
    tx.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.vin, vin)),
  );
  if (!v) await decodeNewVin(vin);
  redirect(v ? `/qebul?v=${v.id}` : `/qebul?nv=${vin}`);
}

/**
 * A VIN not on record goes down the decoder chain before the new-vehicle form opens (plan
 * 04e, V1): each answer is kept once in `vin_decodes`, in a short transaction of its own,
 * and the form reads them from there. A provider that fails or takes over 3 s is skipped;
 * with none, the form is typed by hand as before. Nothing about a key or a URL is logged.
 */
async function decodeNewVin(vin: string): Promise<void> {
  try {
    await decodeVin(
      getDb(),
      vin,
      decoderChain(vin),
      (provider, raw) => withSessionActor((tx) => storeDecode(tx, vin, provider, raw)),
      {
        onError: (provider, e) =>
          console.warn(`VIN decode: ${provider} gave no answer (${(e as Error)?.name ?? "?"})`),
      },
    );
  } catch (e) {
    unstable_rethrow(e);
    console.warn(`VIN decode failed (${(e as Error)?.name ?? "?"})`);
  }
}

export async function createVehicleAction(form: FormData) {
  const vin = normalizeVin(text(form, "vin"));
  const plate = text(form, "plate");
  const { id, conflicts } = await act(`/qebul?nv=${encodeURIComponent(vin)}`, async (tx) => {
    const details = {
      make: text(form, "make") || undefined,
      model: text(form, "model") || undefined,
      year: Number(text(form, "year")) || undefined,
    };
    // The providers whose prefill the formen kept, "+MANUAL" if he changed any (plan 04e).
    const decoded = isValidVin(vin) ? await decodedVehicle(tx, vin, decoderChain(vin)) : null;
    return createVehicle(tx, {
      vin,
      ...details,
      engine: text(form, "engine") || undefined,
      decodeSource: decodeSource(decoded, details),
      plate: plate ? { display: plate, source: "INTAKE" } : undefined,
    });
  });
  // The VIN was just typed from the car (nw=1): recorded as NEW_VEHICLE at "Saxla".
  redirect(`/qebul?v=${id}&ok=1&nw=1${conflicts.length ? "&pc=1" : ""}`);
}

export async function changePlateAction(form: FormData) {
  const v = text(form, "v");
  const back = `/qebul?v=${encodeURIComponent(v)}&ok=1`;
  const result = await act(back, (tx) =>
    recordPlate(tx, { vehicleId: v, plateDisplay: text(form, "plate"), source: "INTAKE" }),
  );
  redirect(`${back}${result.conflicts.length ? "&pc=1" : ""}`);
}

export async function createClientAction(form: FormData) {
  const back = intakeBack(form);
  const id = await act(back, (tx) =>
    createClient(tx, {
      kind: text(form, "kind") === "HUQUQI" ? "HUQUQI" : "FIZIKI",
      name: text(form, "name"),
      voen: text(form, "voen"),
      phone: text(form, "phone"),
      email: text(form, "email"),
    }),
  );
  redirect(`${back}&c=${id}`);
}

/**
 * 3.2 "Davam et": the six photos and the odometer. A photo already uploaded on this intake
 * (back from step 4) is kept unless it was taken again; receiveVehicle checks at "Saxla"
 * that each is fresh, by this formen and unused (plan 04d, B2).
 */
export async function uploadIntakePhotos(form: FormData) {
  const back = intakeBack(form);
  const query = new URLSearchParams(back.split("?")[1]);
  const vehicleId = query.get("v") ?? "";
  const km = kilometres(text(form, "km"));
  const reason = text(form, "reason");
  const ids = await act(back, async (tx) => {
    await requirePermission(tx, "CREATE_JOB");
    // The odometer first: a refused reading should not cost six uploads.
    await checkOdometer(tx, vehicleId, { valueKm: km, reason });
    const out: string[] = [];
    for (const slot of INTAKE_SLOTS) {
      const file = await fileBytes(form.get(`photo_${slot}`));
      const kept = text(form, `kept_${slot}`);
      if (file) out.push((await storeAttachment(tx, file)).id);
      else if (isUuid(kept)) out.push(kept);
      else redirect(withError(back, "photosMissing"));
    }
    return out;
  });
  query.set("p", ids.join("."));
  query.set("km", String(km));
  if (reason) query.set("r", reason);
  else query.delete("r");
  query.delete("ph");
  redirect(`/qebul?${query}`);
}

export async function saveIntake(form: FormData) {
  const back = intakeBack(form);
  const params = new URLSearchParams(back.split("?")[1]);
  const photoIds = (params.get("p") ?? "").split(".");
  const signature = dataUrlBytes(text(form, "signature"));
  if (!signature) redirect(withError(back, "signatureMissing"));
  // The bay from the last step (plan 04d, D3): one tapped, or none ("Boksda yer yoxdur", or
  // the step skipped).
  const bayId = text(form, "bayId");
  const result = await act(back, async (tx, user) => {
    await requirePermission(tx, "CREATE_JOB");
    const sig = await storeAttachment(tx, signature);
    const input: ReceiveInput = {
      vehicleId: params.get("v")!,
      contragentId: params.get("c")!,
      formenId: user.userId,
      // Chosen on purpose, or "later" on purpose: never a silent default (B1).
      mechanicId: intakeUsta(text(form, "mechanicId")),
      complaints: text(form, "complaints"),
      ownerChanged: params.has("oc") ? params.get("oc") === "1" : undefined,
      contractDecision:
        (params.get("cd") as "SEPARATE_PAID" | "HOLD_FOR_MANAGEMENT" | null) ?? undefined,
      photos: Object.fromEntries(INTAKE_SLOTS.map((slot, i) => [slot, photoIds[i]!])) as Record<
        (typeof INTAKE_SLOTS)[number],
        string
      >,
      odometer: {
        valueKm: kilometres(params.get("km") ?? ""),
        reason: params.get("r") ?? undefined,
      },
      confirmation: {
        signerName: text(form, "signerName"),
        signerPhone: text(form, "signerPhone"),
        signatureAttachmentId: sig.id,
      },
      vinCheck: params.get("nw") === "1" ? "NEW_VEHICLE" : "LAST6_CONFIRMED",
    };
    // The job opens and the car goes on the bay in one transaction; a bay taken meanwhile
    // leaves the job open without one, and the board says so.
    return receiveOntoBay(tx, input, isUuid(bayId) ? bayId : null);
  });
  const flags = `${result.belowPrevious || result.aboveDailyLimit ? "&od=1" : ""}`;
  const sticker = result.newStickerToken ? `&st=${result.newStickerToken}` : "";
  const bay = result.bay === "taken" ? `&bt=${bayId}` : "";
  redirect(`/isler?yeni=${result.jobId}${flags}${sticker}${bay}`);
}

// --- Job card (spec 01, 3.6-3.7) -------------------------------------------------------

/**
 * 4.1 Tapıntı əlavə et: a finding (or a correction of one, with its reason), the planned
 * service and the parts it needs, in one transaction. The database marks them additional
 * once the estimate is with the client (0028).
 */
export async function saveFindingAction(form: FormData) {
  const jobId = jobIdOf(form);
  const findingId = text(form, "findingId");
  const back = `/is/${jobId}/tapinti${findingId ? `?duzelt=${encodeURIComponent(findingId)}` : ""}`;
  const qtys = form.getAll("partQty").map(String);
  const units = form.getAll("partUnit").map(String);
  await act(back, async (tx) => {
    await requirePermission(tx, "RECORD_INSPECTION");
    return saveFinding(tx, jobId, {
      mechanicId: text(form, "mechanicId"),
      description: text(form, "description"),
      attachmentIds: await storeFiles(tx, form, "files"),
      corrects: findingId ? { findingId, reason: text(form, "reason") } : undefined,
      service: {
        description: text(form, "service"),
        mechanicIds: form.getAll("serviceMechanicId").map(String).filter(isUuid),
      },
      parts: form.getAll("partName").map((name, i) => ({
        description: String(name),
        quantity: (qtys[i] ?? "1").trim().replace(",", ".") || "1",
        unitHint: units[i] ?? "",
      })),
    });
  });
  redirect(toPanel(jobId, findingId ? "findingFixed" : "finding"));
}

/**
 * The ustas on one service (plan 04b, U1); taking one off needs the reason. Refused if
 * another tablet changed them since the screen was drawn (plan 04d, D6).
 */
export async function serviceMechanicsAction(form: FormData) {
  const jobId = jobIdOf(form);
  const serviceId = text(form, "serviceId");
  if (!isUuid(serviceId)) redirect(`/isler?id=${jobId}`);
  const back = `/is/${jobId}/ustalar?s=${serviceId}`;
  const ids = form.getAll("mechanicId").map(String).filter(isUuid);
  const expected = form.getAll("expectedMechanicId").map(String).filter(isUuid);
  await act(back, (tx) => setServiceMechanics(tx, serviceId, ids, text(form, "reason"), expected));
  redirect(toPanel(jobId, "ustas"));
}

/** The job card's "Ustanı dəyiş": refused if another tablet changed the usta since (D6). */
export async function assignMechanicAction(form: FormData) {
  const jobId = jobIdOf(form);
  const expected = text(form, "expectedMechanicId");
  await act(`/is/${jobId}?mech=1`, (tx) =>
    assignMechanic(tx, jobId, text(form, "mechanicId"), isUuid(expected) ? expected : null),
  );
  redirect(`/is/${jobId}`);
}

export async function sendToWarehouseAction(form: FormData) {
  const jobId = jobIdOf(form);
  await act(`/is/${jobId}`, (tx) => sendToWarehouse(tx, jobId));
  redirect("/isler");
}

export async function startWorkAction(form: FormData) {
  const jobId = jobIdOf(form);
  await act(`/is/${jobId}`, (tx) => startWork(tx, jobId));
  redirect(`/is/${jobId}`);
}

/** 5.2 Köhnə hissə: the old part's photo, who replaced it and what happens to it (R7). */
export async function removedPartAction(form: FormData) {
  const jobId = jobIdOf(form);
  const back = `/is/${jobId}/kohne`;
  await act(back, async (tx) => {
    await requirePermission(tx, "RECORD_INSPECTION");
    // Neither the part nor its fate is preselected (C5): an empty answer is asked again.
    const part = text(form, "part");
    const description = part === "other" ? text(form, "otherPart") : part;
    if (!description) redirect(withError(back, part === "other" ? "otherPartName" : "choosePart"));
    const photo = await fileBytes(form.get("photo"));
    if (!photo) redirect(withError(back, "photosMissing"));
    const { id } = await storeAttachment(tx, photo);
    return recordRemovedPart(tx, jobId, {
      description,
      photoId: id,
      disposition: text(form, "disposition") as Disposition,
      mechanicId: text(form, "mechanicId") || undefined,
    });
  });
  redirect(toPanel(jobId, "removedPart"));
}

/**
 * 5.3 Keyfiyyət yoxlaması: "Uğurlu: Hazır et" or "Uğursuz: təmirdə qalsın". A failed
 * check says what failed (plan 04d, D9); the dashboard photo is required either way, until
 * the client decides otherwise (an open question).
 */
export async function qualityCheckAction(form: FormData) {
  const jobId = jobIdOf(form);
  const back = `/is/${jobId}/yoxlama`;
  const passed = await act(back, async (tx) => {
    await requirePermission(tx, "RECORD_INSPECTION");
    const photo = await fileBytes(form.get("dashboard"));
    if (!photo) redirect(withError(back, "qcPhotoMissing"));
    const { id } = await storeAttachment(tx, photo);
    const items = Object.fromEntries(form.getAll("items").map((i) => [String(i), true]));
    return qualityCheck(tx, jobId, {
      items,
      dashboardPhotoId: id,
      mechanicId: text(form, "mechanicId") || undefined,
      notes: text(form, "notes"),
      failed: text(form, "result") === "fail",
    });
  });
  redirect(toPanel(jobId, passed ? "qcPassed" : "qcFailed"));
}

/** 6.1 Təhvil-Təslim: the act is numbered and signed by the person collecting the car. */
export async function handOverAction(form: FormData) {
  const jobId = jobIdOf(form);
  const back = `/is/${jobId}/tehvil`;
  const signature = dataUrlBytes(text(form, "signature"));
  if (!signature) redirect(withError(back, "signatureMissing"));
  const { number } = await act(back, async (tx) => {
    await requirePermission(tx, "RECORD_INSPECTION");
    const sig = await storeAttachment(tx, signature);
    return handOver(tx, jobId, {
      signerName: text(form, "signerName"),
      signerPhone: text(form, "signerPhone"),
      signatureAttachmentId: sig.id,
    });
  });
  redirect(toPanel(jobId, "handedOver", `&akt=${encodeURIComponent(number)}`));
}

/**
 * 6.3 Ləğv et (spec 01, 6): the formen while in QEBUL, management after; the reason is the
 * chosen one and the details, in Azerbaijani as the formen saw them.
 */
export async function cancelJobAction(form: FormData) {
  const jobId = jobIdOf(form);
  const t = await getTranslations("job.reasons");
  const kind = text(form, "reasonKind");
  const details = text(form, "details");
  const label = ["refused", "wrongCar", "other"].includes(kind) ? t(kind) : "";
  const reason = [kind === "other" ? "" : label, details].filter(Boolean).join(": ");
  if (!reason) redirect(`/is/${jobId}?legv=1&e=reasonRequired`);
  await act(`/is/${jobId}?legv=1`, (tx) => cancelJob(tx, jobId, reason));
  redirect(`/is/${jobId}`);
}

/** A screen to return to: a job's panel or card, or an intake step, never another site. */
function screenBack(form: FormData): string {
  const back = text(form, "back");
  if (/^\/is\/[0-9a-f-]{36}$/.test(back)) return back;
  if (/^\/isler\?id=[0-9a-f-]{36}$/.test(back)) return back;
  return /^\/qebul\?[\w=&%.+-]*$/.test(back) ? back : "/isler";
}

/** Reprint from the job card or from the VIN check at intake (3.2: a lost sticker). */
export async function reprintStickerAction(form: FormData) {
  const back = screenBack(form);
  const vehicleId = text(form, "vehicleId");
  const self = `/stiker/yeni?v=${encodeURIComponent(vehicleId)}&back=${encodeURIComponent(back)}`;
  const token = await act(self, (tx) => reprintSticker(tx, vehicleId, text(form, "reason")));
  redirect(`/stiker/${token}?back=${encodeURIComponent(back)}`);
}
