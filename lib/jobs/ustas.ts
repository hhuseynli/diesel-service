// Who works on a job (plan 04d, D1): the job's usta is its lead, and every record defaults
// to him; other ustas (an apprentice) are added to the services they actually work on.
// Pure, so the panel, the forms and lib/intake share one definition. `service_mechanics`
// stays the pay record (plan 04b), and the database still decides (0033, 0035).

/** Two sets of ustas are the same, whatever the order. */
export function sameUstas(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((id) => y.has(id));
}

/** Who joins and who leaves when a service's ustas go from `current` to `wanted`. */
export function ustaChange(
  current: readonly string[],
  wanted: readonly string[],
): { joining: string[]; leaving: string[] } {
  const now = new Set(current);
  const next = new Set(wanted);
  return {
    joining: [...next].filter((id) => !now.has(id)),
    leaving: [...now].filter((id) => !next.has(id)),
  };
}

/**
 * The ustas on a new service: the ones ticked, else the usta who found it (who is the lead
 * unless the formen said otherwise). A service never ends up with nobody.
 */
export function serviceUstas(finder: string, ticked: readonly string[]): string[] {
  const chosen = [...new Set(ticked)];
  return chosen.length > 0 ? chosen : [finder];
}

/**
 * The services that follow a lead change: those whose only usta is the old lead. A service
 * where someone else works too was arranged on purpose, and stays as it is.
 */
export function soleLeadServices<S extends { ustas: readonly { id: string }[] }>(
  services: readonly S[],
  lead: string | null,
): S[] {
  if (!lead) return [];
  return services.filter((s) => s.ustas.length === 1 && s.ustas[0]!.id === lead);
}

/**
 * The finding form's two choices, linked (plan 04d, C3): the service's ustas follow the
 * finder until the formen changes them himself, so the service never takes an usta other
 * than the one shown.
 */
export function followFinder(
  finder: string | null,
  service: readonly string[],
  changedByHand: boolean,
): string[] {
  if (changedByHand) return [...service];
  return finder ? [finder] : [];
}
