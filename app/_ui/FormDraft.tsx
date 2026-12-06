"use client";

import { useSearchParams } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  captureForm,
  draftKey,
  DraftUser,
  dropDraft,
  fillForm,
  readDraft,
  writeDraft,
  type Draft,
} from "./drafts";
import { Icon } from "./Icon";

/**
 * Keeps the form it sits in as a draft on this tablet (plan 04d, D5): every change is
 * saved, and "Saxla" marks it sent. The values go back in when the server refuses (the
 * page returns with `?e=`), when the tablet locked before the save, or when the connection
 * dropped; a draft sent and answered without a refusal was saved, and is forgotten.
 * `name` tells the forms of one screen apart (and one car's intake from another's).
 */
export function FormDraft({ name }: { name: string }) {
  const t = useTranslations("ui.draft");
  const user = useContext(DraftUser);
  const refusal = useSearchParams().get("e");
  const marker = useRef<HTMLSpanElement>(null);
  const latest = useRef<Draft | null>(null);
  const sent = useRef(false);
  const resetDue = useRef(false);
  const [restored, setRestored] = useState(false);

  const formOf = () => marker.current?.closest("form") ?? null;

  /** The last values back into the form, kept as unsent input. */
  const putBack = () => {
    const form = formOf();
    const draft = latest.current;
    if (!form || !draft) return;
    sent.current = false;
    fillForm(form, draft);
    latest.current = { ...draft, pending: false };
    void writeDraft(latest.current);
    setRestored(true);
  };

  useEffect(() => {
    const form = formOf();
    if (!form || !user) return;
    const path = location.pathname;
    const key = draftKey(user, path, name);
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const keep = (pending: boolean) => {
      latest.current = { key, user, path, pending, savedAt: Date.now(), ...captureForm(form) };
      return writeDraft(latest.current);
    };
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void keep(false), 300);
    };
    const submitted = () => {
      clearTimeout(timer);
      sent.current = true;
      resetDue.current = true;
      void keep(true);
    };
    // React empties a form once its action is done. If the page is still here with a
    // refusal, the values go back in; after a save the next screen has replaced it.
    const emptied = () => {
      if (!resetDue.current) return;
      resetDue.current = false;
      setTimeout(() => {
        if (form.isConnected && new URLSearchParams(location.search).has("e")) putBack();
      }, 0);
    };

    void readDraft(key).then((draft) => {
      if (!live || !draft) return;
      const refused = new URLSearchParams(location.search).has("e");
      if (draft.pending && !refused) return void dropDraft(key);
      latest.current = draft;
      putBack();
    });

    form.addEventListener("input", changed);
    form.addEventListener("change", changed);
    form.addEventListener("submit", submitted);
    form.addEventListener("reset", emptied);
    return () => {
      live = false;
      clearTimeout(timer);
      // Sent, and the next screen is another one: saved. (A lock goes to the PIN, which
      // hands the draft back; a dropped connection stays here, on the error screen.)
      if (sent.current) {
        setTimeout(() => {
          const now = location.pathname;
          if (now !== path && !now.startsWith("/pin")) void dropDraft(key);
        }, 0);
      }
      form.removeEventListener("input", changed);
      form.removeEventListener("change", changed);
      form.removeEventListener("submit", submitted);
      form.removeEventListener("reset", emptied);
    };
    // `putBack` reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, name]);

  // A refusal that arrives after React emptied the form (the address changes last).
  useEffect(() => {
    if (refusal && sent.current) putBack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusal]);

  const discard = async () => {
    const draft = latest.current;
    if (draft) await dropDraft(draft.key);
    location.reload();
  };

  return (
    <>
      <span ref={marker} hidden />
      {restored && (
        <p className="draft-note" role="status" data-testid="draft-restored">
          <Icon name="history" size={18} />
          <span>{t("restored")}</span>
          <button type="button" className="link-btn" onClick={() => void discard()}>
            {t("discard")}
          </button>
        </p>
      )}
    </>
  );
}
