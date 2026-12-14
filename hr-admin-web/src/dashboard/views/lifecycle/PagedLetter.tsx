// A letter on the company's letter paper, page by page, scaled to the width it is given.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LETTER_CSS } from './letterDoc';
import { paginate, paperCss, sheetHtml } from './letterPaper';
import type { LetterPaper } from './letterPaper';

export function PagedLetter({ html, paper }: { html: string; paper: LetterPaper }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The pages are worked out again once the letter's typeface is in: its lines are a different height.
  const [fonts, setFonts] = useState(0);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => { if (live) setFonts(1); });
    return () => { live = false; };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pages = useMemo(() => paginate(html, paper, LETTER_CSS), [html, paper, fonts]);
  const scale = width ? width / paper.width : 0;
  return (
    <div ref={wrap} role="document" aria-label="Letter preview" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <style>{LETTER_CSS}{paperCss(paper)}</style>
      {scale > 0 && pages.map((p, i) => (
        <div key={i} style={{ height: paper.height * scale, borderRadius: 6, overflow: 'hidden', background: '#fff', boxShadow: '0 2px 14px rgba(20, 20, 22, 0.1)' }}>
          <div style={{ width: paper.width, transform: `scale(${scale})`, transformOrigin: '0 0' }} dangerouslySetInnerHTML={{ __html: sheetHtml(p, i, paper) }} />
        </div>
      ))}
    </div>
  );
}
