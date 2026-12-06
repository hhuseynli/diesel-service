// The workshop's own fleet, as the owner listed it (2026-12-06), and what CarImagesAPI does
// with each model (checked the same day, plan 04e). Pure, no imports: used by the picture
// chain on the server.

type Rule = { make: RegExp; model: RegExp; to: string };

/**
 * Names the workshop writes for a model, and the name the provider and the model pictures
 * know it by. Hyundai's HD35–HD78 and EX8/EX9 are the export names of the Mighty.
 */
const ALIASES: Rule[] = [
  // "H45" is how the workshop writes the HD45 (owner, 2026-12-06).
  { make: /^hyundai$/, model: /^(hd ?(35|45|65|72|78)|h ?45|ex ?[89])\b/, to: "Mighty" },
  { make: /^hyundai$/, model: /^h ?-?100\b/, to: "H100" },
  { make: /^(mercedes|mercedes-?benz)$/, model: /^ateko\b/, to: "Atego" },
  { make: /^(mercedes|mercedes-?benz)$/, model: /^aksu?r\b/, to: "Axor" },
  { make: /^(mercedes|mercedes-?benz)$/, model: /^e[ -]?class/, to: "E-Class" },
  { make: /^(mercedes|mercedes-?benz)$/, model: /^c[ -]?class/, to: "C-Class" },
  { make: /^ford$/, model: /^custom\b/, to: "Transit Custom" },
  { make: /^ford$/, model: /^connect\b/, to: "Transit Connect" },
  { make: /^lada$/, model: /^largu(s|se)\b/, to: "Largus" },
  // Written "R200" in the workshop: the L200 pickup (owner, 2026-12-06).
  { make: /^mitsubishi$/, model: /^r ?200\b/, to: "L200" },
];

/**
 * Models CarImagesAPI has no picture for, or would match to the wrong vehicle (its "N-Series"
 * answer is an Isuzu i-Series pickup). Never asked: they take the workshop's own picture, or
 * the logo.
 */
const NOT_AT_PROVIDER: Rule[] = [
  { make: /^isuzu$/, model: /^(n[kpqm]r|npk|n-?series|elf|forward|giga|fvr|ftr)/, to: "" },
  { make: /^mitsubishi$/, model: /^(canter|fuso)/, to: "" },
  {
    make: /^(mercedes|mercedes-?benz)$/,
    model: /^(atego|ateko|axor|aksu?r|actros|arocs|antos|econic|unimog|zetros)/,
    to: "",
  },
  {
    make: /^hyundai$/,
    model: /^(hd ?(120|160|170|210|250|260|270)|county|xcient|universe|aero)/,
    to: "",
  },
];

/** Truck models the provider does have, so they are asked like cars and vans. */
const TRUCKS_AT_PROVIDER: Rule[] = [{ make: /^hyundai$/, model: /^mighty\b/, to: "" }];

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function matches(rules: Rule[], make: string, model: string): Rule | undefined {
  const mk = key(make);
  const md = key(model);
  return rules.find((r) => r.make.test(mk) && r.model.test(md));
}

/** The model as the provider and the model pictures name it ("HD78" → "Mighty"). */
export function canonicalModel(make: string, model: string): string {
  return matches(ALIASES, make, model)?.to ?? model.trim();
}

/** False for models the provider lacks or would picture wrongly. */
export function atProvider(make: string, model: string): boolean {
  return !matches(NOT_AT_PROVIDER, make, model);
}

/** A truck the provider pictures well (the Mighty), asked although it is a truck. */
export function truckAtProvider(make: string, model: string): boolean {
  return Boolean(matches(TRUCKS_AT_PROVIDER, make, model));
}
