// Where the tablet returns after the PIN (plan 04d, D5): the screen the formen was on when
// it locked. The path comes from the browser, so only the tablet's own screens are let
// through: never another site, never sign-in or the office screens.

const SCREENS = [
  /^\/isler$/,
  /^\/qebul$/,
  /^\/is\/[0-9a-f-]{36}(\/(tapinti|kohne|yoxlama|tehvil|ustalar))?$/,
  /^\/ustalar$/,
  /^\/musteriler$/,
  /^\/avtomobiller$/,
  /^\/tarixce$/,
  /^\/stiker\/(yeni|[0-9a-f]{32})$/,
];

/** The path itself when it is a tablet screen, else null. */
export function safeReturnPath(path: string | null | undefined): string | null {
  if (!path || path.length > 600) return null;
  const m = /^(\/[A-Za-z0-9/-]*)(\?[\w=&%.+-]*)?$/.exec(path);
  if (!m || !SCREENS.some((re) => re.test(m[1]!))) return null;
  return path;
}
