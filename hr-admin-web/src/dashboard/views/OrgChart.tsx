// People › Org chart — the company as a tree that reads left to right, on a
// canvas you can zoom and drag.
//
// The head of the company sits on the left. Their reports stack in a column
// beside them, each joined to the head by its own curve, and each report's
// team is the next column along. Siblings stack, so the card above someone is
// never their manager — the curve says who is — and a big team makes the chart
// taller rather than wider, which is the way a screen scrolls.
//
// The tree is whoever reports to whom: anyone without a manager on the roster
// is a root, and everyone else hangs off theirs. A cycle in the data (A reports
// to B reports to A) would otherwise recurse forever, so nodes are only ever
// visited once and anyone left over is shown as their own root rather than
// silently dropped.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import { useStore } from '../store';
import { Avatar, Loadable, SkeletonPage } from '../ui';
import './people.css';
import type { Emp } from '../seed';

type OrgNode = {
  id: string;
  /** A group of helpers or guards under one manager, folded into one card ('helpers' | 'guards'). */
  group?: 'helpers' | 'guards';
  name: string;
  title: string;
  team: string;
  photoUrl: string;
  children: OrgNode[];
};

// ── geometry ─────────────────────────────────────────────────────────────
const ROOT_W = 288;
const ROOT_H = 78;
const LEAD_W = 288;
const LEAD_H = 78;
const MEMBER_W = 288;
const MEMBER_H = 78;
/** Room between one level and the next, where the curves run. */
const LINK_W = 84;
/** Between siblings, and a little more between one team and the next. */
const GAP = 12;
const TEAM_GAP = 22;
const ROOT_GAP = 96;
const PAD = 72;
/** More reports than this and the root's fan out on both sides of them. */
const SPLIT_AT = 8;

const sizeAt = (depth: number): [number, number] =>
  depth === 0 ? [ROOT_W, ROOT_H] : depth === 1 ? [LEAD_W, LEAD_H] : [MEMBER_W, MEMBER_H];
/** The widest a card grows for a long name. */
const MAX_W = 560;
let measurer: CanvasRenderingContext2D | null = null;
const textWidth = (text: string, font: string): number => {
  if (!measurer) measurer = document.createElement('canvas').getContext('2d');
  if (!measurer) return text.length * 8;
  measurer.font = `${font} ${getComputedStyle(document.body).fontFamily}`;
  return measurer.measureText(text).width;
};
const widths = new Map<string, number>();
/** A card as wide as its name needs (the title wraps), never narrower than the usual card. */
function widthOf(n: OrgNode, depth: number): number {
  const key = `${n.id}|${n.name}|${n.title}|${depth}`;
  const held = widths.get(key);
  if (held) return held;
  const under = headcount(n);
  const text = Math.max(textWidth(n.name, '500 15px'), Math.min(textWidth(n.title, '12.5px'), 200));
  const buttons = under > 0 ? 12 + 30 + 12 + 26 + String(under).length * 8 + 16 : 0;
  const w = Math.min(MAX_W, Math.max(sizeAt(depth)[0], Math.ceil(4 + 14 + 44 + 12 + text + buttons + 14 + 6)));
  widths.set(key, w);
  return w;
}
const kindAt = (depth: number): Box['kind'] => (depth === 0 ? 'root' : depth === 1 ? 'lead' : 'row');

/** Where a person's card ended up on the canvas. */
type Box = { node: OrgNode; x: number; y: number; w: number; h: number; kind: 'root' | 'lead' | 'row' };
type Line = { d: string; strong?: boolean };
type Link = { x1: number; y1: number; x2: number; y2: number; strong: boolean };
type Layout = { boxes: Box[]; lines: Line[]; width: number; height: number };

/**
 * The roster as a tree. Roots are people with no manager on the roster — the
 * head of the company in practice, but anyone whose manager has left counts
 * too, which is better than hiding them.
 */
/** Helpers and guards, by designation (a supervisor or in-charge of guards is not one). */
const GROUPS: { key: 'helpers' | 'guards'; name: string; test: RegExp }[] = [
  { key: 'helpers', name: 'Helpers', test: /\bhelper\b/i },
  { key: 'guards', name: 'Guards', test: /\b(guard|security)\b/i },
];
const NOT_IN_GROUP = /supervisor|head|in-?charge|manager|officer|executive|admin/i;

function buildTree(emps: Emp[], grouped: Set<'helpers' | 'guards'> = new Set()): OrgNode[] {
  const byId = new Map(emps.map((e) => [e.id, e]));
  const childrenOf = new Map<string, Emp[]>();
  const roots: Emp[] = [];
  for (const person of emps) {
    const managerId = person.managerId && byId.has(person.managerId) ? person.managerId : '';
    if (!managerId || managerId === person.id) roots.push(person);
    else childrenOf.set(managerId, [...(childrenOf.get(managerId) ?? []), person]);
  }
  const seen = new Set<string>();
  const toNode = (person: Emp): OrgNode => {
    seen.add(person.id);
    const reports = (childrenOf.get(person.id) ?? [])
      .filter((child) => !seen.has(child.id))
      // Managers first, so the people who head sub-teams sit at the top of a
      // column, then everyone else by name.
      .sort((a, b) => {
        const aHas = (childrenOf.get(a.id) ?? []).length > 0 ? 0 : 1;
        const bHas = (childrenOf.get(b.id) ?? []).length > 0 ? 0 : 1;
        return aHas - bHas || a.name.localeCompare(b.name);
      });
    // Helpers and guards under this person fold into one card each, opened like a team.
    const kept: Emp[] = [];
    const bunches = new Map<'helpers' | 'guards', Emp[]>();
    for (const r of reports) {
      const g = GROUPS.find((x) => grouped.has(x.key) && x.test.test(r.role ?? '') && !NOT_IN_GROUP.test(r.role ?? '') && (childrenOf.get(r.id) ?? []).length === 0);
      if (g) bunches.set(g.key, [...(bunches.get(g.key) ?? []), r]); else kept.push(r);
    }
    const groups: OrgNode[] = GROUPS.filter((g) => (bunches.get(g.key) ?? []).length > 0).map((g) => {
      const members = bunches.get(g.key)!;
      return { id: `group:${g.key}:${person.id}`, group: g.key, name: g.name, title: `${members.length} ${members.length === 1 ? 'person' : 'people'}`, team: '', photoUrl: '', children: members.map(toNode) };
    });
    return {
      id: person.id,
      name: person.name,
      title: person.role || 'Team member',
      team: person.team === '—' ? '' : person.team,
      photoUrl: person.photoUrl,
      children: [...kept.map(toNode), ...groups],
    };
  };
  const tree = roots.sort((a, b) => a.name.localeCompare(b.name)).map(toNode);
  const orphans = emps.filter((e) => !seen.has(e.id)).map(toNode);
  return [...tree, ...orphans];
}

/**
 * Helpers or guards on their own: each head who has some becomes a centre, with every one of
 * them linked to that head and nobody else on the canvas. Heads with the most come first.
 */
function buildGroupRoots(emps: Emp[], key: 'helpers' | 'guards'): OrgNode[] {
  const g = GROUPS.find((x) => x.key === key)!;
  const byId = new Map(emps.map((e) => [e.id, e]));
  const under = new Map<string, Emp[]>();
  for (const e of emps) {
    if (!g.test.test(e.role ?? '') || NOT_IN_GROUP.test(e.role ?? '')) continue;
    const head = e.managerId && byId.has(e.managerId) ? e.managerId : '';
    under.set(head, [...(under.get(head) ?? []), e]);
  }
  const leaf = (e: Emp): OrgNode => ({ id: e.id, name: e.name, title: e.role || 'Team member', team: e.team === '—' ? '' : e.team, photoUrl: e.photoUrl, children: [] });
  return [...under].sort((a, b) => b[1].length - a[1].length).map(([headId, members]) => {
    const head = byId.get(headId);
    const children = members.sort((a, b) => a.name.localeCompare(b.name)).map(leaf);
    return head
      ? { id: head.id, name: head.name, title: head.role || 'Team member', team: head.team === '—' ? '' : head.team, photoUrl: head.photoUrl, children }
      : { id: `group:${key}:none`, group: key, name: `${g.name} with no manager`, title: `${members.length} ${members.length === 1 ? 'person' : 'people'}`, team: '', photoUrl: '', children };
  });
}

/** Everyone under a node, however deep. */
const headcount = (n: OrgNode): number => n.children.reduce((sum, k) => sum + (k.group ? 0 : 1) + headcount(k), 0);

/**
 * Tidy tree, rotated: depth runs outward from the root, siblings stack top to
 * bottom. A node's span is the taller of its own card and its children's
 * spans laid end to end; children are stacked inside that span and the parent
 * centred on them. Each link is a cubic curve leaving the parent's edge and
 * arriving at the child's, so a team fans out from one point and there is no
 * doubt whose team it is.
 *
 * A manager with many reports would make one very tall column, so past
 * SPLIT_AT their reports are dealt onto both sides — the chart grows outward
 * instead of downward, and the space either side of the root gets used.
 */
function layout(roots: OrgNode[], collapsed: Set<string>): Layout {
  const boxes: Box[] = [];
  const links: Link[] = [];
  const kids = (n: OrgNode) => (collapsed.has(n.id) ? [] : n.children);

  const spans = new Map<string, number>();
  const span = (n: OrgNode, depth: number): number => {
    const own = sizeAt(depth)[1] + GAP;
    const children = kids(n).reduce((sum, k) => sum + span(k, depth + 1), 0);
    const total = Math.max(own, children + (children ? TEAM_GAP : 0));
    spans.set(n.id, total);
    return total;
  };

  /** Stacks a run of children beside a parent, on one side, and links them. */
  const stack = (parent: Box, list: OrgNode[], depth: number, top: number, dir: 1 | -1) => {
    let cy = top;
    for (const k of list) {
      const cw = widthOf(k, depth);
      const cx = dir > 0 ? parent.x + parent.w + LINK_W : parent.x - LINK_W - cw;
      const child = place(k, depth, cx, cy, dir);
      links.push({
        x1: dir > 0 ? parent.x + parent.w : parent.x, y1: parent.y + parent.h / 2,
        x2: dir > 0 ? child.x : child.x + child.w, y2: child.y + child.h / 2,
        strong: depth === 1,
      });
      cy += spans.get(k.id) ?? 0;
    }
  };

  const place = (n: OrgNode, depth: number, x: number, top: number, dir: 1 | -1): Box => {
    const [, h] = sizeAt(depth);
    const w = widthOf(n, depth);
    const ks = kids(n);
    let total = spans.get(n.id) ?? h + GAP;

    // Past the split, deal reports onto both sides, each side taking the next
    // report while it is the shorter — so the two columns end up level. Only
    // the root has both sides free: anyone deeper already has their own
    // manager on one side, and dealing half a team that way lands it on top
    // of the neighbouring columns.
    if (depth === 0 && ks.length > SPLIT_AT) {
      const right: OrgNode[] = [], left: OrgNode[] = [];
      let rs = 0, ls = 0;
      for (const k of ks) {
        const sp = spans.get(k.id) ?? 0;
        if (rs <= ls) { right.push(k); rs += sp; } else { left.push(k); ls += sp; }
      }
      total = Math.max(h + GAP, Math.max(rs, ls) + TEAM_GAP);
      spans.set(n.id, total);
      const self: Box = { node: n, x, y: top + (total - h) / 2, w, h, kind: kindAt(depth) };
      boxes.push(self);
      stack(self, right, depth + 1, top + (total - rs) / 2, 1);
      stack(self, left, depth + 1, top + (total - ls) / 2, -1);
      return self;
    }

    const childrenSpan = ks.reduce((sum, k) => sum + (spans.get(k.id) ?? 0), 0);
    const self: Box = { node: n, x, y: top + (total - h) / 2, w, h, kind: kindAt(depth) };
    boxes.push(self);
    stack(self, ks, depth + 1, top + (total - childrenSpan) / 2, dir);
    return self;
  };

  let top = PAD;
  for (const root of roots) {
    const total = span(root, 0);
    // The root's own span has to allow for a split before anything is placed.
    place(root, 0, 0, top, 1);
    top += (spans.get(root.id) ?? total) + ROOT_GAP;
  }

  // Everything was placed with the root at x = 0; shift it into the canvas.
  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const dx = PAD - minX;
  for (const b of boxes) b.x += dx;
  const c = LINK_W / 2;
  const lines: Line[] = links.map((l) => {
    const x1 = l.x1 + dx, x2 = l.x2 + dx;
    const bend = x2 >= x1 ? c : -c;
    return { d: `M ${x1} ${l.y1} C ${x1 + bend} ${l.y1}, ${x2 - bend} ${l.y2}, ${x2} ${l.y2}`, strong: l.strong };
  });
  return { boxes, lines, width: maxX - minX + PAD * 2, height: top - ROOT_GAP + PAD };
}

/** The node with this id, wherever it sits. */
function findNode(roots: OrgNode[], id: string): OrgNode | null {
  for (const r of roots) {
    if (r.id === id) return r;
    const hit = findNode(r.children, id);
    if (hit) return hit;
  }
  return null;
}

/** Every manager above a node, so a search hit can be uncovered. */
function ancestorsOf(roots: OrgNode[], id: string): string[] {
  const path: string[] = [];
  const walk = (n: OrgNode, trail: string[]): boolean => {
    if (n.id === id) { path.push(...trail); return true; }
    return n.children.some((k) => walk(k, [...trail, n.id]));
  };
  roots.some((r) => walk(r, []));
  return path;
}

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2;
/** Fit-to-screen stops here: smaller than this and names cannot be read. */
const FIT_MIN = 0.6;
/** …and no bigger than this, or a five-person company becomes a poster. */
const FIT_MAX = 1.35;

/** Waits for the shared lists this page reads before drawing it. */
export function OrgChart() {
  const s = useStore();
  return (
    <Loadable state={s.listState('employees')} onRetry={() => void s.reload()} skeleton={<SkeletonPage rows={6} cols={3} />}>
      <OrgChartBody />
    </Loadable>
  );
}

function OrgChartBody() {
  const { emps, user, setEmpDrawerId, orgChartFocus, setOrgChartFocus } = useStore();
  // Helpers and guards start folded into one card per manager; a button shows them one by one.
  const [grouped, setGrouped] = useState<Set<'helpers' | 'guards'>>(() => new Set(['helpers', 'guards']));
  const fullRoots = useMemo(() => buildTree(emps, grouped), [emps, grouped]);
  const flipGroup = (g: 'helpers' | 'guards') => setGrouped((prev) => { const next = new Set(prev); if (next.has(g)) next.delete(g); else next.add(g); return next; });
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');

  // Centring on a manager makes them the root of what is drawn: their team
  // fans out on both sides of them the way the head's does, which no card
  // deeper in the tree can do in place — one of its sides is always facing
  // its own manager. The chain above them stays on screen as a trail.
  const [focusId, setFocusId] = useState<string | null>(orgChartFocus);
  // Consumed on arrival, so the next plain visit opens on the whole org.
  useEffect(() => { if (orgChartFocus) setOrgChartFocus(null); }, [orgChartFocus, setOrgChartFocus]);
  /** Where each centring came from, so the spotlight on the centre card steps back. */
  const focusStack = useRef<(string | null)[]>([]);
  const focused = useMemo(() => (focusId ? findNode(fullRoots, focusId) : null), [fullRoots, focusId]);
  // Everyone, or helpers / guards alone around their heads.
  const [tab, setTab] = useState<'all' | 'helpers' | 'guards'>('all');
  const groupRoots = useMemo(() => (tab === 'all' ? [] : buildGroupRoots(emps, tab)), [emps, tab]);
  const roots = useMemo(() => (tab !== 'all' ? groupRoots : focused ? [focused] : fullRoots), [tab, groupRoots, focused, fullRoots]);
  const trail = useMemo(
    () => (focused ? [...ancestorsOf(fullRoots, focused.id).map((id) => findNode(fullRoots, id)), focused].filter((n): n is OrgNode => !!n) : []),
    [fullRoots, focused],
  );

  const chart = useMemo(() => layout(roots, collapsed), [roots, collapsed]);
  const managers = useMemo(() => emps.filter((e) => emps.some((o) => o.managerId === e.id)).length, [emps]);
  const teams = useMemo(() => new Set(emps.map((e) => e.team).filter((t) => t && t !== '—')).size, [emps]);

  /** Every manager below the roots: what "Collapse teams" folds. */
  const foldable = useMemo(() => {
    const ids = new Set<string>();
    const walk = (n: OrgNode, depth: number) => {
      if (depth > 0 && n.children.length) ids.add(n.id);
      n.children.forEach((k) => walk(k, depth + 1));
    };
    roots.forEach((r) => walk(r, 0));
    return ids;
  }, [roots]);

  // Teams start folded: the first screen is the head and their leads, and a
  // team opens when someone asks for it rather than all thirty at once.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || roots.length === 0) return;
    seeded.current = true;
    setCollapsed(new Set(foldable));
  }, [roots, foldable]);

  // A group card starts folded, whenever it appears.
  useEffect(() => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      const walk = (n: OrgNode) => { if (n.group) next.add(n.id); n.children.forEach(walk); };
      fullRoots.forEach(walk);
      return next.size === prev.size ? prev : next;
    });
  }, [fullRoots]);

  // ── search ────────────────────────────────────────────────────────────
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!needle) return new Set<string>();
    const hit = (n: OrgNode) =>
      n.name.toLowerCase().includes(needle) || n.title.toLowerCase().includes(needle) || n.team.toLowerCase().includes(needle);
    const ids = new Set<string>();
    const walk = (n: OrgNode) => { if (hit(n)) ids.add(n.id); n.children.forEach(walk); };
    roots.forEach(walk);
    return ids;
  }, [needle, roots]);

  useEffect(() => {
    if (matches.size === 0) return;
    // A match folded away under its manager is no use; open the way to it.
    setCollapsed((prev) => {
      const next = new Set(prev);
      for (const id of matches) ancestorsOf(roots, id).forEach((a) => next.delete(a));
      return next.size === prev.size ? prev : next;
    });
  }, [matches, roots]);

  // ── zoom and pan ──────────────────────────────────────────────────────
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  const fit = () => {
    const box = viewport.current?.getBoundingClientRect();
    if (!box || chart.width === 0 || box.width < 100 || box.height < 100) return;
    // Fill the viewport: a small company scales up to use the room, a large
    // one scales down to fit, within the range where cards still read well.
    const scale = Math.max(FIT_MIN, Math.min(box.width / chart.width, box.height / chart.height, FIT_MAX));
    setView({
      scale,
      x: Math.max(0, (box.width - chart.width * scale) / 2),
      y: Math.max(0, (box.height - chart.height * scale) / 2),
    });
  };
  // Until someone moves the view themselves, it keeps fitting: the page is
  // still settling its height when the chart first appears, and a fit taken
  // against a half-sized viewport leaves the chart hugging the top.
  const interacted = useRef(false);
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useLayoutEffect(() => {
    if (chart.boxes.length === 0 || !seeded.current || interacted.current) return;
    fitRef.current();
  }, [chart]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (!interacted.current) fitRef.current(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** Scales about a point in viewport coordinates, so what is under the cursor stays put. */
  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    interacted.current = true;
    setView((v) => {
      const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.scale * factor));
      const box = viewport.current?.getBoundingClientRect();
      const px = cx ?? (box?.width ?? 0) / 2;
      const py = cy ?? (box?.height ?? 0) / 2;
      const k = scale / v.scale;
      return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  };

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // React registers wheel listeners as passive, and a passive listener cannot
    // stop the page from scrolling — so this one is attached by hand.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - box.left, e.clientY - box.top);
      } else {
        interacted.current = true;
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onMouseDown = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    const move = (ev: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (Math.hypot(dx, dy) > 4) { d.moved = true; interacted.current = true; }
      if (d.moved) setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      // Cleared on the next tick so a card's click handler can still tell a
      // drag from a click.
      setTimeout(() => { drag.current = null; }, 0);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const goTo = (b: Box) => {
    const box = viewport.current?.getBoundingClientRect();
    if (!box) return;
    setView((v) => ({
      ...v,
      x: box.width / 2 - (b.x + b.w / 2) * v.scale,
      y: box.height / 2 - (b.y + b.h / 2) * v.scale,
    }));
  };
  useEffect(() => {
    if (matches.size === 0) return;
    const first = chart.boxes.find((b) => matches.has(b.node.id));
    if (first) goTo(first);
  }, [matches, chart]);

  // Folding a column shifts the columns beside it; the card that was clicked
  // is kept where it was on screen so the cursor is still over it.
  const anchor = useRef<{ id: string; x: number; y: number; opening: boolean } | null>(null);
  const toggle = (id: string) => {
    interacted.current = true;
    const b = chart.boxes.find((q) => q.node.id === id);
    if (b) anchor.current = { id, x: b.x, y: b.y, opening: collapsed.has(id) };
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    const b = chart.boxes.find((q) => q.node.id === a.id);
    const box = viewport.current?.getBoundingClientRect();
    if (!b || !box) return;
    if (!a.opening) {
      // Folded: keep the card under the cursor while its neighbours reflow.
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx || dy) setView((v) => ({ ...v, x: v.x - dx * v.scale, y: v.y - dy * v.scale }));
      return;
    }
    // Opened: the team is what they asked to see, so make sure it is on screen
    // — the card and its reports together, zoomed out only if they need it.
    const ids = new Set(b.node.children.map((k) => k.id));
    const group = chart.boxes.filter((q) => q.node.id === b.node.id || ids.has(q.node.id));
    const gx1 = Math.min(...group.map((q) => q.x)) - 24, gy1 = Math.min(...group.map((q) => q.y)) - 24;
    const gx2 = Math.max(...group.map((q) => q.x + q.w)) + 24, gy2 = Math.max(...group.map((q) => q.y + q.h)) + 24;
    setView((v) => {
      const scale = Math.max(ZOOM_MIN, Math.min(v.scale, box.width / (gx2 - gx1), box.height / (gy2 - gy1)));
      // Pan only as far as needed: if the group already fits on screen, leave it.
      let x = v.x, y = v.y;
      if (scale !== v.scale) {
        x = box.width / 2 - ((gx1 + gx2) / 2) * scale;
        y = box.height / 2 - ((gy1 + gy2) / 2) * scale;
      } else {
        if (gx2 * scale + x > box.width) x = box.width - gx2 * scale;
        if (gx1 * scale + x < 0) x = -gx1 * scale;
        if (gy2 * scale + y > box.height) y = box.height - gy2 * scale;
        if (gy1 * scale + y < 0) y = -gy1 * scale;
      }
      return { scale, x, y };
    });
  }, [chart]);

  const openPerson = (id: string) => {
    if (drag.current?.moved) return;
    setEmpDrawerId(id);
  };

  /** Re-roots the chart on a person: their reports showing, sub-teams folded, view refitted. */
  const focusOn = (id: string | null, remember = true) => {
    const node = id ? findNode(fullRoots, id) : null;
    if (remember) focusStack.current.push(focusId);
    setFocusId(node ? node.id : null);
    const ids = new Set<string>();
    const walk = (n: OrgNode, depth: number) => {
      if (depth > 0 && n.children.length) ids.add(n.id);
      n.children.forEach((k) => walk(k, depth + 1));
    };
    (node ? [node] : fullRoots).forEach((r) => walk(r, 0));
    setCollapsed(ids);
    setQuery('');
    anchor.current = null;
    interacted.current = false;
  };
  /** Everyone, or helpers / guards alone: all open, search cleared, view refitted. */
  const pickTab = (k: 'all' | 'helpers' | 'guards') => {
    if (k === tab) return;
    setTab(k);
    setQuery('');
    anchor.current = null;
    interacted.current = false;
    if (k === 'all') focusOn(null, false); else { setFocusId(null); focusStack.current = []; setCollapsed(new Set()); }
  };
  /** The spotlight on the centre card: back to wherever the chart was before. */
  const focusBack = () => {
    const prev = focusStack.current.pop();
    focusOn(prev === undefined ? null : prev, false);
  };

  return (
    <div style={fullBleed}>
      <div style={headerBar}>
        <div style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
          <div style={{ fontSize: 16.4, fontWeight: 500, lineHeight: 1.5, color: 'var(--ink)' }}>
            {user?.company ?? 'Organisation'} chart
          </div>
          <div style={{ fontSize: 11.7, lineHeight: 1.5, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
            {tab === 'all'
              ? `${emps.length} people · ${managers} managers · ${teams} departments`
              : `${groupRoots.reduce((n, r) => n + r.children.length, 0)} ${tab} · under ${groupRoots.length} ${groupRoots.length === 1 ? 'head' : 'heads'}`}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', minWidth: 0 }}>
          <div style={searchWrap}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a person, role or team"
              style={searchInput}
            />
            {matches.size > 0 && <span style={matchCount}>{matches.size}</span>}
          </div>
          <div role="group" aria-label="Who to show" style={{ display: 'inline-flex', padding: 3, borderRadius: 999, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            {([['all', 'Everyone'], ['helpers', 'Helpers'], ['guards', 'Guards']] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={tab === k} onClick={() => pickTab(k)}
                style={{ border: 0, borderRadius: 999, padding: '7px 14px', font: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer', background: tab === k ? 'var(--ink)' : 'transparent', color: tab === k ? 'var(--surface)' : 'var(--ink-2)' }}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'all' && GROUPS.map((g) => (
            <button key={g.key} type="button" className="pd-btn" aria-pressed={grouped.has(g.key)} onClick={() => flipGroup(g.key)}
              style={grouped.has(g.key) ? { background: 'var(--ink)', color: 'var(--surface)', borderColor: 'var(--ink)' } : undefined}>
              {grouped.has(g.key) ? `${g.name} grouped` : `Group ${g.name.toLowerCase()}`}
            </button>
          ))}
          <button type="button" className="pd-btn" onClick={() => { const groups = new Set<string>(); const walk = (n: OrgNode) => { if (n.group) groups.add(n.id); n.children.forEach(walk); }; roots.forEach(walk); setCollapsed(groups); }}>Expand all</button>
          <button type="button" className="pd-btn" onClick={() => setCollapsed(new Set(foldable))}>Collapse teams</button>
        </div>
      </div>

      <div ref={viewport} onMouseDown={onMouseDown} style={canvas}>
        {roots.length === 0 ? (
          <div style={{ padding: '60px 24px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 13.5 }}>
            {tab === 'all' ? 'Nobody on the roster yet.' : `No ${tab} on the roster.`}
          </div>
        ) : (
          <div
            style={{
              position: 'absolute', left: 0, top: 0,
              width: chart.width, height: chart.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              transformOrigin: '0 0', willChange: 'transform',
            }}
          >
            <svg width={chart.width} height={chart.height} style={{ position: 'absolute', inset: 0, overflow: 'visible' }} aria-hidden>
              {chart.lines.map((l, i) => (
                <path key={i} d={l.d} fill="none" stroke="var(--line-2)" strokeWidth={2} strokeLinecap="round" />
              ))}
            </svg>
            {chart.boxes.map((b) => {
              const shared = {
                node: b.node,
                open: !collapsed.has(b.node.id),
                dimmed: needle.length > 0 && !matches.has(b.node.id),
                highlighted: matches.has(b.node.id),
                onOpen: () => (b.node.group ? toggle(b.node.id) : openPerson(b.node.id)),
                onToggle: () => toggle(b.node.id),
                // The head of the full chart is already the centre; anyone
                // else with a team can become it.
                onFocus: b.node.group || tab !== 'all' ? undefined : b.kind === 'root' && !focused && fullRoots.length === 1 ? undefined : b.node.id === focusId ? focusBack : () => focusOn(b.node.id),
                focusActive: b.node.id === focusId,
              };
              return (
                <div key={b.node.id} style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h }}>
                  {b.kind === 'row' ? <Row {...shared} /> : <HeadCard {...shared} root={b.kind === 'root'} />}
                </div>
              );
            })}
          </div>
        )}

        {tab === 'all' && focused && (
          <div style={trailBar} onMouseDown={(e) => e.stopPropagation()}>
            <button type="button" style={trailBtn} onClick={() => focusOn(null)}>
              {user?.company ?? 'Everyone'}
            </button>
            {trail.map((n, i) => (
              <span key={n.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: 'var(--ink-4)' }}>›</span>
                {i === trail.length - 1
                  ? <span style={{ ...trailBtn, color: 'var(--ink)', cursor: 'default' }}>{n.name}</span>
                  : <button type="button" style={trailBtn} onClick={() => focusOn(n.id)}>{n.name}</button>}
              </span>
            ))}
          </div>
        )}
        <div style={zoomBar} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" style={zoomBtn} onClick={() => zoomAt(1 / 1.25)} title="Zoom out">−</button>
          <button type="button" style={zoomLabel} onClick={() => { interacted.current = false; fit(); }} title="Fit to screen">{Math.round(view.scale * 100)}%</button>
          <button type="button" style={zoomBtn} onClick={() => zoomAt(1.25)} title="Zoom in">+</button>
        </div>
        <div style={hint}>Drag to move · ⌘ + scroll to zoom · click a person for their profile</div>
      </div>
    </div>
  );
}

// ── cards ────────────────────────────────────────────────────────────────

type CardProps = {
  node: OrgNode; open: boolean; dimmed: boolean; highlighted: boolean;
  onOpen: () => void; onToggle: () => void;
  /** Absent on the head of the full chart, which is the centre already. */
  onFocus?: () => void;
  /** This card is the centre: its spotlight is lit, and pressing it steps back. */
  focusActive?: boolean;
};

/**
 * The spotlight: makes this person the centre of what is drawn. Lit on the
 * card that is the centre, where pressing it steps back to the view before.
 */
function FocusButton({ onFocus, active }: { onFocus: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onFocus(); }}
      title={active ? 'Back to the previous view' : 'Spotlight their team'}
      aria-label={active ? 'Back to the previous view' : 'Spotlight their team'}
      style={{ ...focusBtn, ...(active ? focusBtnActive : {}) }}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="3.5" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      </svg>
    </button>
  );
}

/** The fold toggle, showing how many people sit under this person. */
function CountToggle({ under, open, onToggle }: { under: number; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      title={open ? 'Fold this team' : 'Show this team'}
      aria-expanded={open}
      style={{ ...countBtn, ...(open ? countBtnOpen : {}) }}
    >
      {under}
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
        style={{ marginLeft: 2, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} aria-hidden>
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  );
}

/** The avatar with an "open profile" badge that shows when the card is hovered. */
function AvatarWithOpen({ node, size, font, onOpen }: { node: OrgNode; size: number; font: number; onOpen: () => void }) {
  // A group of helpers or guards: a people mark, and no profile to open.
  if (node.group) {
    return (
      <div aria-hidden style={{ flexShrink: 0, width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="8" r="3" /><path d="M3.5 19c.5-3 2.7-5 5.5-5s5 2 5.5 5" /><circle cx="17" cy="9" r="2.4" /><path d="M16 14.2c2.4.1 4 1.8 4.5 4.8" />
        </svg>
      </div>
    );
  }
  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <Avatar name={node.name} size={size} font={font} src={node.photoUrl} />
      <button
        type="button"
        className="oc-open"
        onClick={(e) => { e.stopPropagation(); onOpen(); }}
        title="Open profile"
        aria-label="Open profile"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M7 17 17 7M9 7h8v8" />
        </svg>
      </button>
    </div>
  );
}

/** The head of the company, and each lead at the top of a column. */
function HeadCard({ node, root, open, dimmed, highlighted, onOpen, onToggle, onFocus, focusActive }: CardProps & { root: boolean }) {
  const under = headcount(node);
  return (
    <div
      className="oc-card"
      onClick={onOpen}
      style={{
        ...headCard, ...(root ? rootCard : {}), ...(highlighted ? highlightCard : {}),
        opacity: dimmed ? 0.35 : 1, height: '100%',
      }}
    >
      <AvatarWithOpen node={node} size={44} font={15.5} onOpen={onOpen} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={nameStyle}>{node.name}</div>
        <div style={{ ...titleStyle, whiteSpace: 'normal', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{node.title}</div>
      </div>
      {under > 0 && onFocus && <FocusButton onFocus={onFocus} active={focusActive} />}
      {under > 0 && <CountToggle under={under} open={open} onToggle={onToggle} />}
    </div>
  );
}

/** One person in a team list. Managers within the list get a fold toggle. */
function Row({ node, open, dimmed, highlighted, onOpen, onToggle, onFocus, focusActive }: CardProps) {
  const under = headcount(node);
  return (
    <div
      className="oc-card"
      onClick={onOpen}
      style={{ ...rowCard, ...(highlighted ? highlightCard : {}), opacity: dimmed ? 0.35 : 1, height: '100%' }}
    >
      <AvatarWithOpen node={node} size={44} font={15.5} onOpen={onOpen} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={nameStyle}>{node.name}</div>
        <div style={{ ...titleStyle, whiteSpace: 'normal', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{node.title}</div>
      </div>
      {under > 0 && onFocus && <FocusButton onFocus={onFocus} active={focusActive} />}
      {under > 0 && <CountToggle under={under} open={open} onToggle={onToggle} />}
    </div>
  );
}

// ── styles ───────────────────────────────────────────────────────────────
// Fill the rest of the content area as one card (the page leaves 40px
// below; the chart takes most of it).
const fullBleed: CSSProperties = {
  marginBottom: -24,
  height: 'calc(100% + 24px)',
  minHeight: 480,
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--surface)',
  border: '1px solid transparent',
  borderRadius: 22,
  boxShadow: '0 1px 2px rgba(20,20,22,.05), 0 6px 20px -6px rgba(20,20,22,.14)',
  overflow: 'hidden',
};
const headerBar: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '10px 16px', flexWrap: 'wrap', padding: '16px 18px',
  borderBottom: '1px solid var(--line)', flexShrink: 0,
  // Solid: this bar carries text, and a company backdrop can be dark.
  background: 'var(--surface)',
};
const canvas: CSSProperties = {
  flex: 1, position: 'relative', overflow: 'hidden', userSelect: 'none', cursor: 'grab',
  backgroundColor: 'var(--surface-2)',
  backgroundImage: 'radial-gradient(var(--line-2) 1px, transparent 1px)',
  backgroundSize: '22px 22px',
};
const searchWrap: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6, background: 'var(--surface)', color: 'var(--ink-3)',
  border: '1px solid var(--line-2)', borderRadius: 999, padding: '0 12px', height: 40, width: 250, boxSizing: 'border-box',
};
const searchInput: CSSProperties = {
  flex: 1, minWidth: 0, height: '100%', border: 0, outline: 0, background: 'transparent',
  fontSize: 13.5, color: 'var(--ink)', fontFamily: 'inherit',
};
const matchCount: CSSProperties = {
  fontSize: 11.5, fontWeight: 700, color: 'var(--accent-ink)', background: 'var(--accent-soft)', borderRadius: 99, padding: '2px 8px', whiteSpace: 'nowrap',
};
const zoomBar: CSSProperties = {
  position: 'absolute', right: 14, bottom: 14, display: 'flex', alignItems: 'center', background: 'var(--surface)',
  border: '1px solid var(--line)', borderRadius: 12, boxShadow: '0 4px 14px -6px rgba(20,16,60,.18)', overflow: 'hidden',
};
const zoomBtn: CSSProperties = {
  minWidth: 38, height: 36, padding: '0 8px', border: 0, background: 'transparent', cursor: 'pointer', fontSize: 15, fontWeight: 700, color: 'var(--ink-2)', fontFamily: 'inherit',
};
const zoomLabel: CSSProperties = {
  height: 36, minWidth: 56, padding: '0 8px', border: 0, borderLeft: '1px solid var(--line)', borderRight: '1px solid var(--line)',
  background: 'transparent', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', fontFamily: 'inherit',
};
const hint: CSSProperties = {
  position: 'absolute', left: 16, bottom: 16, fontSize: 12, color: 'var(--ink-3)', fontWeight: 400, pointerEvents: 'none',
  background: 'color-mix(in srgb, var(--surface) 85%, transparent)', borderRadius: 99, padding: '4px 10px',
};

const headCard: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 12, boxSizing: 'border-box', padding: '12px 14px',
  borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)',
  boxShadow: '0 4px 14px -6px rgba(20,16,60,.18)', cursor: 'pointer', transition: 'opacity .2s, box-shadow .2s, border-color .2s',
};
const rootCard: CSSProperties = {
  border: '2px solid var(--accent)', boxShadow: '0 10px 26px -10px color-mix(in srgb, var(--accent) 45%, transparent)',
};
const rowCard: CSSProperties = { ...headCard };
const highlightCard: CSSProperties = { border: '2px solid var(--warn)', background: 'var(--warn-bg)' };
const nameStyle: CSSProperties = {
  fontSize: 15, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.5, whiteSpace: 'nowrap',
};
const titleStyle: CSSProperties = {
  fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};
const countBtn: CSSProperties = {
  flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2, height: 26, boxSizing: 'border-box', fontSize: 12, fontWeight: 800,
  fontFamily: 'inherit', color: 'var(--ink-2)', background: 'var(--surface-2)', border: '1px solid var(--line)',
  borderRadius: 99, padding: '0 6px 0 9px', cursor: 'pointer',
};
const countBtnOpen: CSSProperties = { color: 'var(--accent-ink)', background: 'var(--accent-soft)', border: '1px solid transparent' };
const focusBtn: CSSProperties = {
  flexShrink: 0, width: 30, height: 30, borderRadius: 9, display: 'inline-grid', placeItems: 'center',
  color: 'var(--ink-2)', background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', padding: 0,
};
const focusBtnActive: CSSProperties = {
  color: 'var(--on-accent)', background: 'var(--accent)', border: '1px solid var(--accent)',
};
const trailBar: CSSProperties = {
  position: 'absolute', left: 16, top: 14, zIndex: 3, display: 'flex', alignItems: 'center', gap: 4,
  background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '5px 10px',
  boxShadow: '0 4px 14px -6px rgba(20,16,60,.18)', fontSize: 13, fontWeight: 700,
};
const trailBtn: CSSProperties = {
  border: 0, background: 'transparent', color: 'var(--accent-ink)', fontSize: 13, fontWeight: 700,
  cursor: 'pointer', fontFamily: 'inherit', padding: '2px 4px',
};
