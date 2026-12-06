// A vehicle is its VIN (spec 00, sections 2 and 3a; R25).
// 17 characters, no I, O or Q. The check digit is not enforced: it is only
// mandatory for North American vehicles (plan 01, flag F7).
const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Uppercases and strips whitespace, as scanned or typed VINs often contain spaces. */
export function normalizeVin(input: string): string {
  return input.replace(/\s+/g, "").toUpperCase();
}

export function isValidVin(vin: string): boolean {
  return VIN_PATTERN.test(vin);
}

/** Why a typed VIN is not valid, so the screen can name it (plan 04d, B4). */
export type VinProblem =
  /** I, O or Q, the classic slips for 1 and 0; `fixed` reads them as digits. */
  | { kind: "letters"; found: { char: string; position: number }[]; fixed: string }
  /** Characters a VIN never has (dashes, Cyrillic letters, punctuation). */
  | { kind: "chars"; chars: string[] }
  | { kind: "length"; length: number };

const DIGIT_FOR: Record<string, string> = { I: "1", O: "0", Q: "0" };

/** The first thing wrong with a normalized VIN, or null when it is valid. */
export function vinProblem(vin: string): VinProblem | null {
  if (isValidVin(vin)) return null;
  const chars = [...new Set([...vin].filter((c) => !/[A-Z0-9]/.test(c)))];
  if (chars.length > 0) return { kind: "chars", chars };
  const found = [...vin].flatMap((char, i) =>
    char in DIGIT_FOR ? [{ char, position: i + 1 }] : [],
  );
  if (found.length > 0) {
    return { kind: "letters", found, fixed: vin.replace(/[IOQ]/g, (c) => DIGIT_FOR[c]!) };
  }
  return { kind: "length", length: vin.length };
}
