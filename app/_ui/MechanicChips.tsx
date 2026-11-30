import { Icon } from "./Icon";

/**
 * Choose the mechanic for this action (R3): one chip per mechanic, the job's preselected.
 * `multiple` lets several be ticked, for the ustas on a service (plan 04b, U1).
 */
export function MechanicChips({
  staff,
  selected,
  required = true,
  name = "mechanicId",
  multiple = false,
}: {
  staff: { id: string; name: string }[];
  selected: string | string[] | null;
  required?: boolean;
  name?: string;
  multiple?: boolean;
}) {
  const preselected = new Set(
    Array.isArray(selected)
      ? selected
      : [selected ?? (staff.length === 1 ? staff[0]!.id : null)].filter(Boolean),
  );
  return (
    <div className="chips">
      {staff.map((m) => (
        <label key={m.id} className="chip">
          <input
            type={multiple ? "checkbox" : "radio"}
            name={name}
            value={m.id}
            defaultChecked={preselected.has(m.id)}
            required={required && !multiple}
          />
          <Icon name="check" size={16} stroke={2.4} />
          {m.name}
        </label>
      ))}
    </div>
  );
}
