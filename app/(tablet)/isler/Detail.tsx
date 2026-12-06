"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { durationParts, formatDayTime } from "@/lib/format";
import type { Bay, JobPanel, PanelCard } from "@/lib/intake/panel";
import { formenMoves, primaryAction, STEP_OF, STEPS, type Move, type Step } from "@/lib/jobs/board";

// The car beside the board (plan 04c, K8): who and what, the steps it went through, and one
// main action for its step. Switching cars swaps the content; the panel itself stays put.
// A reason, when a move needs one, is asked for here, inline, never in a modal.

export type Ask = { kind: "move"; move: Move } | { kind: "releaseBay" };

const OPEN_STATUSES = new Set([
  "QEBUL",
  "BAXIS",
  "QIYMETLENDIRME",
  "TESDIQ_GOZLEYIR",
  "TESDIQLENDI",
  "HISSE_GOZLEYIR",
  "TEMIRDE",
]);

export function Detail({
  card,
  detail,
  minutes,
  mechanics,
  bays,
  sticker,
  isNew,
  odometerFlag,
  offline,
  ask,
  onAsk,
  onClose,
  onMove,
  onUsta,
  onBay,
  onClearBay,
}: {
  card: PanelCard;
  detail: JobPanel | null;
  minutes: number;
  mechanics: { id: string; name: string }[];
  bays: Bay[];
  sticker: string | null;
  isNew: boolean;
  odometerFlag: boolean;
  offline: boolean;
  ask: Ask | null;
  onAsk: (ask: Ask | null) => void;
  onClose: () => void;
  onMove: (move: Move, reason?: string) => void;
  /** The chosen usta and the one this panel showed (plan 04d, D6). */
  onUsta: (mechanicId: string, shown: string | null) => void;
  onBay: (bayId: string, shown: string | null) => void;
  onClearBay: (reason: string) => void;
}) {
  const t = useTranslations("panel");
  const tp = useTranslations("job.progress");
  const tps = useTranslations("job.partState");
  const tj = useTranslations("job");
  const td = useTranslations("ui.durationShort");
  // Keyed by car, so another car opens with its pickers closed (the panel itself stays).
  const [pickState, setPickState] = useState<{ id: string; kind: "usta" | "bay" } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const picking = pickState?.id === card.id ? pickState.kind : null;
  const setPicking = (kind: "usta" | "bay" | null) =>
    setPickState(kind ? { id: card.id, kind } : null);
  const copied = copiedId === card.id;

  const step = STEP_OF[card.status];
  const primary = primaryAction(card);
  const moves = formenMoves(card);
  const secondary = moves.filter((m) => primary.kind !== "move" || m.id !== primary.move.id);
  const vehicle = [card.make, card.model, card.year].filter(Boolean).join(" ");
  const plate = card.plate ?? t("card.noPlate");
  const d = durationParts(minutes);
  const reached = reachedSteps(detail);
  const last = detail?.events.at(-1);
  const freeBays = bays.filter((b) => !b.jobId || b.jobId === card.id);
  const open = OPEN_STATUSES.has(card.status);
  // Ustas on the services besides the job's own usta (plan 04b, U1).
  const alsoOn = [...new Set(detail?.services.flatMap((s) => s.ustas) ?? [])].filter(
    (name) => name !== card.mechanic,
  );

  const copyVin = async () => {
    try {
      await navigator.clipboard.writeText(card.vin);
      setCopiedId(card.id);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <aside className="pdetail" aria-labelledby="pd-plate" data-testid="detail">
      <header className="pd-head">
        <h2 id="pd-plate" className={card.plate ? "pd-plate" : "pd-plate none"}>
          {plate}
        </h2>
        <button
          type="button"
          className="icon-btn pd-close"
          onClick={onClose}
          aria-label={t("detail.close")}
        >
          <Icon name="close" size={22} />
        </button>
        <div className="pd-info">
          <p className="pd-vehicle">{vehicle || card.client}</p>
          <button
            type="button"
            className="pd-vin"
            onClick={copyVin}
            aria-label={`${card.vin}. ${t("detail.copyVin")}`}
          >
            <span className="mono">{card.vin}</span>
            <Icon name={copied ? "check" : "copy"} size={16} />
          </button>
          <span role="status" className="visually-hidden">
            {copied ? t("detail.copied") : ""}
          </span>
        </div>
        {detail?.frontPhotoId && (
          // eslint-disable-next-line @next/next/no-img-element -- served by /fayl
          <img
            className="pd-photo"
            src={photoSrc(detail.frontPhotoId)}
            alt={t("detail.frontPhoto")}
          />
        )}
      </header>

      <div className="pd-progress">
        <ol className="pd-steps" aria-label={t("detail.stepper")}>
          {STEPS.map((s) => (
            <li
              key={s}
              data-state={s < step ? "done" : s === step ? "now" : undefined}
              aria-current={s === step ? "step" : undefined}
            >
              <span className="visually-hidden">
                {reached[s]
                  ? t("detail.stepAt", { step: tp(`p${s}`), at: reached[s] })
                  : tp(`p${s}`)}
              </span>
            </li>
          ))}
        </ol>
        <p className="pd-now num">
          {step === 6
            ? tp(`p${step}`)
            : t("detail.nowLine", { step: tp(`p${step}`), time: td(d.key, d.values) })}
        </p>
      </div>

      <div className="pd-body">
        {isNew && (
          <div className="pd-note" role="status">
            <p>
              <strong>{t("detail.newJob", { number: card.number })}</strong>
              {sticker && <> {t("detail.stickerHint")}</>}
            </p>
            {sticker && (
              <Link className="btn outline sm" href={`/stiker/${sticker}?back=/isler`}>
                <Icon name="printer" size={20} />
                {t("detail.printSticker")}
              </Link>
            )}
          </div>
        )}
        {odometerFlag && (
          <div className="pd-note warn" role="alert">
            <Icon name="warn" size={20} />
            <p>{tj("odometerFlagged")}</p>
          </div>
        )}

        <Row icon="user" label={t("detail.client")}>
          <span className="pd-row-main">
            <strong>{detail?.client.name ?? card.client}</strong>
            {detail?.client.phone && <span className="num muted">{detail.client.phone}</span>}
          </span>
          {detail?.client.phone && (
            <a
              className="icon-btn"
              href={`tel:${detail.client.phone.replace(/\s/g, "")}`}
              aria-label={t("detail.call", { phone: detail.client.phone })}
            >
              <Icon name="phone" size={20} />
            </a>
          )}
        </Row>

        <Row icon="wrench" label={t("detail.usta")}>
          <span className="pd-row-main">
            <strong>{card.mechanic ?? t("card.noUsta")}</strong>
            {alsoOn.length > 0 && (
              <span className="muted small">
                {t("detail.alsoOn", { names: alsoOn.join(", ") })}
              </span>
            )}
          </span>
          {open && (
            <button
              type="button"
              className="btn sm link-btn"
              aria-expanded={picking === "usta"}
              onClick={() => setPicking(picking === "usta" ? null : "usta")}
              // The change is checked against what the panel shows, so it waits for it (D6).
              disabled={offline || !detail}
            >
              {t("detail.reassign")}
            </button>
          )}
        </Row>
        {picking === "usta" && (
          <div className="pd-pick" role="group" aria-label={t("detail.chooseUsta")}>
            {mechanics.map((m) => (
              <button
                key={m.id}
                type="button"
                className="chip sm"
                aria-pressed={detail?.mechanic?.id === m.id}
                onClick={() => {
                  setPicking(null);
                  onUsta(m.id, detail?.mechanic?.id ?? null);
                }}
              >
                <Icon name="check" size={16} stroke={2.4} />
                {m.name}
              </button>
            ))}
          </div>
        )}

        {(bays.length > 0 || card.bay) && (
          <>
            <Row icon="map" label={t("detail.bay")}>
              <span className="pd-row-main">
                <strong>
                  {detail?.bay
                    ? t("detail.bayLine", { code: detail.bay.code, name: detail.bay.name })
                    : t("detail.noBay")}
                </strong>
              </span>
              {!card.carReleased &&
                STEP_OF[card.status] < 6 &&
                card.status !== "TEHVIL_VERILDI" && (
                  <button
                    type="button"
                    className="btn sm link-btn"
                    aria-expanded={picking === "bay"}
                    onClick={() => setPicking(picking === "bay" ? null : "bay")}
                    disabled={offline || !detail}
                  >
                    {detail?.bay ? t("detail.reassign") : t("detail.setBay")}
                  </button>
                )}
            </Row>
            {picking === "bay" && (
              <div className="pd-pick" role="group" aria-label={t("detail.bay")}>
                {freeBays.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="chip sm"
                    aria-pressed={detail?.bay?.id === b.id}
                    onClick={() => {
                      setPicking(null);
                      onBay(b.id, detail?.bay?.id ?? null);
                    }}
                  >
                    {b.code}
                  </button>
                ))}
                {detail?.bay && (
                  <button
                    type="button"
                    className="chip sm"
                    onClick={() => {
                      setPicking(null);
                      onAsk({ kind: "releaseBay" });
                    }}
                  >
                    {t("detail.releaseBay")}
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {detail?.complaints && (
          <Row icon="chat" label={t("detail.complaint")}>
            <span className="pd-row-main">
              <span className="pd-quote">{detail.complaints}</span>
            </span>
          </Row>
        )}

        <Section title={t("detail.findings")} count={detail?.findings.length}>
          {detail && detail.findings.length === 0 && (
            <p className="muted small">{t("detail.noFindings")}</p>
          )}
          {detail?.findings.map((f) => (
            <div key={f.id} className="pd-finding">
              <p>{f.description}</p>
              <p className="muted small">{f.mechanic}</p>
              {f.photoIds.length > 0 && (
                <span className="pd-thumbs">
                  {f.photoIds.slice(0, 4).map((id, i) => (
                    // eslint-disable-next-line @next/next/no-img-element -- served by /fayl
                    <img
                      key={`${i}-${id}`}
                      src={photoSrc(id)}
                      alt={t("detail.findingPhoto")}
                      loading="lazy"
                    />
                  ))}
                  {f.photoIds.length > 4 && (
                    <span className="pd-more num">
                      {t("detail.morePhotos", { n: f.photoIds.length - 4 })}
                    </span>
                  )}
                </span>
              )}
            </div>
          ))}
        </Section>

        {detail && detail.services.length > 0 && (
          <Section title={t("detail.services")} count={detail.services.length}>
            <ul className="pd-list">
              {detail.services.map((s) => (
                <li key={s.id}>
                  <span>{s.description}</span>
                  <span className="muted small">{s.ustas.join(", ")}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title={t("detail.parts")} count={detail?.parts.length}>
          {detail && detail.parts.length === 0 && (
            <p className="muted small">{t("detail.noParts")}</p>
          )}
          {detail && detail.parts.length > 0 && (
            <ul className="pd-list">
              {detail.parts.map((p) => (
                <li key={p.id} className="pd-part">
                  <span>{p.description}</span>
                  <span className={p.status === "MATCHED" ? "pill green" : "pill"}>
                    {tps(p.status)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {detail && (
          <details className="pd-history">
            <summary>{t("detail.stepper")}</summary>
            <ol>
              {detail.events.map((e, i) => (
                <li key={i}>
                  <span>{tp(`p${STEP_OF[e.to]}`)}</span>
                  <span className="muted small num">
                    {t("detail.eventLine", { at: formatDayTime(e.at), by: e.by })}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}
        {!detail && <p className="muted small pd-loading">{t("detail.loading")}</p>}
      </div>

      <footer className="pd-foot">
        {ask ? (
          <ReasonForm
            key={ask.kind === "move" ? ask.move.id : ask.kind}
            title={t(`reason.title.${ask.kind === "move" ? ask.move.id : "releaseBay"}`)}
            onCancel={() => onAsk(null)}
            onConfirm={(reason) => {
              onAsk(null);
              if (ask.kind === "move") onMove(ask.move, reason);
              else onClearBay(reason);
            }}
          />
        ) : (
          <>
            <PrimaryAction
              primary={primary}
              jobId={card.id}
              offline={offline}
              onMove={(m) => (m.kind === "reason" ? onAsk({ kind: "move", move: m }) : onMove(m))}
            />
            <div className="pd-foot-row">
              <details className="pd-menu">
                <summary className="btn sm neutral">
                  <Icon name="dots" size={20} />
                  {t("detail.more")}
                </summary>
                <div
                  className="pd-menu-list"
                  onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}
                >
                  {secondary.map((m) =>
                    m.kind === "form" ? (
                      <Link key={m.id} href={`/is/${card.id}/${m.screen}`}>
                        {t(`moves.${m.id}`)}
                      </Link>
                    ) : (
                      <button
                        key={m.id}
                        type="button"
                        disabled={offline}
                        onClick={() =>
                          m.kind === "reason" ? onAsk({ kind: "move", move: m }) : onMove(m)
                        }
                      >
                        {t(`moves.${m.id}`)}
                      </button>
                    ),
                  )}
                  {open && primary.kind !== "addFinding" && (
                    <Link href={`/is/${card.id}/tapinti`}>{t("moves.addFinding")}</Link>
                  )}
                  {card.status === "TEMIRDE" && (
                    <Link href={`/is/${card.id}/kohne`}>{t("detail.removedPart")}</Link>
                  )}
                  <Link href={`/is/${card.id}`}>{t("detail.fullCard")}</Link>
                  {detail && card.status !== "BAGLANDI" && (
                    <Link
                      href={`/stiker/yeni?v=${detail.vehicleId}&back=${encodeURIComponent("/isler")}`}
                    >
                      {t("detail.reprint")}
                    </Link>
                  )}
                  {!["TEHVIL_VERILDI", "ODENILDI", "BAGLANDI"].includes(card.status) && (
                    <Link className="danger" href={`/is/${card.id}?legv=1`}>
                      {t("detail.cancelJob")}
                    </Link>
                  )}
                </div>
              </details>
            </div>
            {last && (
              <p className="pd-last muted small">
                <Icon name="clock" size={16} />
                {t("detail.lastChange", { who: last.by, at: formatDayTime(last.at) })}
              </p>
            )}
          </>
        )}
      </footer>
    </aside>
  );
}

function PrimaryAction({
  primary,
  jobId,
  offline,
  onMove,
}: {
  primary: ReturnType<typeof primaryAction>;
  jobId: string;
  offline: boolean;
  onMove: (move: Move) => void;
}) {
  const t = useTranslations("panel");
  if (primary.kind === "addFinding") {
    return (
      <Link className="btn primary block" href={`/is/${jobId}/tapinti`} data-testid="primary">
        <Icon name="plus" />
        {t("moves.addFinding")}
      </Link>
    );
  }
  if (primary.kind === "move") {
    const m = primary.move;
    return m.kind === "form" ? (
      <Link className="btn primary block" href={`/is/${jobId}/${m.screen}`} data-testid="primary">
        {t(`moves.${m.id}`)}
        <Icon name="arrow" />
      </Link>
    ) : (
      <button
        type="button"
        className="btn primary block"
        data-testid="primary"
        disabled={offline}
        onClick={() => onMove(m)}
      >
        {t(`moves.${m.id}`)}
        <Icon name="arrow" />
      </button>
    );
  }
  return (
    <div className="pd-wait" data-testid="primary">
      <Icon name="hourglass" size={22} />
      <span>
        <strong>{t(`wait.${primary.on}`)}</strong>
        <span className="muted small">{t(`waitSub.${primary.on}`)}</span>
      </span>
      {primary.then && (
        <button
          type="button"
          className="btn outline sm"
          disabled={offline}
          onClick={() => onMove(primary.then!)}
        >
          {t(`moves.${primary.then.id}`)}
        </button>
      )}
    </div>
  );
}

function ReasonForm({
  title,
  onCancel,
  onConfirm,
}: {
  title: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("panel.reason");
  const [reason, setReason] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <form
      className="pd-reason"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onConfirm(reason.trim());
      }}
    >
      <label htmlFor="pd-reason-text" className="pd-reason-title">
        {title}
      </label>
      <textarea
        id="pd-reason-text"
        ref={ref}
        className="textarea"
        rows={2}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-describedby="pd-reason-hint"
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <span id="pd-reason-hint" className="muted small">
        {t("hint")}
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

function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="pd-row">
      <Icon name={icon} size={20} />
      <span className="pd-row-label">{label}</span>
      <span className="pd-row-value">{children}</span>
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="pd-section">
      <h3>
        {title}
        {count !== undefined && count > 0 && <span className="num muted"> {count}</span>}
      </h3>
      {children}
    </section>
  );
}

/** When the job first reached each step, as "06.12, 09:40". */
function reachedSteps(detail: JobPanel | null): Partial<Record<Step, string>> {
  const out: Partial<Record<Step, string>> = {};
  for (const e of detail?.events ?? []) {
    const s = STEP_OF[e.to];
    if (!out[s]) out[s] = formatDayTime(e.at);
  }
  return out;
}

/** An attachment by id; the dev fixture passes inline images instead (K13). */
function photoSrc(id: string): string {
  return id.startsWith("data:") ? id : `/fayl/${id}`;
}
