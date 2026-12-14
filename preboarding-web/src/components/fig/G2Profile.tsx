// Small screen parts of the last four profile sections (Figma "App · Profile ·" Bank account and PF,
// Education and experience, ID documents, Photo): the privacy note, the photo's tips, the month field.
import { useEffect, useState, type ReactNode } from 'react';
import { G2Tick } from './icons/g2-tick';
import { G2Cross } from './icons/g2-cross';
import { G2Lock } from './icons/g2-lock';
import { monthShown, monthStored, monthText } from '../../lib/jobMonths';

/** "Only HR can see your ID documents…": the lock note on the canvas colour. */
export function G2PrivacyNote({ children }: { children: ReactNode }) {
  return <p className="fig-note g2-note"><G2Lock /><span>{children}</span></p>;
}

/** One line of "For a photo that works". */
export function G2PhotoTip({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className="g2-tip"><span className="g2-tip__mark">{ok ? <G2Tick /> : <G2Cross />}</span><span>{children}</span></span>;
}

/** A month typed as "MM / YYYY" (the design's placeholder); kept as YYYY-MM, as the month input did. */
export function G2MonthInput({ value, onChange, id, invalid }: { value: string; onChange: (v: string) => void; id?: string; invalid?: boolean }) {
  const [text, setText] = useState(monthShown(value));
  useEffect(() => { setText((t) => (monthStored(t) === value ? t : monthShown(value))); }, [value]);
  return (
    <input id={id} className="fig-input" inputMode="numeric" placeholder="MM / YYYY" maxLength={9} value={text} aria-invalid={invalid ? true : undefined}
      onChange={(e) => {
        const t = monthText(e.target.value);
        setText(t);
        onChange(monthStored(t));
      }} />
  );
}
