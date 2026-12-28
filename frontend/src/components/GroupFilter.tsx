// group-filter-version: 1
import { NO_GROUP } from "../deviceGroups";

type GroupFilterProps = {
  value: string;
  onChange: (value: string) => void;
  groups: [string, number][];
  ungrouped: number;
};

const STYLES = `
.dg-filter { display: inline-flex; align-items: center; gap: 8px; }
.dg-filter label { font-size: 0.9rem; color: var(--tp-text-soft, #9aa8b6); }
.dg-badge { display: inline-block; margin-top: 4px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--tp-line-soft, #1e2b3a); font-size: 0.75rem; color: var(--tp-text-soft, #9aa8b6); }
.dg-edit { margin-top: 6px; padding: 2px 10px; border-radius: 8px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: transparent; color: var(--tp-text-soft, #9aa8b6); font: inherit; font-size: 0.8rem; cursor: pointer; }
.dg-edit:hover { color: inherit; border-color: var(--tp-text-muted, #9aa8b6); }
.dg-filter select { min-height: 40px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-surface, transparent); color: inherit; font: inherit; max-width: 220px; }
`;

/** A drop-down to show only one group of PCs. Shown only once at least one group exists. */
export default function GroupFilter({ value, onChange, groups, ungrouped }: GroupFilterProps) {
  if (groups.length === 0) {
    return null;
  }

  return (
    <div className="dg-filter">
      <style>{STYLES}</style>
      <label htmlFor="dg-filter-select">Group</label>
      <select id="dg-filter-select" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">All groups</option>
        {groups.map(([name, count]) => (
          <option key={name} value={name}>
            {name} ({count})
          </option>
        ))}
        {ungrouped > 0 && <option value={NO_GROUP}>No group ({ungrouped})</option>}
      </select>
    </div>
  );
}

/** The small group label shown under a PC's name. */
export function GroupBadge({ name }: { name: string }) {
  return (
    <span className="dg-badge">
      <style>{STYLES}</style>
      {name}
    </span>
  );
}

/** The small "Edit" link under a PC's name on the Devices list. */
export function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="dg-edit"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <style>{STYLES}</style>
      Edit
    </button>
  );
}