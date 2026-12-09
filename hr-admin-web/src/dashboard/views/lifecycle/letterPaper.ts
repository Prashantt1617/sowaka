// A company's own letter paper: the page they print letters on (their header,
// footer and watermark), drawn behind every letter. The letter is split into
// pages that fit between the paper's header and footer; the first page takes
// the paper's first page, the rest its continuation page. The preview and the
// PDF are both made from these same pages, so they read alike.
//
// A company without letter paper keeps the plain letter (letterDoc.ts) untouched.

export type LetterPaper = {
  /** The first page and the continuation page, as pictures of the whole page. */
  first: string;
  next: string;
  /** The page in px as it is laid out (96 to the inch), and in points for the PDF. */
  width: number; height: number;
  widthPt: number; heightPt: number;
  /** Where the words may go, in px from each edge: clear of the header, the footer and the side marks. */
  side: number;
  firstTop: number; firstBottom: number;
  nextTop: number; nextBottom: number;
};

const PAPERS: Record<string, LetterPaper> = {
  // Credwise Advisors (9 Dec 2026; first tried on Sowaka Demo): "Letter Head with Continuation.pdf", US Letter,
  // its two pages at 200 to the inch.
  credwise: {
    first: '/brand/letter/credwise-first.jpg',
    next: '/brand/letter/credwise-next.jpg',
    width: 816, height: 1056, widthPt: 612, heightPt: 792,
    side: 72, firstTop: 174, firstBottom: 150, nextTop: 150, nextBottom: 150,
  },
};

/** The company's letter paper by org id, if it has one. */
export function letterPaperOf(org: string | undefined): LetterPaper | undefined {
  return org ? PAPERS[org.toLowerCase()] : undefined;
}

/** On letter paper the page is see-through (the watermark shows), the type a size up, and an annexure starts its own page plainly. */
export function paperCss(paper: LetterPaper): string {
  return `
  .lf-sheet { position: relative; width: ${paper.width}px; height: ${paper.height}px; background: #fff; overflow: hidden; color-scheme: light; box-sizing: border-box; }
  .lf-sheet > .lf-sheet-bg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; }
  .lf-sheet > .lf-sheet-in { position: absolute; left: ${paper.side}px; right: ${paper.side}px; }
  .lf-sheet .lf-page { background: transparent; font-size: 14px; overflow-wrap: anywhere; }
  .lf-sheet .lf-head { border-bottom: 0; padding-bottom: 0; margin-bottom: 16px; }
  .lf-sheet .lf-ref { color: #4E4E56; font-size: 12px; }
  .lf-sheet .lf-annex { margin-top: 0; padding-top: 0; border-top: 0; }
  .lf-sheet .lf-body > :first-child, .lf-sheet .lf-annex > :first-child { margin-top: 0; }
  .lf-sheet .lf-annex td.n, .lf-sheet .lf-annex th.n { font-variant-numeric: normal; }
  .lf-sheet .lf-list { list-style: none; margin: 0 0 12px; padding: 0 0 0 26px; }
  .lf-sheet .lf-list > li { position: relative; }
  .lf-sheet .lf-list > li > .lf-num { position: absolute; left: -26px; width: 20px; text-align: right; }
`;
}

const abs = (src: string) => { try { return new URL(src, window.location.origin).href; } catch { return src; } };

/** One page on the paper: the picture of the page, the words over it. */
export function sheetHtml(page: string, index: number, paper: LetterPaper): string {
  const top = index === 0 ? paper.firstTop : paper.nextTop;
  const bottom = index === 0 ? paper.firstBottom : paper.nextBottom;
  return `<div class="lf-sheet"><img class="lf-sheet-bg" src="${abs(index === 0 ? paper.first : paper.next)}" alt=""><div class="lf-sheet-in" style="top:${top}px;bottom:${bottom}px">${page}</div></div>`;
}

/** A piece of the letter that stays whole on a page, and the wrappers it sits in (the body, a list). */
type Unit = { el: Element; path: Element[]; top: number; bottom: number; breakBefore: boolean };

const SPLITS = new Set(['OL', 'UL']);
const WRAPS = new Set(['DIV', 'SECTION', 'ARTICLE', 'BLOCKQUOTE']);

function unitsOf(page: Element, tall: number): Unit[] {
  const units: Unit[] = [];
  const add = (el: Element, path: Element[], breakBefore: boolean) => {
    const r = el.getBoundingClientRect();
    units.push({ el, path, top: r.top, bottom: r.bottom, breakBefore });
  };
  const walk = (parent: Element, path: Element[], breakFirst: boolean) => {
    // Words typed straight into the body (no paragraph around them) become a paragraph, so they can be placed.
    for (const n of [...parent.childNodes]) {
      if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim()) {
        const p = document.createElement('p');
        n.replaceWith(p);
        p.appendChild(n);
      }
    }
    let first = breakFirst;
    for (const el of [...parent.children]) {
      const open = el.children.length > 0
        && (SPLITS.has(el.tagName) || (WRAPS.has(el.tagName) && el.getBoundingClientRect().height > tall));
      // A list's numbers and bullets are written out (pageHtml): the PDF does not draw the browser's own.
      if (open && SPLITS.has(el.tagName) && getComputedStyle(el).listStyleType !== 'none') el.classList.add('lf-list');
      if (open) walk(el, [...path, el], first);
      else add(el, path, first);
      first = false;
    }
  };
  for (const child of [...page.children]) {
    if (child.classList.contains('lf-body')) walk(child, [child], false);
    // An annexure after a letter starts its own page; on its own (Annexure A alone, the checklist) it follows the reference line.
    else if (child.classList.contains('lf-annex')) walk(child, [child], Boolean(page.querySelector('.lf-body')));
    else add(child, [], false);
  }
  return units;
}

/** A page's pieces back inside copies of their wrappers; a numbered list carried over keeps counting. */
function pageHtml(units: Unit[]): string {
  const page = document.createElement('div');
  page.className = 'lf-page';
  const open: Array<{ src: Element; copy: Element }> = [];
  for (const u of units) {
    let i = 0;
    while (i < open.length && i < u.path.length && open[i].src === u.path[i]) i++;
    open.length = i;
    for (; i < u.path.length; i++) {
      const src = u.path[i];
      const copy = src.cloneNode(false) as Element;
      if (src.tagName === 'OL') {
        const at = [...src.children].indexOf(i === u.path.length - 1 ? u.el : u.path[i + 1]);
        if (at > 0) copy.setAttribute('start', String(((src as HTMLOListElement).start || 1) + at));
      }
      (i > 0 ? open[i - 1].copy : page).appendChild(copy);
      open.push({ src, copy });
    }
    const piece = u.el.cloneNode(true) as Element;
    const list = u.path[u.path.length - 1];
    if (list && list.classList.contains('lf-list') && piece.tagName === 'LI') {
      const num = document.createElement('span');
      num.className = 'lf-num';
      num.textContent = list.tagName === 'OL' ? `${((list as HTMLOListElement).start || 1) + [...list.children].indexOf(u.el)}.` : '•';
      piece.prepend(num);
    }
    (open.length ? open[open.length - 1].copy : page).appendChild(piece);
  }
  return page.outerHTML;
}

/**
 * The letter (letterInner's HTML) as pages that fit the paper: each paragraph, table and list item stays
 * whole and moves to the next page when it would run into the footer; an annexure starts a new page.
 */
export function paginate(inner: string, paper: LetterPaper, css: string): string[] {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none';
  host.innerHTML = `<style>${css}${paperCss(paper)}</style><div class="lf-sheet" style="height:auto;overflow:visible"><div class="lf-sheet-in" style="position:static;margin:0 ${paper.side}px">${inner}</div></div>`;
  document.body.appendChild(host);
  try {
    const page = host.querySelector('.lf-page');
    if (!page) return [inner];
    // A little room spare, for the space a table or heading keeps above itself at the top of a page.
    const roomFirst = paper.height - paper.firstTop - paper.firstBottom - 12;
    const roomNext = paper.height - paper.nextTop - paper.nextBottom - 12;
    const units = unitsOf(page, roomNext / 3);
    const pages: Unit[][] = [[]];
    let start = units[0]?.top ?? 0;
    let room = roomFirst;
    for (const u of units) {
      const cur = pages[pages.length - 1];
      if (cur.length && (u.breakBefore || u.bottom - start > room)) {
        pages.push([u]);
        start = u.top;
        room = roomNext;
      } else cur.push(u);
    }
    return pages.map(pageHtml);
  } finally {
    host.remove();
  }
}

/** The letter on its paper as a PDF: each page drawn as it shows in the preview, the paper's own size. */
export async function paperPdf(inner: string, paper: LetterPaper, css: string): Promise<Blob> {
  // html2canvas and jsPDF are what html2pdf itself draws with; fetched the first time a PDF is made.
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]).catch(() => {
    throw new Error('The dashboard was updated. Refresh the page and try again.');
  });
  await document.fonts?.ready;
  const pages = paginate(inner, paper, css);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;pointer-events:none';
  host.innerHTML = `<style>${css}${paperCss(paper)}</style>${pages.map((p, i) => sheetHtml(p, i, paper)).join('')}`;
  document.body.appendChild(host);
  try {
    const loaded = await Promise.all([...host.querySelectorAll('img')].map((img) => img.decode().then(() => true, () => false)));
    if (!loaded[0]) throw new Error('The letter paper could not be loaded. Check your connection and try again.');
    const pdf = new jsPDF({ unit: 'pt', format: [paper.widthPt, paper.heightPt], orientation: 'portrait', compress: true });
    const sheets = [...host.querySelectorAll<HTMLElement>('.lf-sheet')];
    for (let i = 0; i < sheets.length; i++) {
      const canvas = await html2canvas(sheets[i], { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false });
      if (i > 0) pdf.addPage([paper.widthPt, paper.heightPt], 'portrait');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, paper.widthPt, paper.heightPt);
    }
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}
