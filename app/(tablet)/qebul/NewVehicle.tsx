import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { FormDraft } from "@/app/_ui/FormDraft";
import { Icon } from "@/app/_ui/Icon";
import { Notice } from "@/app/_ui/Notice";
import { StepBar } from "@/app/_ui/StepBar";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { decoderChain, litres } from "@/lib/vehicles/decode";
import { decodedVehicle } from "@/lib/vehicles/decodes";
import { createVehicleAction } from "../actions";
import { href, type Params } from "./params";

/**
 * 2.3 Yeni maşın: the VIN just typed, locked, and the car's details. What the decoders knew
 * (plan 04e, V1; read from `vin_decodes`, decoded when the VIN was looked up) prefills the
 * fields, each marked "VIN-dən" and editable; nothing is saved until "Davam et". Without a
 * decode the fields are typed from the car's papers, as before. Its sticker prints once the
 * job is opened.
 */
export async function NewVehicle({ params }: { params: Params }) {
  const t = await getTranslations("intake");
  const tu = await getTranslations("ui");
  const vin = params.nv ?? "";
  const decoded = (await decodedVehicle(getDb(), vin, decoderChain(vin)))?.vehicle ?? null;
  const engine = decoded
    ? [
        decoded.engineCode,
        decoded.displacementCc ? t("litres", { value: litres(decoded.displacementCc) }) : null,
        decoded.fuel ? t(`fuel.${decoded.fuel}`) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  // Body and axles have no field on the vehicle (spec 00): shown, kept in vin_decodes.
  const facts = decoded
    ? [
        decoded.body ? t(`body.${decoded.body}`) : null,
        decoded.axles ? t("axles", { n: decoded.axles }) : null,
      ].filter(Boolean)
    : [];
  // The tag sits beside the label, not in it: the field keeps its own name, and the tag is
  // read as its description.
  const field = (name: "make" | "model" | "year" | "engine", value: string, extra = {}) => (
    <div className="field">
      <span className="label-line">
        <label className="label" htmlFor={name}>
          {t(name)}
        </label>
        {value !== "" && (
          <span id={`${name}-vin`} className="vin-tag" data-testid="from-vin">
            {t("fromVin")}
          </span>
        )}
      </span>
      <input
        id={name}
        className="input"
        name={name}
        defaultValue={value}
        aria-describedby={value !== "" ? `${name}-vin` : undefined}
        {...extra}
      />
    </div>
  );
  return (
    <>
      <TabletBar back={{ href: href({ m: "vin" }), label: tu("back") }} title={t("newVehicle")} />
      <StepBar step={1} />
      <main className="frame">
        <form
          action={createVehicleAction}
          className="main"
          style={{ ["--side" as string]: "360px" }}
        >
          <section className="panel">
            <ErrorNote code={params.e} />
            <FormDraft name={`intake-vehicle-${params.nv}`} />
            <div className="field">
              <span className="label">{t("searchVin")}</span>
              <span className="vin-locked">
                <Icon name="lock" size={18} />
                {params.nv}
              </span>
              <input type="hidden" name="vin" value={params.nv} />
            </div>
            {decoded ? (
              <Notice title={t("decodedTitle")}>
                {facts.length > 0 ? `${t("decodedBody")} ${facts.join(" · ")}.` : t("decodedBody")}
              </Notice>
            ) : (
              <Notice title={t("decoderOffTitle")}>{t("decoderOffBody")}</Notice>
            )}
            <div className="grid-2">
              {field("make", decoded?.make ?? "")}
              {field("model", decoded?.model ?? "")}
              {field("year", decoded?.year ? String(decoded.year) : "", {
                inputMode: "numeric",
                maxLength: 4,
              })}
              {field("engine", engine)}
            </div>
            <div className="field">
              <label htmlFor="plate">{t("plate")}</label>
              <input
                id="plate"
                className="input mono"
                name="plate"
                placeholder="90-AA-000"
                autoCapitalize="characters"
                style={{ maxWidth: 260 }}
              />
              <span className="small muted">{t("plateNoneHint")}</span>
            </div>
          </section>
          <section className="panel">
            <h2 className="h-panel">{t("stickerTitle")}</h2>
            <p className="muted">{t("stickerBody")}</p>
            <span className="spacer" />
            <button type="submit" className="btn primary lg block">
              {tu("continue")}
              <Icon name="arrow" />
            </button>
          </section>
        </form>
      </main>
    </>
  );
}
