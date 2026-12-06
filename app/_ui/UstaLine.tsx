"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { followFinder } from "@/lib/jobs/ustas";
import { DRAFT_RESTORE } from "./drafts";
import { Icon } from "./Icon";

/** The finding form's finder tells its service line who found it (plan 04d, C3). */
export const FINDER_PICKED = "finderpicked";

/**
 * A record's usta as one line, "Usta: Vüqar · Dəyiş" (plan 04d, D1): the job's lead is the
 * default, and the chips open only when the formen taps "Dəyiş". With nothing chosen (the
 * job has no lead yet) the chips are open from the start. The inputs are the form's own,
 * so a draft keeps them (D5) and the server reads them as before; every record still names
 * its usta (R3).
 *
 * `role` "finder" announces each choice to the form; "service" follows it until the formen
 * changes the service's ustas himself, so the service never takes an usta other than the
 * one shown (C3).
 */
export function UstaLine({
  staff,
  selected,
  name = "mechanicId",
  multiple = false,
  label,
  line,
  role,
  testId,
}: {
  staff: { id: string; name: string }[];
  /** The default: the lead, the finding's own usta, or nobody. */
  selected: string[];
  name?: string;
  multiple?: boolean;
  /** The chips' group name, read aloud and shown above them. */
  label: string;
  /** How the line reads: "Usta: …", "Tapan: …", "Bu işi … görəcək". */
  line: "record" | "finder" | "service";
  role?: "finder" | "service";
  testId?: string;
}) {
  const t = useTranslations("job.usta");
  const box = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<string[]>(selected);
  const defaults = useRef(selected);
  const [open, setOpen] = useState(selected.length === 0 && line !== "service");
  // The service's ustas were changed by hand: they no longer follow the finder.
  const byHand = useRef(false);
  // Who found it, for a service line with nothing ticked (the server's default too).
  const [finder, setFinder] = useState<string | null>(null);

  const inputs = () =>
    Array.from(box.current?.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`) ?? []);
  const read = () =>
    inputs()
      .filter((i) => i.checked)
      .map((i) => i.value);

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    // React empties the form after its action, and a draft may then fill it again: the
    // defaults follow each other again, until the draft says otherwise.
    const reset = () => {
      byHand.current = false;
      setTimeout(() => setChosen(read()), 0);
    };
    // A draft that differs from the default was changed by hand: keep its chips open, so
    // the formen sees what comes back (plan 04d, D5).
    const restored = () =>
      setTimeout(() => {
        const now = read();
        setChosen(now);
        const same =
          now.length === defaults.current.length &&
          now.every((id) => defaults.current.includes(id));
        if (!same) {
          if (role === "service") byHand.current = true;
          setOpen(true);
        }
      }, 0);
    const picked = (e: Event) => {
      const id = (e as CustomEvent<string | null>).detail;
      setFinder(id);
      if (role !== "service") return;
      const next = followFinder(id, read(), byHand.current);
      for (const input of inputs()) input.checked = next.includes(input.value);
      setChosen(next);
    };
    form.addEventListener("reset", reset);
    form.addEventListener(DRAFT_RESTORE, restored);
    if (role === "service") {
      form.addEventListener(FINDER_PICKED, picked);
      const first = form.querySelector<HTMLInputElement>("[data-finder] input:checked");
      setFinder(first?.value ?? null);
    }
    return () => {
      form.removeEventListener("reset", reset);
      form.removeEventListener(DRAFT_RESTORE, restored);
      form.removeEventListener(FINDER_PICKED, picked);
    };
    // `inputs` and `read` read the DOM only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, role]);

  const changed = (e: FormEvent<HTMLDivElement>) => {
    const now = read();
    setChosen(now);
    if (role === "service") byHand.current = true;
    if (role === "finder") {
      const form = e.currentTarget.closest("form");
      form?.dispatchEvent(new CustomEvent(FINDER_PICKED, { detail: now[0] ?? null }));
    }
  };

  const names = staff.filter((m) => chosen.includes(m.id)).map((m) => m.name);
  const finderName = staff.find((m) => m.id === finder)?.name;
  const text =
    names.length > 0
      ? t(line, { names: names.join(", ") })
      : line === "service"
        ? finderName
          ? t("service", { names: finderName })
          : t("serviceFinder")
        : t("none");

  return (
    <div className="usta-line" data-testid={testId}>
      <div className="usta-line-row">
        <Icon name="wrench" size={20} />
        <span className="usta-line-text" aria-live="polite">
          {text}
        </span>
        <button
          type="button"
          className="btn sm link-btn"
          aria-expanded={open}
          aria-label={open ? t("closeLabel", { label }) : t("changeLabel", { label })}
          onClick={() => setOpen(!open)}
        >
          {open ? t("close") : t("change")}
        </button>
      </div>
      <div
        ref={box}
        className="chips"
        role="group"
        aria-label={label}
        hidden={!open}
        data-finder={role === "finder" || undefined}
        onChange={changed}
        // A required choice left empty opens the chips, so the browser can say so.
        onInvalidCapture={() => setOpen(true)}
      >
        {staff.map((m) => (
          <label key={m.id} className="chip">
            <input
              type={multiple ? "checkbox" : "radio"}
              name={name}
              value={m.id}
              defaultChecked={selected.includes(m.id)}
              required={!multiple}
            />
            <Icon name="check" size={16} stroke={2.4} />
            {m.name}
          </label>
        ))}
      </div>
    </div>
  );
}
