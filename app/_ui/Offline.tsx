"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "./Icon";

// Offline on the tablet (plan 04d, D5). While the browser says there is no connection,
// a tap on a link or "Saxla" would only reach the browser's own error page and lose the
// screen: they are held back, look disabled, and the banner says why. What was typed stays
// in the form and in its draft (FormDraft).

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the browser reports a connection (true while rendering on the server). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

/** A link that would leave the screen (a phone number or an anchor stays usable). */
function leaves(a: HTMLAnchorElement): boolean {
  const href = a.getAttribute("href") ?? "";
  return href !== "" && !href.startsWith("#") && !/^(tel|mailto):/.test(href);
}

/**
 * Holds back navigation and form posts while offline. Marks the page (`data-offline` on
 * <html>) so links and submit buttons look disabled, and a held-back tap makes the banner
 * pulse (`data-offline-held`). Once in the tablet layout.
 */
export function OfflineGuard() {
  const online = useOnline();
  useEffect(() => {
    const root = document.documentElement;
    if (online) {
      delete root.dataset.offline;
      return;
    }
    root.dataset.offline = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hold = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      root.dataset.offlineHeld = "";
      clearTimeout(timer);
      timer = setTimeout(() => delete root.dataset.offlineHeld, 900);
    };
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (a instanceof HTMLAnchorElement && leaves(a)) hold(e);
    };
    // Capture on the window: before Next's links and React's form actions see the event.
    window.addEventListener("click", click, true);
    window.addEventListener("submit", hold, true);
    return () => {
      clearTimeout(timer);
      delete root.dataset.offline;
      delete root.dataset.offlineHeld;
      window.removeEventListener("click", click, true);
      window.removeEventListener("submit", hold, true);
    };
  }, [online]);
  return null;
}

/** "Bağlantı yoxdur" under the bar of a screen, while the browser is offline. */
export function OfflineBanner() {
  const online = useOnline();
  const t = useTranslations("ui");
  if (online) return null;
  return (
    <div className="offline-banner no-print" role="alert" data-testid="offline-banner">
      <Icon name="offline" size={20} />
      <span>{t("offline")}</span>
    </div>
  );
}
