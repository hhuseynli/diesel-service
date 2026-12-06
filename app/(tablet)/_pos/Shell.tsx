import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { signOutAction } from "@/app/actions";
import { Brand } from "@/app/_ui/Brand";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { OfflineBanner } from "@/app/_ui/Offline";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { initials } from "@/lib/format";
import { staffMember } from "@/lib/intake/queries";

// The formen panel's shell (plan 04c, K12): the sidebar on the left, the work on the right.
// Under 1360 px the sidebar is a rail of icons, each named for screen readers and touch.

const NAV: { key: Section; href: string; icon: IconName }[] = [
  { key: "board", href: "/isler", icon: "board" },
  { key: "ustas", href: "/ustalar", icon: "wrench" },
  { key: "clients", href: "/musteriler", icon: "users" },
  { key: "vehicles", href: "/avtomobiller", icon: "car" },
  { key: "history", href: "/tarixce", icon: "history" },
];

export type Section = "board" | "ustas" | "clients" | "vehicles" | "history";

export async function Shell({ active, children }: { active: Section; children: ReactNode }) {
  const user = await requireSessionUser();
  const me = await staffMember(getDb(), user.userId);
  const t = await getTranslations("panel.nav");
  const tr = await getTranslations("roles");
  const tu = await getTranslations("ui");
  return (
    <div className="pos">
      <nav className="pos-nav" aria-label={t("label")}>
        <Link href="/isler" className="pos-brand" aria-label={tu("toBoard")}>
          <Brand />
        </Link>
        <ul className="pos-links">
          {NAV.map((n) => (
            <li key={n.key}>
              <Link
                href={n.href}
                className="pos-link"
                aria-current={n.key === active ? "page" : undefined}
                title={t(n.key)}
              >
                <Icon name={n.icon} size={24} />
                <span className="pos-link-text">{t(n.key)}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="pos-me">
          <span className="avatar" aria-hidden="true">
            {initials(me.name)}
          </span>
          <span className="pos-me-text">
            <strong>{me.name}</strong>
            {me.role && <small>{tr(me.role)}</small>}
          </span>
          <form action={signOutAction}>
            <button type="submit" className="pos-lock" aria-label={tu("lock")} title={tu("lock")}>
              <Icon name="lock" size={20} />
            </button>
          </form>
        </div>
      </nav>
      <main className="pos-main">
        {/* The board has its own banner, which also covers a server it cannot reach. */}
        {active !== "board" && <OfflineBanner />}
        {children}
      </main>
    </div>
  );
}
