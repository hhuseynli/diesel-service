"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";

/**
 * A reason, asked inline (never a modal): the panel's footer and the bay map's list use it.
 * Quick reasons, when given, fill the text, which stays editable and required (plan 04d,
 * W3: taking a car off a bay). "Geri" writes nothing.
 */
export function ReasonForm({
  title,
  hint,
  quick,
  className = "pd-reason",
  onCancel,
  onConfirm,
}: {
  title: string;
  hint?: string;
  quick?: string[];
  className?: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("panel.reason");
  const [reason, setReason] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => ref.current?.focus(), []);
  return (
    <form
      className={className}
      data-testid="reason-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onConfirm(reason.trim());
      }}
    >
      <label htmlFor={`${id}-text`} className="pd-reason-title">
        {title}
      </label>
      {quick && quick.length > 0 && (
        <div className="pd-quick" role="group" aria-label={t("quick")}>
          {quick.map((q) => (
            <button
              key={q}
              type="button"
              className="chip sm"
              aria-pressed={reason === q}
              onClick={() => {
                setReason(q);
                ref.current?.focus();
              }}
            >
              {q}
            </button>
          ))}
        </div>
      )}
      <textarea
        id={`${id}-text`}
        ref={ref}
        className="textarea"
        rows={2}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-describedby={`${id}-hint`}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <span id={`${id}-hint`} className="muted small">
        {hint ?? t("hint")}
      </span>
      <div className="btn-row">
        <button type="button" className="btn neutral sm" onClick={onCancel}>
          {t("back")}
        </button>
        <button type="submit" className="btn primary sm" disabled={!reason.trim()}>
          {t("confirm")}
        </button>
      </div>
    </form>
  );
}
