// The filters a Suwi link opened this page on ("Team of Inderjeet ×", "Department: 3D ×"), beside the
// search box; × takes one off and the page re-filters (linkFilters.ts).
import { useStore } from '../store';
import { linkChips } from '../linkFilters';
import { chip } from './look';

export function LinkFilterChips({ view, fields }: { view: string; fields: Record<string, unknown> }) {
  const s = useStore();
  const chips = linkChips(s.linkFilters, view, fields);
  if (!chips.length) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      {chips.map((c) => (
        <button key={c.key} type="button" onClick={() => s.clearLinkFilter(c.key)} aria-label={`Remove ${c.label}`}
          style={{ ...chip(true), height: 32 }}>
          {c.label} <span aria-hidden>×</span>
        </button>
      ))}
    </div>
  );
}
