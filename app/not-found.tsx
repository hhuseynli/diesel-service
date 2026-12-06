import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Icon } from "./_ui/Icon";

// An address that leads nowhere (an old link, a cancelled job's screen), in Azerbaijani
// instead of Next's English 404 (plan 04d, D5).
export default async function NotFound() {
  const t = await getTranslations("app.notFound");
  return (
    <main className="screen">
      <div className="centered">
        <div className="card narrow center">
          <span className="round-icon">
            <Icon name="search" size={36} />
          </span>
          <h1 className="h-screen">{t("title")}</h1>
          <p className="muted">{t("body")}</p>
          <Link href="/" className="btn primary lg block">
            {t("home")}
          </Link>
        </div>
      </div>
    </main>
  );
}
