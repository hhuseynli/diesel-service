import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { FormDraft } from "@/app/_ui/FormDraft";
import { Icon } from "@/app/_ui/Icon";
import { SignaturePad } from "@/app/_ui/SignaturePad";
import { StepBar } from "@/app/_ui/StepBar";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { USTA_LATER } from "@/lib/intake";
import { bayChoices, type BayChoice } from "@/lib/intake/panel";
import { mechanics } from "@/lib/intake/queries";
import { saveIntake } from "../actions";
import { href, type Params } from "./params";

/**
 * 3.3 Şikayət və imza (spec 01, 3.5): the complaint in the client's words, the mechanic,
 * and the person who brought the car signs on screen. "Saxla" opens the job in one
 * transaction (receiveVehicle). No usta is preselected: the formen picks one, or "Sonra"
 * on purpose (plan 04d, B1). "Geri" returns to the photos with them kept (B2). The bay is
 * the last, optional choice (D3): a free bay, or "Boksda yer yoxdur"; hidden when no bays
 * are set up.
 */
export async function ComplaintsStep({ params }: { params: Params }) {
  const t = await getTranslations("intake");
  const tu = await getTranslations("ui");
  const db = getDb();
  const staff = await mechanics(db);
  const bays = await bayChoices(db);
  return (
    <>
      <TabletBar
        back={{
          href: href(params, { ph: "1" }),
          label: tu("back"),
        }}
        title={t("title")}
      />
      <StepBar step={4} />
      <main className="frame">
        <form action={saveIntake} className="main even">
          <input type="hidden" name="back" value={href(params)} />
          {/* With the driver: his words, his name and his signature (B's design). */}
          <section className="panel" style={{ gap: 12 }}>
            <ErrorNote code={params.e} />
            <FormDraft name={`intake-complaints-${params.v}`} />
            <label htmlFor="complaints" className="h-panel">
              {t("complaint")}
            </label>
            <textarea id="complaints" name="complaints" rows={3} className="textarea" required />
            <span className="small muted">{t("complaintHint")}</span>
            <span className="h-panel">{t("broughtBy")}</span>
            <div className="grid-2" style={{ gap: 12 }}>
              <div className="field">
                <label htmlFor="signerName">{t("signerName")}</label>
                <input id="signerName" className="input" name="signerName" required />
              </div>
              <div className="field">
                <label htmlFor="signerPhone">{t("signerPhone")}</label>
                <input id="signerPhone" className="input" name="signerPhone" type="tel" required />
              </div>
            </div>
            <SignaturePad
              name="signature"
              label={tu("signature")}
              clearLabel={tu("clear")}
              invalid={params.e === "signatureMissing"}
            />
          </section>
          {/* The formen's own choices: the lead usta and the bay (plan 04d, D1, D3). */}
          <section className="panel" style={{ gap: 12 }}>
            <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
              <legend className="h-panel" style={{ marginBottom: 12 }}>
                {t("mechanic")}
              </legend>
              <div className="chips">
                {staff.map((m) => (
                  <label key={m.id} className="chip">
                    <input type="radio" name="mechanicId" value={m.id} required />
                    <Icon name="check" size={16} stroke={2.4} />
                    {m.name}
                  </label>
                ))}
                <label className="chip">
                  <input type="radio" name="mechanicId" value={USTA_LATER} required />
                  <Icon name="check" size={16} stroke={2.4} />
                  {t("mechanicLater")}
                </label>
              </div>
            </fieldset>
            <span className="small muted">{t("mechanicHint")}</span>
            {bays.length > 0 && <BayStep bays={bays} />}
            <span className="spacer" />
            <button type="submit" className="btn primary lg block">
              <Icon name="check" stroke={2.4} />
              {t("saveOpen")}
            </button>
          </section>
        </form>
      </main>
    </>
  );
}

/**
 * The bay, chosen at intake (plan 04d, D3; B's design): the same floor plan as the bay map,
 * small. A free bay is a choice with its code, name and kind; one with a car is greyed with
 * its plate and cannot be chosen; "Boksda yer yoxdur" is a choice of equal weight, already
 * chosen when every bay is full. Choosing nothing is allowed: the car then has no bay.
 */
async function BayStep({ bays }: { bays: BayChoice[] }) {
  const t = await getTranslations("intake");
  const tb = await getTranslations("panel.bays");
  const ts = await getTranslations("status");
  const cols = Math.max(...bays.map((b) => b.col + b.colSpan - 1));
  const free = bays.filter((b) => !b.jobId).length;
  const full = free === 0;
  return (
    <fieldset className="field ibays-field" data-testid="intake-bays">
      <legend className="h-panel ibays-legend">
        {t("bay")}
        <span className="small muted num">
          {t("bayCounts", { free, taken: bays.length - free })}
        </span>
      </legend>
      <div className="ibays" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {bays.map((b) => {
          const area = {
            gridColumn: `${b.col} / span ${b.colSpan}`,
            gridRow: `${b.row} / span ${b.rowSpan}`,
          };
          const kind = tb(b.kind === "LIFT" ? "lift" : "bay");
          return b.jobId ? (
            <div
              key={b.id}
              className="ibay taken"
              style={area}
              aria-disabled="true"
              aria-label={t("bayTakenLabel", {
                code: b.code,
                plate: b.plate ?? "",
                step: b.status ? ts(b.status) : "",
              })}
            >
              <span className="ibay-code">
                {b.code}
                <span className="ibay-state">
                  <Icon name="lock" size={14} />
                  {t("bayTaken")}
                </span>
              </span>
              {b.plate && <span className="ibay-name num">{b.plate}</span>}
            </div>
          ) : (
            <label key={b.id} className="ibay" style={area}>
              <input
                type="radio"
                name="bayId"
                value={b.id}
                aria-label={t("bayFreeLabel", { code: b.code, name: b.name, kind })}
              />
              <span className="ibay-code">
                {b.code}
                <span className="ibay-state">
                  <Icon name="check" size={14} stroke={2.6} />
                  <span className="ibay-free">{t("bayFree")}</span>
                  <span className="ibay-chosen">{t("bayChosen")}</span>
                </span>
              </span>
              <span className="ibay-name">{t("bayNameKind", { name: b.name, kind })}</span>
            </label>
          );
        })}
      </div>
      <label className="chip ibay-none">
        <input type="radio" name="bayId" value="none" defaultChecked={full} />
        <Icon name="check" size={16} stroke={2.4} />
        {t("bayNone")}
        <span className="muted">{t("bayNoneSub")}</span>
      </label>
      <span className="small muted">{full ? t("bayAllTaken") : t("bayHint")}</span>
    </fieldset>
  );
}
