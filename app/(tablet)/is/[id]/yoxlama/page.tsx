import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { FormDraft } from "@/app/_ui/FormDraft";
import { PhotoTile } from "@/app/_ui/PhotoTile";
import { TabletBar } from "@/app/_ui/TabletBar";
import { UstaLine } from "@/app/_ui/UstaLine";
import { getDb } from "@/lib/db/client";
import { qualityChecklist } from "@/lib/intake";
import { loadJob, panelBack } from "../load";
import { QcForm } from "./QcForm";

// 5.3 Keyfiyyət yoxlaması (spec 01, 3.7; plan 04, B10): the checklist from the
// `quality_checklist` setting, the usta (the job's lead as one line, unless changed; plan
// 04d, D1) and the dashboard photo.

export default async function QualityCheckPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { job, staff } = await loadJob(params);
  const query = await searchParams;
  const t = await getTranslations("job");
  const tu = await getTranslations("ui");
  const checklist = await qualityChecklist(getDb());

  return (
    <>
      <TabletBar back={panelBack(job, tu("noPlate"))} title={t("qcTitle")} />
      <QcForm
        jobId={job.id}
        items={checklist.map((key) => ({
          key,
          label: t.has(`check.${key}`) ? t(`check.${key}`) : key,
        }))}
        left={
          <UstaLine
            staff={staff}
            selected={job.mechanicId ? [job.mechanicId] : []}
            label={t("info.mechanic")}
            line="record"
            testId="record-usta"
          />
        }
        right={
          <>
            <ErrorNote code={query.e} />
            <FormDraft name="quality-check" />
            <span className="h-panel">{t("dashboardPhoto")}</span>
            <div className="tiles row">
              <PhotoTile
                name="dashboard"
                label={t("dashboardPhoto")}
                hint={tu("tapToShoot")}
                missing={t("qcPhotoHint")}
                required
                width={390}
                height={200}
              />
            </div>
          </>
        }
      />
    </>
  );
}
