"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import { storeAttachment } from "@/lib/attachments";
import { NotSignedInError } from "@/lib/auth";
import { withSessionActor } from "@/lib/auth/context";
import { DbGuardError } from "@/lib/db/errors";
import type { Tx } from "@/lib/db/types";
import { isUuid } from "@/lib/db/uuid";
import { ClientInputError } from "@/lib/intake";
import {
  isMonth,
  PAY_KINDS,
  PaySchemeDateError,
  setPayScheme,
  setServiceSplit,
  type PayKind,
} from "@/lib/payroll";
import { FileRejectedError } from "@/lib/files";
import { PermissionError, requirePermission } from "@/lib/permissions";
import { commonsClient } from "@/lib/vehicles/commons";
import { ModelImageInputError, retireModelImage, setModelImage } from "@/lib/vehicles/model-images";

// Server actions for management's office screens: pay (plan 04b) and model pictures (plans
// 04e, 04f). Each runs as the signed-in user;
// a known refusal returns to the page as a translation key (?e=).

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function errorKey(e: unknown): string {
  if (e instanceof PermissionError) return "notPermitted";
  if (e instanceof PaySchemeDateError) return "payDate";
  if (e instanceof FileRejectedError) return "fileRejected";
  if (e instanceof ModelImageInputError) return "invalidInput";
  if (e instanceof ClientInputError) return "invalidInput";
  // The database's own refusals (not a mechanic, a race on the same day): the input.
  if (e instanceof DbGuardError) return "invalidInput";
  return "generic";
}

async function act(back: string, fn: (tx: Tx) => Promise<unknown>): Promise<void> {
  try {
    await withSessionActor(fn);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof NotSignedInError) redirect("/");
    const key = errorKey(e);
    if (key === "generic") console.error(e);
    redirect(`${back}${back.includes("?") ? "&" : "?"}e=${key}`);
  }
}

/** A month from a form, YYYY-MM, for the page to return to. */
const monthOf = (form: FormData) => {
  const month = text(form, "month");
  return isMonth(month) ? month : "";
};

export async function payScheme(form: FormData) {
  const userId = text(form, "userId");
  const back = `/idare/ustalar${monthOf(form) ? `?ay=${monthOf(form)}` : ""}`;
  if (!isUuid(userId)) redirect(back);
  const kind = text(form, "kind") as PayKind;
  await act(`${back}${back.includes("?") ? "&" : "?"}usta=${userId}`, (tx) =>
    setPayScheme(tx, userId, {
      kind: PAY_KINDS.includes(kind) ? kind : "SALARY",
      monthlySalary: text(form, "salary").replace(/\s/g, "").replace(",", "."),
      commissionRate: text(form, "rate").replace(",", "."),
      effectiveFrom: text(form, "effectiveFrom"),
    }),
  );
  redirect(back);
}

/** Shares per usta in percent; "Bərabər böl" (equal=1) clears them. */
export async function serviceSplit(form: FormData) {
  const serviceId = text(form, "serviceId");
  if (!isUuid(serviceId)) redirect("/idare/bolgu");
  const equal = text(form, "equal") === "1";
  const shares: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (key.startsWith("share:")) shares[key.slice(6)] = String(value).trim().replace(",", ".");
  }
  await act(`/idare/bolgu?s=${serviceId}`, (tx) =>
    setServiceSplit(tx, serviceId, equal ? null : shares),
  );
  redirect("/idare/bolgu");
}

// --- Model pictures (plan 04e, V2) -------------------------------------------------------

/** A year from a form, or null when left empty; anything else is refused by lib. */
function yearOf(form: FormData, name: string): number | null {
  const value = text(form, name);
  return value === "" ? null : /^\d{4}$/.test(value) ? Number(value) : NaN;
}

/**
 * Uploads a model's picture, replacing the active one for the same make, model and years.
 * The permission is checked before any byte is kept.
 */
export async function modelImage(form: FormData) {
  const back = "/idare/sekiller";
  const file = form.get("photo");
  await act(back, async (tx) => {
    await requirePermission(tx, "SET_MODEL_IMAGES");
    if (!(file instanceof File) || file.size === 0) {
      throw new FileRejectedError("No picture was chosen");
    }
    const { id } = await storeAttachment(tx, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: file.type,
    });
    await setModelImage(tx, {
      make: text(form, "make"),
      model: text(form, "model"),
      yearFrom: yearOf(form, "yearFrom"),
      yearTo: yearOf(form, "yearTo"),
      attachmentId: id,
    });
  });
  redirect(`${back}?ok=saved`);
}

/** Takes a picture down (made inactive, never deleted). */
export async function retireModelImageAction(form: FormData) {
  const id = text(form, "id");
  const back = "/idare/sekiller";
  if (!isUuid(id)) redirect(back);
  await act(back, (tx) => retireModelImage(tx, id));
  redirect(`${back}?ok=retired`);
}

/**
 * Stores the Wikimedia Commons photo management picked as the model's picture, with its
 * credit (plan 04f, M2). Only the file's title comes from the form: its licence, credit and
 * download link are asked of Commons again here, and no transaction waits on the network.
 */
export async function pickCommonsPhoto(form: FormData) {
  const back = "/idare/sekiller";
  const commons = commonsClient();
  if (!commons) redirect(back);
  await act(back, (tx) => requirePermission(tx, "SET_MODEL_IMAGES"));
  let picked;
  try {
    const photo = await commons.file(text(form, "title"));
    if (!photo) throw new Error("The file is gone or no longer free");
    picked = { photo, file: await commons.download(photo) };
  } catch (e) {
    console.error(e);
    redirect(`${back}?e=commonsFailed`);
  }
  const { photo, file } = picked;
  await act(back, async (tx) => {
    const { id } = await storeAttachment(tx, file);
    await setModelImage(tx, {
      make: text(form, "make"),
      model: text(form, "model"),
      yearFrom: yearOf(form, "yearFrom"),
      yearTo: yearOf(form, "yearTo"),
      attachmentId: id,
      credit: {
        author: photo.author,
        authorUrl: photo.authorUrl,
        licence: photo.licence,
        licenceUrl: photo.licenceUrl,
        sourceUrl: photo.sourceUrl,
      },
    });
  });
  redirect(`${back}?ok=saved`);
}
