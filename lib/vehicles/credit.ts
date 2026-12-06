// The credit a Wikimedia Commons picture carries (plan 04f, M2, M3): its author, its licence
// and the licence's link, and the file's page on Commons. Pure, no imports: the panel shows
// it in the browser too.

export interface PictureCredit {
  author: string;
  /** The author's page, when the file names one. */
  authorUrl: string | null;
  licence: string;
  licenceUrl: string;
  /** The file's page on Wikimedia Commons. */
  sourceUrl: string;
}

/**
 * Licences a picked photo may have: CC0, public domain, CC BY and CC BY-SA in any version,
 * ported ones included ("CC BY 3.0 de"). Non-commercial (NC), no-derivatives (ND) and
 * anything else ("Copyrighted free use", unknown) are left out.
 */
const FREE_LICENCE =
  /^(cc0( 1\.0)?|public domain|cc by(-sa)? \d(\.\d)?( [a-z]{2,3}(-[a-z]{2,4})?)?)$/i;

export function isFreeLicence(name: string): boolean {
  return FREE_LICENCE.test(name.trim().replace(/\s+/g, " "));
}

const httpUrl = (value: string | null, host?: string): boolean => {
  if (!value || value.length > 1000 || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    if (host) return url.protocol === "https:" && url.hostname === host;
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

/** Why a credit cannot be stored, or null when it can (the database checks it too, 0043). */
export function creditProblem(credit: PictureCredit): string | null {
  const author = credit.author.trim();
  if (author.length < 1 || author.length > 300) return "A Commons picture needs its author";
  if (!isFreeLicence(credit.licence)) return `Not a free licence: ${credit.licence}`;
  if (!httpUrl(credit.licenceUrl)) return "A Commons picture needs its licence's link";
  if (!httpUrl(credit.sourceUrl, "commons.wikimedia.org")) {
    return "A Commons picture needs its file page on commons.wikimedia.org";
  }
  if (credit.authorUrl !== null && !httpUrl(credit.authorUrl)) return "Not a link: author";
  return null;
}
