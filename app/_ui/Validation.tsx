"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isField = (el: EventTarget | null): el is Field =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement;

/**
 * The browser's own messages for `required` and other field checks are in its language,
 * not the screen's (plan 04d, D10). Each check that fails gets its Azerbaijani message
 * instead, and loses it as soon as the field changes. Once in the root layout.
 */
export function ValidationMessages() {
  const t = useTranslations("validation");
  useEffect(() => {
    const message = (el: Field): string => {
      const v = el.validity;
      if (v.valueMissing) {
        // A screen may say more than "fill this in": what is missing, and why (D9).
        if (el.dataset.missing) return el.dataset.missing;
        if (el.type === "file") return t("photo");
        if (el.type === "radio") return t("choose");
        if (el.type === "checkbox") return t("tick");
        return t("fill");
      }
      if (v.typeMismatch && el.type === "email") return t("email");
      if (v.badInput) return t("number");
      if (v.rangeUnderflow || v.rangeOverflow || v.stepMismatch) return t("range");
      return t("format");
    };
    const invalid = (e: Event) => {
      if (!isField(e.target)) return;
      e.target.setCustomValidity("");
      e.target.setCustomValidity(message(e.target));
    };
    const changed = (e: Event) => {
      const el = e.target;
      if (!isField(el)) return;
      // A radio group is answered by any of its radios.
      const group =
        el instanceof HTMLInputElement && el.type === "radio" && el.form
          ? Array.from(el.form.elements).filter(
              (x): x is HTMLInputElement => x instanceof HTMLInputElement && x.name === el.name,
            )
          : [el];
      for (const x of group) x.setCustomValidity("");
    };
    document.addEventListener("invalid", invalid, true);
    document.addEventListener("input", changed, true);
    document.addEventListener("change", changed, true);
    return () => {
      document.removeEventListener("invalid", invalid, true);
      document.removeEventListener("input", changed, true);
      document.removeEventListener("change", changed, true);
    };
  }, [t]);
  return null;
}
