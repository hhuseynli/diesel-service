"use client";

import { createContext } from "react";

// What the formen typed, chose and photographed on a form, kept on this tablet until the
// server has it (plan 04d, D5). A refusal, an idle lock or a dropped connection brings it
// back. Kept in IndexedDB, which holds photos as files, and keyed by the person signed in:
// another person on the same tablet never sees it. Nothing here goes to the server.

/** The person signed in on this tablet, for the drafts' keys (set by the tablet layout). */
export const DraftUser = createContext<string | null>(null);

export interface Draft {
  key: string;
  user: string;
  /** The screen's path, without the query: `/is/<job>/tapinti`, `/qebul`. */
  path: string;
  /** Text and choices by field name, in the order the fields appear. */
  fields: Record<string, string[]>;
  files: Record<string, File[]>;
  /** Sent and not yet answered: a refusal brings it back; a page without one means saved. */
  pending: boolean;
  /** This tablet's clock, only to forget old drafts on this tablet. */
  savedAt: number;
}

/** A shift: a draft older than this is forgotten. */
const KEEP_MS = 8 * 60 * 60 * 1000;
const DB_NAME = "ds-drafts";
const STORE = "drafts";

export const draftKey = (user: string, path: string, form: string) => `${user}|${path}|${form}`;

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // No storage (private window, quota): the form still works, only without a draft.
    return undefined;
  }
}

export async function readDraft(key: string): Promise<Draft | null> {
  const draft = await run<Draft>("readonly", (s) => s.get(key));
  if (!draft) return null;
  if (Date.now() - draft.savedAt > KEEP_MS) {
    await dropDraft(key);
    return null;
  }
  return draft;
}

export async function writeDraft(draft: Draft): Promise<void> {
  await run("readwrite", (s) => s.put(draft));
}

export async function dropDraft(key: string): Promise<void> {
  await run("readwrite", (s) => s.delete(key));
}

/**
 * A save on `path` never arrived (the connection dropped, the tablet locked): its drafts
 * are unsaved input again, to be put back when the screen opens. Old drafts go meanwhile.
 */
export async function releasePending(path: string): Promise<void> {
  await run("readwrite", (s) => {
    const req = s.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const draft = cursor.value as Draft;
      if (Date.now() - draft.savedAt > KEEP_MS) cursor.delete();
      else if (draft.path === path && draft.pending) cursor.update({ ...draft, pending: false });
      cursor.continue();
    };
  });
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Fields the formen fills in; hidden ones carry the screen's own state and are left alone. */
function fieldsOf(form: HTMLFormElement): Field[] {
  return Array.from(form.elements).filter(
    (el): el is Field =>
      (el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement) &&
      el.name !== "" &&
      !el.disabled &&
      !["hidden", "submit", "button", "reset", "image", "password"].includes(el.type) &&
      el.dataset.draft !== "off",
  );
}

export function captureForm(form: HTMLFormElement): Pick<Draft, "fields" | "files"> {
  const fields: Record<string, string[]> = {};
  const files: Record<string, File[]> = {};
  for (const el of fieldsOf(form)) {
    if (el instanceof HTMLInputElement && el.type === "file") {
      files[el.name] = [...(files[el.name] ?? []), ...Array.from(el.files ?? [])];
    } else if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) {
      // The name is recorded even with nothing ticked: "none" is an answer too.
      fields[el.name] ??= [];
      if (el.checked) fields[el.name]!.push(el.value);
    } else {
      fields[el.name] = [...(fields[el.name] ?? []), el.value];
    }
  }
  return { fields, files };
}

/** Sets a value the way typing would, so React's own state follows (controlled fields). */
function setValue(el: Field, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
  );
}

/** Event a form's growing lists listen to, to make room before the values go back in. */
export const DRAFT_RESTORE = "draftrestore";

export function fillForm(form: HTMLFormElement, draft: Pick<Draft, "fields" | "files">) {
  form.dispatchEvent(new CustomEvent(DRAFT_RESTORE, { detail: draft }));
  const seen: Record<string, number> = {};
  const files = Object.fromEntries(Object.entries(draft.files).map(([k, v]) => [k, [...v]]));
  for (const el of fieldsOf(form)) {
    if (el instanceof HTMLInputElement && el.type === "file") {
      const left = files[el.name];
      if (!left?.length || (el.files?.length ?? 0) > 0) continue;
      const box = new DataTransfer();
      for (const f of left.splice(0, el.multiple ? left.length : 1)) box.items.add(f);
      el.files = box.files;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) {
      const values = draft.fields[el.name];
      if (!values) continue;
      const want = values.includes(el.value);
      // A click, so anything listening (a checklist's count) follows.
      if (el.checked !== want) {
        if (want || el.type === "checkbox") el.click();
        else el.checked = false;
      }
    } else {
      const values = draft.fields[el.name];
      const i = seen[el.name] ?? 0;
      seen[el.name] = i + 1;
      if (values && i < values.length && el.value !== values[i]) setValue(el, values[i]!);
    }
  }
}
