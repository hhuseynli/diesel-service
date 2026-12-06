"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { releasePending } from "./drafts";
import { Icon } from "./Icon";
import { useOnline } from "./Offline";

/**
 * The screen when a page or a save failed (plan 04d, D5), in Azerbaijani instead of Next's
 * English one. A save that never arrived is unsent input again: "Yenidən cəhd et" redraws
 * the screen and its draft comes back (FormDraft).
 */
export function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("app.error");
  const online = useOnline();
  useEffect(() => {
    console.error(error);
    void releasePending(location.pathname);
  }, [error]);
  return (
    <main className="centered">
      <div className="card narrow center" role="alert">
        <span className="round-icon">
          <Icon name={online ? "error" : "offline"} size={36} />
        </span>
        <h1 className="h-screen">{online ? t("title") : t("offlineTitle")}</h1>
        <p className="muted">{online ? t("body") : t("offlineBody")}</p>
        <p className="muted">{t("kept")}</p>
        <button type="button" className="btn primary lg block" onClick={retry}>
          {t("retry")}
        </button>
        <Link href="/isler" className="btn outline lg block">
          {t("toBoard")}
        </Link>
      </div>
    </main>
  );
}
