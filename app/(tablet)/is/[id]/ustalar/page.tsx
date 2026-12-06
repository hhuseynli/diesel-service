import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { FormDraft } from "@/app/_ui/FormDraft";
import { Icon } from "@/app/_ui/Icon";
import { MechanicChips } from "@/app/_ui/MechanicChips";
import { Notice } from "@/app/_ui/Notice";
import { TabletBar } from "@/app/_ui/TabletBar";
import { serviceMechanicsAction } from "../../../actions";
import { loadJob } from "../load";

// The ustas on one service (plan 04b, U1): ticked ones stay or join, the others come off
// with a reason. Until HAZIR; the database refuses it after. A refusal keeps the chips and
// the reason (FormDraft; plan 04d, D5). The same change is inline on the board's panel (D1).

export default async function ServiceUstasPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { job, staff } = await loadJob(params);
  const query = await searchParams;
  const service = job.services.find((s) => s.id === query.s);
  if (!service) notFound();
  const t = await getTranslations("job");
  const tu = await getTranslations("ui");

  return (
    <>
      <TabletBar back={{ href: `/is/${job.id}`, label: job.number }} title={t("ustasTitle")} />
      <main className="frame">
        <form
          action={serviceMechanicsAction}
          className="main"
          style={{ ["--side" as string]: "440px" }}
        >
          <input type="hidden" name="jobId" value={job.id} />
          <input type="hidden" name="serviceId" value={service.id} />
          {/* Refused if another tablet changed the ustas since this was drawn (D6). */}
          {service.ustas.map((u) => (
            <input key={u.id} type="hidden" name="expectedMechanicId" value={u.id} />
          ))}
          <section className="panel scroll">
            <ErrorNote code={query.e} />
            <FormDraft name={`ustas-${service.id}`} />
            <h2 className="h-panel">{service.description}</h2>
            <MechanicChips
              staff={staff}
              selected={service.ustas.map((u) => u.id)}
              name="mechanicId"
              multiple
            />
          </section>
          <section className="panel" style={{ gap: 12 }}>
            <Notice title={t("ustasTitle")}>{t("ustasHint")}</Notice>
            <div className="field">
              <label htmlFor="reason">{t("ustasReason")}</label>
              <textarea id="reason" name="reason" rows={2} className="textarea" />
            </div>
            <span className="spacer" />
            <button type="submit" className="btn primary lg block">
              <Icon name="check" stroke={2.4} />
              {tu("save")}
            </button>
          </section>
        </form>
      </main>
    </>
  );
}
