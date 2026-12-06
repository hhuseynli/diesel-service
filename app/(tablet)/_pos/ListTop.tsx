import { getTranslations } from "next-intl/server";
import { Icon } from "@/app/_ui/Icon";

/** A list page's top bar: its title and a search that reloads the page (plan 04c, K12). */
export async function ListTop({ title, q, action }: { title: string; q?: string; action: string }) {
  const t = await getTranslations("panel.lists");
  return (
    <header className="ptop">
      <h1 className="ptop-title">{title}</h1>
      <form className="psearch" role="search" action={action}>
        <Icon name="search" size={20} />
        <input
          type="search"
          name="q"
          defaultValue={q}
          aria-label={t("search")}
          placeholder={t("search")}
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
        />
      </form>
    </header>
  );
}
