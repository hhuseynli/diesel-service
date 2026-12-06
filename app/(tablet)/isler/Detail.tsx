"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { VehicleImage } from "@/app/_ui/VehicleImage";
import { durationParts, formatDayTime } from "@/lib/format";
import type { Bay, JobPanel, PanelCard } from "@/lib/intake/panel";
import { formenMoves, primaryAction, STEP_OF, STEPS, type Move, type Step } from "@/lib/jobs/board";
import type { Change } from "@/lib/jobs/changes";
import { soleLeadServices } from "@/lib/jobs/ustas";
import { ReasonForm } from "./ReasonForm";

// The car beside the board (plan 04c, K8): who and what, the steps it went through, and one
// main action for its step. Switching cars swaps the content; the panel itself stays put.
// A reason, when a move needs one, is asked for here, inline, never in a modal. So are the
// lead usta and whether the services follow him, in the footer, which never scrolls away
// (plan 04d, D1, C8); each service's ustas change on its own row.
// It is the job's home (plan 04d, D7): what changed since the formen last looked sits under
// the header, chips jump to the findings, services and parts, the body shows that it
// scrolls, and the footer says whom the car waits on and why, or what the failed check
// found, above the next action (D9). Recording screens come back here.

type Service = JobPanel["services"][number];

export type Ask =
  | { kind: "move"; move: Move }
  | { kind: "releaseBay" }
  /** The bay picked holds another car: swap the two? (plan 04d, D2) */
  | { kind: "swap"; bay: Bay; other: string }
  | { kind: "lead" }
  /** The lead changes to `to`: do the services he was alone on follow? */
  | { kind: "follow"; to: string; services: Service[] }
  /** An usta comes off a service: why? */
  | { kind: "removeUsta"; service: Service; usta: { id: string; name: string } };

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
  onLead,
  onServiceUstas,
  onBay,
  onClearBay,
  onSwap,
  plateOf,
  changes,
  bayNote,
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
  /** The new lead, the one this panel showed (D6), and the services that follow him. */
  onLead: (mechanicId: string, shown: string | null, follow: string[]) => void;
  /** A service's ustas from now on, checked against the ones shown; a reason if one leaves. */
  onServiceUstas: (service: Service, mechanicIds: string[], reason: string) => void;
  onBay: (bayId: string, shown: string | null) => void;
  onClearBay: (reason: string) => void;
  /** This car and the one on `bay` change places, as the panel showed them (D2). */
  onSwap: (bay: Bay) => void;
  plateOf: (jobId: string) => string;
  /** What changed on this car since the formen last looked at it (plan 04d, D9). */
  changes: Change[];
  /** The bay chosen at intake was taken meanwhile: say so, with the picker open (D3). */
  bayNote: string | null;
}) {
  const t = useTranslations("panel");
  const tp = useTranslations("job.progress");
  const tps = useTranslations("job.partState");
  const tj = useTranslations("job");
  const ts = useTranslations("status");
  const td = useTranslations("ui.durationShort");
  const ti = useTranslations("images");
  const bodyRef = useRef<HTMLDivElement>(null);
  // More below the fold: a fade over the body's bottom edge says so (plan 04d, D7).
  const [more, setMore] = useState(false);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const check = () => setMore(body.scrollTop + body.clientHeight < body.scrollHeight - 8);
    const frame = requestAnimationFrame(check);
    body.addEventListener("scroll", check, { passive: true });
    const sizes = new ResizeObserver(check);
    sizes.observe(body);
    for (const child of Array.from(body.children)) sizes.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      body.removeEventListener("scroll", check);
      sizes.disconnect();
    };
  }, [detail, card.id]);
  /** A jump chip: its section to the top of the body, at once under reduced motion. */
  const jump = (id: string) => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({
      block: "start",
      behavior: reduce ? "auto" : "smooth",
    });
  };
  // Keyed by car, so another car opens with its pickers closed (the panel itself stays).
  // "bay", or the id of the service whose ustas are open.
  const [pickState, setPickState] = useState<{ id: string; kind: string } | null>(() =>
    bayNote ? { id: card.id, kind: "bay" } : null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const picking = pickState?.id === card.id ? pickState.kind : null;
  const setPicking = (kind: string | null) => setPickState(kind ? { id: card.id, kind } : null);
  // A service's ustas, or the bays, open under their row: brought into view, never under
  // the footer.
  useEffect(() => {
    if (!picking) return;
    const id = picking === "bay" ? "pd-bays" : `pd-ustas-${picking}`;
    document.getElementById(id)?.scrollIntoView({ block: "nearest" });
  }, [picking]);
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
  const tb = (k: string, v?: Record<string, string>) => t(`bays.${k}`, v);
  // Where the board has the car now (the map and the panel agree after each refresh).
  const standsOn = bays.find((b) => b.jobId === card.id) ?? null;
  const open = OPEN_STATUSES.has(card.status);
  // In repair: the old part and the extra finding sit beside the menu (D7).
  const repair = card.status === "TEMIRDE";
  // The failed check: the panel's copy once loaded, the card's meanwhile (D9).
  const failed = detail
    ? detail.failedCheck
    : card.qcFailed
      ? { notes: card.qcNotes, at: null, usta: null }
      : null;
  // The panel's own copy is updated at once after a change; the card follows on refresh.
  const lead = detail?.mechanic ?? null;
  const leadName = detail ? (lead?.name ?? null) : card.mechanic;
  // Ustas on the services besides the lead (plan 04b, U1; plan 04d, D1).
  const alsoOn = [
    ...new Set(detail?.services.flatMap((s) => s.ustas.map((u) => u.name)) ?? []),
  ].filter((name) => name !== leadName);
  const nameOf = (id: string) => mechanics.find((m) => m.id === id)?.name ?? "";

  /** A lead picked in the footer: asks first when services he was alone on would follow. */
  const pickLead = (to: string) => {
    if (to === lead?.id) return onAsk(null);
    const sole = soleLeadServices(detail?.services ?? [], lead?.id ?? null);
    if (sole.length > 0) return onAsk({ kind: "follow", to, services: sole });
    onAsk(null);
    onLead(to, lead?.id ?? null, []);
  };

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
        {/* The intake photo always wins; without one, the vehicle's picture (plan 04e, V3).
            A neutral box until the panel's data says which, so neither flashes. */}
        {!detail ? (
          <span className="vimg vimg-panel pd-photo-wait" aria-hidden="true" />
        ) : detail.frontPhotoId ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by /fayl
          <img
            className="pd-photo"
            src={photoSrc(detail.frontPhotoId)}
            alt={t("detail.frontPhoto")}
          />
        ) : (
          <VehicleImage make={card.make} model={card.model} year={card.year} size="panel" />
        )}
        {/* A Wikimedia Commons photo carries its credit, linked to its page (plan 04f, M3). */}
        {detail && !detail.frontPhotoId && detail.pictureCredit && (
          <a
            className="pd-credit"
            href={detail.pictureCredit.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="picture-credit"
          >
            {ti("credit", {
              author: detail.pictureCredit.author,
              licence: detail.pictureCredit.licence,
            })}
          </a>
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
        {/* The status itself, not its step: "Hissə gözləyir", not "Təmir" (D9). */}
        <p className="pd-now num">
          {step === 6
            ? ts(card.status)
            : t("detail.nowLine", { step: ts(card.status), time: td(d.key, d.values) })}
        </p>
        {changes.length > 0 && (
          <p className="pd-changes" role="status" data-testid="pd-changes">
            <Icon name="history" size={16} />
            <span>
              {t("changes.line", {
                list: changes
                  .map((c) => changeText(c, (k, v) => t(`changes.${k}`, v), ts))
                  .join(" · "),
              })}
            </span>
          </p>
        )}
      </div>

      <nav className="pd-jump" aria-label={t("jump.label")}>
        {(
          [
            ["findings", "pd-sec-findings", detail?.findings.length ?? card.findings],
            ["services", "pd-sec-services", detail?.services.length],
            ["parts", "pd-sec-parts", detail?.parts.length],
          ] as const
        ).map(([key, id, n]) => (
          <button key={key} type="button" data-testid={`jump-${key}`} onClick={() => jump(id)}>
            <span>
              {t(`jump.${key}`)}
              {n !== undefined && <span className="num muted">{n}</span>}
            </span>
          </button>
        ))}
      </nav>

      <div className="pd-body-wrap" data-more={more || undefined}>
        <div className="pd-body" ref={bodyRef} data-testid="pd-body">
          {isNew && (
            <div className="pd-note" role="status">
              <p>
                <strong>{t("detail.newJob", { number: card.number })}</strong>
                {sticker && <> {t("detail.stickerHint")}</>}
              </p>
              {sticker && (
                <Link
                  className="btn outline sm"
                  href={`/stiker/${sticker}?back=${encodeURIComponent(`/isler?id=${card.id}`)}`}
                >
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

          <Row icon="wrench" label={t("detail.lead")}>
            <span className="pd-row-main" data-testid="pd-lead">
              <strong>{leadName ?? t("card.noUsta")}</strong>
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
                aria-expanded={ask?.kind === "lead" || ask?.kind === "follow"}
                aria-label={t("detail.changeLead")}
                onClick={() => onAsk(ask?.kind === "lead" ? null : { kind: "lead" })}
                // The change is checked against what the panel shows, so it waits for it (D6).
                disabled={offline || !detail}
              >
                {t("detail.reassign")}
              </button>
            )}
          </Row>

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
                      data-testid="bay-change"
                      onClick={() => setPicking(picking === "bay" ? null : "bay")}
                      disabled={offline || !detail}
                    >
                      {detail?.bay ? t("detail.reassign") : t("detail.setBay")}
                    </button>
                  )}
              </Row>
              {bayNote && !detail?.bay && (
                <p className="pd-note warn" role="alert" data-testid="bay-taken-note">
                  <Icon name="warn" size={20} />
                  <span>{bayNote}</span>
                </p>
              )}
              {picking === "bay" && (
                <div
                  id="pd-bays"
                  className="pd-pick pd-bays"
                  role="group"
                  aria-label={t("detail.bay")}
                >
                  {bays.map((b) => {
                    const mine = b.jobId === card.id || detail?.bay?.id === b.id;
                    const kind = tb(b.kind === "LIFT" ? "lift" : "bay");
                    // Another car's bay: offered too, as a swap that is asked first (D2).
                    const other = !mine && b.jobId ? b.jobId : null;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        className="chip sm pd-bay-chip"
                        data-taken={other ? "" : undefined}
                        aria-pressed={mine}
                        aria-label={
                          other
                            ? t("detail.baySwapLabel", { code: b.code, plate: plateOf(other) })
                            : `${t("detail.bayLine", { code: b.code, name: b.name })}, ${kind}`
                        }
                        onClick={() => {
                          setPicking(null);
                          if (mine) return;
                          if (other) onAsk({ kind: "swap", bay: b, other });
                          else onBay(b.id, detail?.bay?.id ?? null);
                        }}
                      >
                        <strong>{b.code}</strong>
                        <span className="muted">{other ? plateOf(other) : b.name}</span>
                        {other && <Icon name="history" size={16} />}
                      </button>
                    );
                  })}
                  {(detail?.bay || standsOn) && (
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

          {["HAZIR", "ODENILDI", "TEHVIL_VERILDI"].includes(card.status) && (
            // Paid and unpaid look different, by icon and words (plan 04d, D8).
            <Row icon="cash" label={t("detail.payment")}>
              <span className="pd-row-main" data-testid="pd-payment">
                {card.status === "ODENILDI" ? (
                  <strong className="pay paid">
                    <Icon name="ok" size={18} />
                    {t("detail.paid")}
                  </strong>
                ) : (
                  <>
                    <strong className="pay unpaid">
                      <Icon name="warn" size={18} />
                      {t("detail.unpaid")}
                    </strong>
                    <span className="muted small">{t("detail.unpaidSub")}</span>
                  </>
                )}
              </span>
            </Row>
          )}

          {detail?.complaints && (
            <Row icon="chat" label={t("detail.complaint")}>
              <span className="pd-row-main">
                <span className="pd-quote">{detail.complaints}</span>
              </span>
            </Row>
          )}

          <Section
            id="pd-sec-findings"
            title={t("detail.findings")}
            count={detail?.findings.length}
          >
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

          <Section
            id="pd-sec-services"
            title={t("detail.services")}
            count={detail?.services.length}
          >
            {detail && detail.services.length === 0 && (
              <p className="muted small">{t("detail.noServices")}</p>
            )}
            {detail && detail.services.length > 0 && (
              <ul className="pd-list">
                {detail.services.map((s) => {
                  const on = new Set(s.ustas.map((u) => u.id));
                  const editing = picking === s.id;
                  return (
                    <li key={s.id} className="pd-service" data-testid="pd-service">
                      <span className="pd-service-row">
                        <span className="pd-service-text">
                          <span>{s.description}</span>
                          <span className="muted small" data-testid="service-ustas">
                            {s.ustas.map((u) => u.name).join(", ") || t("detail.noServiceUsta")}
                          </span>
                        </span>
                        {open && (
                          <button
                            type="button"
                            className="btn sm link-btn"
                            aria-expanded={editing}
                            aria-label={t("detail.serviceUstas", { service: s.description })}
                            onClick={() => setPicking(editing ? null : s.id)}
                            disabled={offline}
                          >
                            <Icon name="users" size={18} />
                            {t("detail.ustasToggle")}
                          </button>
                        )}
                      </span>
                      {editing && (
                        <span
                          id={`pd-ustas-${s.id}`}
                          className="pd-pick pd-service-pick"
                          role="group"
                          aria-label={t("detail.serviceUstas", { service: s.description })}
                        >
                          {mechanics.map((m) => {
                            const pressed = on.has(m.id);
                            // A service keeps one usta at least (U1): the last one stays.
                            const last = pressed && on.size === 1;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                className="chip sm"
                                aria-pressed={pressed}
                                disabled={offline || last}
                                title={last ? t("detail.lastUsta") : undefined}
                                onClick={() =>
                                  pressed
                                    ? onAsk({ kind: "removeUsta", service: s, usta: m })
                                    : onServiceUstas(s, [...on, m.id], "")
                                }
                              >
                                <Icon name={pressed ? "check" : "plus"} size={16} stroke={2.4} />
                                {m.name}
                              </button>
                            );
                          })}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section id="pd-sec-parts" title={t("detail.parts")} count={detail?.parts.length}>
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
            // Each status with the reason typed for it, not only its step (plan 04d, D9); the
            // last change, who and when, on the summary line.
            <details className="pd-history" data-testid="pd-history">
              <summary>
                <span>{t("detail.stepper")}</span>
                {last && (
                  <span className="muted small num">
                    {t("detail.lastChange", { who: last.by, at: formatDayTime(last.at) })}
                  </span>
                )}
              </summary>
              <ol>
                {detail.events.map((e, i) => (
                  <li key={i}>
                    <span className="pd-ev">
                      <span>{ts(e.to)}</span>
                      {e.reason && <span className="pd-ev-reason">{e.reason}</span>}
                    </span>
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
      </div>

      <footer className="pd-foot">
        {ask?.kind === "lead" ? (
          <LeadPicker
            mechanics={mechanics}
            current={lead?.id ?? null}
            onPick={pickLead}
            onCancel={() => onAsk(null)}
          />
        ) : ask?.kind === "follow" ? (
          <FollowQuestion
            from={lead?.name ?? ""}
            to={nameOf(ask.to)}
            services={ask.services}
            onAnswer={(follow) => {
              onAsk(null);
              onLead(ask.to, lead?.id ?? null, follow ? ask.services.map((s) => s.id) : []);
            }}
            onBack={() => onAsk({ kind: "lead" })}
          />
        ) : ask?.kind === "removeUsta" ? (
          <ReasonForm
            key={`${ask.service.id}-${ask.usta.id}`}
            title={t("reason.title.removeUsta", {
              name: ask.usta.name,
              service: ask.service.description,
            })}
            hint={t("reason.hintUsta")}
            onCancel={() => onAsk(null)}
            onConfirm={(reason) => {
              onAsk(null);
              const rest = ask.service.ustas.map((u) => u.id).filter((id) => id !== ask.usta.id);
              onServiceUstas(ask.service, rest, reason);
            }}
          />
        ) : ask?.kind === "swap" ? (
          <SwapQuestion
            code={ask.bay.code}
            plate={plate}
            other={plateOf(ask.other)}
            from={standsOn?.code ?? detail?.bay?.code ?? null}
            onConfirm={() => {
              onAsk(null);
              onSwap(ask.bay);
            }}
            onBack={() => onAsk(null)}
          />
        ) : ask?.kind === "releaseBay" ? (
          <ReasonForm
            key="releaseBay"
            title={t("reason.title.releaseBay")}
            hint={t("reason.hintBay")}
            quick={bayReasons(t)}
            onCancel={() => onAsk(null)}
            onConfirm={(reason) => {
              onAsk(null);
              onClearBay(reason);
            }}
          />
        ) : ask ? (
          <ReasonForm
            key={ask.move.id}
            title={t(`reason.title.${ask.move.id}`)}
            onCancel={() => onAsk(null)}
            onConfirm={(reason) => {
              onAsk(null);
              onMove(ask.move, reason);
            }}
          />
        ) : (
          <>
            {failed && (
              <div className="pd-failed" data-testid="pd-failed">
                <Icon name="error" size={20} />
                <span>
                  <strong>{t("detail.failedCheck")}</strong>
                  <span className="pd-failed-notes">
                    {failed.notes || t("detail.failedCheckNoNotes")}
                  </span>
                  {failed.at && (
                    <span className="muted small num">
                      {t("detail.failedCheckLine", {
                        at: formatDayTime(failed.at),
                        usta: failed.usta ?? t("card.noUsta"),
                      })}
                    </span>
                  )}
                </span>
              </div>
            )}
            <PrimaryAction
              primary={primary}
              jobId={card.id}
              offline={offline}
              reason={card.status === "HISSE_GOZLEYIR" ? card.statusReason : null}
              onMove={(m) => (m.kind === "reason" ? onAsk({ kind: "move", move: m }) : onMove(m))}
            />
            <div className="pd-foot-row">
              {repair && (
                // During repair the old part and the extra finding are actions of their own,
                // not hidden in the menu (plan 04d, D7; C7; R7).
                <>
                  <Link
                    className="btn sm outline"
                    href={`/is/${card.id}/kohne`}
                    data-testid="quick-removed"
                  >
                    {t("detail.removedPart")}
                  </Link>
                  <Link
                    className="btn sm outline"
                    href={`/is/${card.id}/tapinti`}
                    data-testid="quick-finding"
                  >
                    {t("detail.extraFinding")}
                  </Link>
                </>
              )}
              <details className="pd-menu">
                <summary
                  className="btn sm neutral"
                  data-testid="more"
                  aria-label={repair ? t("detail.more") : undefined}
                >
                  <Icon name="dots" size={20} />
                  {!repair && t("detail.more")}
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
                  {open && !repair && primary.kind !== "addFinding" && (
                    <Link href={`/is/${card.id}/tapinti`}>{t("moves.addFinding")}</Link>
                  )}
                  <Link href={`/is/${card.id}`}>{t("detail.fullCard")}</Link>
                  {detail && card.status !== "BAGLANDI" && (
                    <Link
                      href={`/stiker/yeni?v=${detail.vehicleId}&back=${encodeURIComponent(`/isler?id=${card.id}`)}`}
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
  reason,
  onMove,
}: {
  primary: ReturnType<typeof primaryAction>;
  jobId: string;
  offline: boolean;
  /** Why the car waits, as typed for "Hissə gözlənilir" (plan 04d, D9). */
  reason: string | null;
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
        {reason && (
          <span className="pd-wait-reason" data-testid="wait-reason">
            {t("detail.reasonLine", { reason })}
          </span>
        )}
        {/* The reason says more than the general hint; one of them is enough. */}
        {!reason && <span className="muted small">{t(`waitSub.${primary.on}`)}</span>}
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

/**
 * The lead usta, chosen in the footer (plan 04d, D1): it never scrolls out of view, and
 * the current one is always among the chips (C8).
 */
function LeadPicker({
  mechanics,
  current,
  onPick,
  onCancel,
}: {
  mechanics: { id: string; name: string }[];
  current: string | null;
  onPick: (id: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("panel");
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="pd-reason" onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <span className="pd-reason-title" id="pd-lead-title">
        {t("detail.chooseLead")}
      </span>
      <div className="pd-lead-pick" role="group" aria-labelledby="pd-lead-title">
        {mechanics.map((m, i) => (
          <button
            key={m.id}
            ref={i === 0 ? first : undefined}
            type="button"
            className="chip sm"
            aria-pressed={current === m.id}
            onClick={() => onPick(m.id)}
          >
            <Icon name="check" size={16} stroke={2.4} />
            {m.name}
          </button>
        ))}
      </div>
      <span className="muted small">{t("detail.leadHint")}</span>
      <div className="btn-row">
        <button type="button" className="btn neutral sm" onClick={onCancel}>
          {t("reason.back")}
        </button>
      </div>
    </div>
  );
}

/** The lead changes: do the services the old lead was alone on go to the new one? */
function FollowQuestion({
  from,
  to,
  services,
  onAnswer,
  onBack,
}: {
  from: string;
  to: string;
  services: Service[];
  onAnswer: (follow: boolean) => void;
  onBack: () => void;
}) {
  const t = useTranslations("panel.follow");
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => yes.current?.focus(), []);
  return (
    <div
      className="pd-reason"
      role="group"
      aria-labelledby="pd-follow-title"
      data-testid="follow-question"
      onKeyDown={(e) => e.key === "Escape" && onBack()}
    >
      <span className="pd-reason-title" id="pd-follow-title">
        {t("title", { from, to, n: services.length })}
      </span>
      <ul className="pd-follow-list">
        {services.map((s) => (
          <li key={s.id}>{s.description}</li>
        ))}
      </ul>
      <span className="muted small">{t("hint", { from })}</span>
      <button ref={yes} type="button" className="btn primary sm" onClick={() => onAnswer(true)}>
        {t("yes", { to })}
      </button>
      <div className="btn-row">
        <button type="button" className="btn neutral sm" onClick={onBack}>
          {t("back")}
        </button>
        <button type="button" className="btn outline sm" onClick={() => onAnswer(false)}>
          {t("no")}
        </button>
      </div>
    </div>
  );
}

/**
 * A drop or a pick on a bay with another car on it (plan 04d, D2): the two change places
 * only after "Yerlərini dəyiş"; "Geri" writes nothing.
 */
export function SwapQuestion({
  code,
  plate,
  other,
  from,
  className = "pd-reason",
  onConfirm,
  onBack,
}: {
  code: string;
  plate: string;
  other: string;
  /** The bay the moving car leaves, or null when it stood on none. */
  from: string | null;
  className?: string;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const t = useTranslations("panel.swap");
  const tb = useTranslations("panel.bays");
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => yes.current?.focus(), []);
  return (
    <div
      className={className}
      role="group"
      aria-label={t("title", { code, plate: other })}
      data-testid="swap-question"
      onKeyDown={(e) => e.key === "Escape" && onBack()}
    >
      <span className="pd-reason-title">{t("title", { code, plate: other })}</span>
      <span className="muted small">
        {t("hint", { plate, to: code, other, from: from ?? tb("outside") })}
      </span>
      <div className="btn-row">
        <button type="button" className="btn neutral sm" onClick={onBack}>
          {t("back")}
        </button>
        <button ref={yes} type="button" className="btn primary sm" onClick={onConfirm}>
          {t("confirm")}
        </button>
      </div>
    </div>
  );
}

/** The usual reasons for taking a car off its bay, offered as chips (an open question). */
export function bayReasons(t: (key: string) => string): string[] {
  return ["outside", "testDrive", "wash", "client"].map((k) => t(`reason.bayQuick.${k}`));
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
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="pd-section" id={id}>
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

/** One change since the formen last looked, in words (plan 04d, D9). */
function changeText(
  c: Change,
  tc: (key: string, values?: Record<string, string | number>) => string,
  ts: (status: string) => string,
): string {
  switch (c.kind) {
    case "new":
      return tc("new");
    case "status":
      return tc("status", { from: ts(c.from), to: ts(c.to) });
    case "usta":
      return c.to ? tc("usta", { to: c.to }) : tc("ustaNone");
    case "bay":
      return c.to ? tc("bay", { to: c.to }) : tc("bayNone");
    case "findings":
      return tc("findings", { n: c.added });
    case "held":
      return c.on ? tc("held") : tc("released");
    case "checked":
      return tc("checked");
    case "qcFailed":
      return tc("qcFailed");
  }
}
