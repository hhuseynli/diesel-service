"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { DRAFT_RESTORE, type Draft } from "@/app/_ui/drafts";
import { Icon } from "@/app/_ui/Icon";

/**
 * Parts requests as free text (name, quantity, unit); the warehouse finds the codes. A
 * draft coming back makes room for all its rows first (plan 04d, D5).
 */
export function PartsRows() {
  const t = useTranslations("job");
  const [rows, setRows] = useState(1);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = first.current?.form;
    if (!form) return;
    const grow = (e: Event) => {
      const n = (e as CustomEvent<Draft>).detail.fields.partName?.length ?? 0;
      flushSync(() => setRows((r) => Math.max(r, n)));
    };
    form.addEventListener(DRAFT_RESTORE, grow);
    return () => form.removeEventListener(DRAFT_RESTORE, grow);
  }, []);
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="parts-row">
          <input
            ref={i === 0 ? first : undefined}
            className="input"
            name="partName"
            aria-label={t("part")}
          />
          <input
            className="input num"
            name="partQty"
            aria-label={t("qty")}
            inputMode="decimal"
            defaultValue="1"
          />
          <input className="input" name="partUnit" aria-label={t("unit")} />
        </div>
      ))}
      <button type="button" className="btn flush" onClick={() => setRows((n) => n + 1)}>
        <Icon name="plus" />
        {t("addPartRow")}
      </button>
    </>
  );
}
