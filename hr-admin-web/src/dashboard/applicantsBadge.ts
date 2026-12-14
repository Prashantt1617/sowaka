// The Applied candidates sidebar count: candidates still in New (nobody has called them yet).
// Read on load, every five minutes, and whenever the page moves a candidate or loads its list.
import { useEffect, useState } from 'react';
import { countNewApplicants } from '../services/applicants';

const refreshers = new Set<() => void>();
/** Read the count again (a candidate changed stage, or the list was just loaded). */
export function refreshApplicantsBadge() {
  for (const r of refreshers) r();
}

export function useApplicantsBadge(enabled: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) { setCount(null); return; }
    let live = true;
    const load = () => { countNewApplicants().then((n) => { if (live) setCount(n); }).catch(() => undefined); };
    load();
    refreshers.add(load);
    const timer = setInterval(load, 5 * 60_000);
    return () => { live = false; refreshers.delete(load); clearInterval(timer); };
  }, [enabled]);
  return count;
}
