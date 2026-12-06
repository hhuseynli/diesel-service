// Truck or car, for the icon a vehicle gets when no picture is known (plan 04e, V2). Used on
// the server and in the browser: no imports.

/** Makes that build only trucks and buses (upper case, without spaces or hyphens). */
const TRUCK_MAKES = new Set([
  "DAF",
  "MAN",
  "SCANIA",
  "IVECO",
  "KAMAZ",
  "MAZ",
  "KRAZ",
  "URAL",
  "RENAULTTRUCKS",
  "HOWO",
  "SINOTRUK",
  "SHACMAN",
  "FAW",
  "DONGFENG",
  "FOTON",
  "HINO",
  "TATRA",
  "ASTRA",
  "KENWORTH",
  "PETERBILT",
  "FREIGHTLINER",
  "MACK",
  "WESTERNSTAR",
  "INTERNATIONAL",
  "BELAZ",
  "NEOPLAN",
  "SETRA",
  "OTOKAR",
  "TEMSA",
  "ISUZUTRUCKS",
]);

/** Truck and bus models of makes that also build cars (Mercedes-Benz, Volvo, Isuzu, …). */
const TRUCK_MODEL =
  /^(actros|arocs|antos|atego|axor|econic|unimog|zetros|sk|lk|ng|fh|fm|fmx|fl|fe|fl6|nh|vnl|elf|npr|nqr|nmr|npk|forward|giga|canter|fuso|hd(?=\d)|county|mighty|xcient|daily|eurocargo|stralis|trakker|tgx|tgs|tgl|tgm|tga|xf|cf|lf|xg|kerax|premium|magnum|midlum|gazelle|gazon|valdai|travego|tourismo|citaro|intouro|conecto)(?=$|[\s\d./-])/i;

export type VehicleKind = "truck" | "car";

/**
 * The icon for a vehicle. Unknown makes and models count as trucks: they are most of the
 * workshop's work.
 */
export function vehicleKind(make: string | null, model: string | null): VehicleKind {
  const m = (make ?? "").toUpperCase().replace(/[\s.\-_/]/g, "");
  if (m === "") return "truck";
  if (TRUCK_MAKES.has(m)) return "truck";
  if (model && TRUCK_MODEL.test(model.trim())) return "truck";
  return "car";
}
