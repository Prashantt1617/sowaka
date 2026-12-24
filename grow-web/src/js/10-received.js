/* Grow › Received (the app's received/received_screen.dart and received_api.dart), and a
 * manager's view of one of their people (manage/person_screen.dart, route 'person').
 *
 * Every number and word comes from the server (GET /grow/received, or GET /grow/people/:id
 * for a report). Nothing about the company (groups, shares, minimum replies) is assumed here.
 */
(function () {
  'use strict';
  var h = G.h;

  // ─── What the server sent (received_api.dart) ───────────────────────────────

  var KEYS = ['manager', 'team', 'stakeholders', 'collaborators', 'self'];
  /** The short name on the wheel. */
  var SHORT = { manager: 'Manager', team: 'Team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', self: 'Self-review' };
  /** The name in sentences and the "adds up" sheet. */
  var TITLE = { manager: 'Your manager', team: 'Your team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', self: 'Self-review' };
  /** The plural used in "From 4 stakeholders". */
  var PEOPLE = { manager: 'manager', team: 'your team', stakeholders: 'stakeholders', collaborators: 'collaborators', self: 'self-review' };

  function isMap(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function keyOf(raw) { return KEYS.indexOf(raw) >= 0 ? raw : null; }
  function num(raw) { return typeof raw === 'number' && isFinite(raw) ? raw : null; }
  function int(raw) { return typeof raw === 'number' && isFinite(raw) ? Math.trunc(raw) : 0; }
  function str(raw) { return typeof raw === 'string' && raw.trim() ? raw : null; }
  function maps(raw) { return Array.isArray(raw) ? raw.filter(isMap) : []; }
  function text(raw) { return raw == null ? '' : String(raw); }
  function words(raw) { return Array.isArray(raw) ? raw.filter(function (w) { return typeof w === 'string' && w.trim(); }) : []; }

  function parseQuestion(j) {
    var summary = isMap(j.summary) ? j.summary : null;
    return {
      id: text(j.id), text: text(j.text), score: num(j.score) || 0,
      tag: j.tag === 'strength' ? 'strength' : j.tag === 'grow' ? 'grow' : 'well',
      summary: summary ? str(summary.text) : null, fromComments: summary ? int(summary.fromComments) : 0,
    };
  }
  function parsePerson(j) {
    return {
      name: str(j.name), initials: str(j.initials), photoUrl: str(j.photoUrl), role: str(j.role),
      anonymous: j.anonymous === true, index: int(j.index), of: int(j.of),
      answers: maps(j.answers).map(function (a) { return { question: text(a.question), score: num(a.score) || 0, comment: str(a.comment) }; }),
    };
  }
  function parseGroupMonth(j) {
    var key = keyOf(j.key);
    if (!key) return null;
    var summary = isMap(j.summary) ? j.summary : null;
    return {
      key: key, status: j.status === 'ready' ? 'ready' : j.status === 'waiting' ? 'waiting' : 'none',
      replies: int(j.replies), asked: typeof j.asked === 'number' ? Math.trunc(j.asked) : null, needed: int(j.needed), score: num(j.score),
      questions: maps(j.questions).map(parseQuestion), people: maps(j.people).map(parsePerson),
      strengths: summary ? words(summary.strengths) : [], grow: summary ? words(summary.grow) : [],
    };
  }
  function parseMonth(j) {
    return {
      period: text(j.period), overall: num(j.overall),
      shares: maps(j.shares).filter(function (s) { return keyOf(s.key); }).map(function (s) { return { key: s.key, share: int(s.share), score: num(s.score) || 0 }; }),
      groups: maps(j.groups).map(parseGroupMonth).filter(Boolean),
    };
  }
  function parseData(j) {
    return {
      enabled: j.enabled === true,
      /** False until HR has set up which groups count and how much. */
      setUp: j.setUp === true,
      /** The groups on this person's wheel, in order. */
      groups: maps(j.groups).filter(function (g) { return keyOf(g.key); }).map(function (g) { return { key: g.key, named: g.named === true, weight: num(g.weight) || 0 }; }),
      /** Groups HR switched off. */
      off: Array.isArray(j.off) ? j.off.map(keyOf).filter(Boolean) : [],
      /** Released months, oldest first. */
      months: maps(j.months).map(parseMonth),
      /** Before the first month: when the open window closes (YYYY-MM-DD). */
      firstClosesOn: str(j.firstClosesOn),
    };
  }
  function groupOf(month, key) {
    for (var i = 0; i < month.groups.length; i++) if (month.groups[i].key === key) return month.groups[i];
    return null;
  }

  // ─── Words ──────────────────────────────────────────────────────────────────

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /** 'December 2026' from '2026-12'. */
  function monthLong(period) {
    var parts = String(period).split('-');
    var m = parseInt(parts.length > 1 ? parts[1] : '', 10);
    if (isNaN(m)) m = 1;
    return MONTHS[Math.min(11, Math.max(0, m - 1))] + ' ' + parts[0];
  }
  /** 'Dec 2026' from '2026-12'. */
  function monthShort(period) { return monthLong(period).substring(0, 3) + ' ' + String(period).split('-')[0]; }
  /** 'Dec' from '2026-12'. */
  function monthName(period) { return monthLong(period).substring(0, 3); }
  /** '31 Dec 2026' from '2026-12-31'. */
  function dayLong(date) {
    var parts = String(date).split('-');
    if (parts.length !== 3) return date;
    var m = parseInt(parts[1], 10), d = parseInt(parts[2], 10);
    if (isNaN(m)) m = 1;
    return (isNaN(d) ? parts[2] : d) + ' ' + MONTHS[Math.min(11, Math.max(0, m - 1))].substring(0, 3) + ' ' + parts[0];
  }
  function score(v) { return Number(v).toFixed(1); }
  function firstName(name) { return String(name || '').trim().split(/\s+/)[0]; }
  function joinNames(names) {
    if (!names.length) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return names[0] + ' and ' + names[1];
    return names.slice(0, names.length - 1).join(', ') + ' and ' + names[names.length - 1];
  }
  /** The person's first name in their manager's view; null for the person's own. */
  function subjectFirstOf(name) {
    if (name == null || !String(name).trim()) return null;
    return String(name).trim().split(/\s+/)[0];
  }
  /** "your" for the person's own view, "Riya’s" in their manager's. */
  function whose(subjectName) {
    var first = subjectFirstOf(subjectName);
    return first == null ? 'your' : first + '’s';
  }
  function countLabel(info, m) {
    if (!m || m.status === 'none') return 'No feedback yet';
    if (info.key === 'manager') return 'Monthly review';
    if (m.status === 'waiting') return m.replies + ' of ' + m.needed + ' · not yet';
    return m.replies === 1 ? '1 reply' : m.replies + ' replies';
  }

  // ─── Small pieces ───────────────────────────────────────────────────────────

  /**
   * The app's _t(). Its words sit inside the app's Material body text, so a line with no height
   * of its own takes that style's (1.43 of the size), as it takes its letter spacing (see the styles).
   */
  function t(size, weight, color, height) {
    return G.gt(size, weight, color, height || Math.round(size * 143) / 100);
  }
  /**
   * t() for a line of words standing on its own (not sharing a line with others). A browser sets
   * a line's letters on whole points, which at these sizes lands them most of a point above the app's.
   */
  var SETTLE = { 11: '.75px', 16: '.9px', 18: '1px' };
  function t1(size, weight, color) {
    var s = t(size, weight, color);
    if (SETTLE[size]) { s.position = 'relative'; s.top = SETTLE[size]; }
    return s;
  }
  function gap(px) { return h('div', { style: { height: px + 'px', flex: 'none' } }); }
  function img(key, size, cls) {
    return h('img', { class: cls || null, src: G.asset(key), alt: '', draggable: 'false', style: { width: size + 'px', height: size + 'px', objectFit: 'contain', flex: 'none' } });
  }
  var SUWI = 'icons/suwi_octopus.webp';

  /** A group's picture: the design's icon, or for a self-review the person's initials. */
  function groupIcon(key, size, subjectName) {
    if (key === 'self') {
      var initials = String(subjectName || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join('');
      return h('span', { class: 'rc-self', style: { width: size + 'px', height: size + 'px' } },
        h('span', { style: t(size * .38, 700, 'var(--clay)') }, initials || '·'));
    }
    return img('icons/received_' + key + '.png', size);
  }

  function monthPill(label, semantic, onTap) {
    return h('button', { type: 'button', class: 'rc-pill', 'aria-label': semantic, onclick: onTap },
      h('span', { style: t(12, 600, 'var(--ink)') }, label), G.icon('keyboard_arrow_down_rounded', 16, 'var(--ink)'));
  }

  function sectionHead(o) {
    return h('div', { class: 'rc-head', key: o.key },
      h('div', { class: 'rc-head-row' },
        h('div', { role: 'heading', style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(12, 600, 'var(--ink3)')) }, o.title),
        o.trailing != null ? h('div', { style: t1(11, 400, 'var(--ink3)') }, o.trailing) : null),
      o.sub != null ? h('div', { style: Object.assign({ marginTop: '2px' }, t1(11, 400, 'var(--ink3)')) }, o.sub) : null);
  }

  function stateCard(o) {
    return h('div', { class: 'rc-card rc-state' },
      o.image ? img(o.image, 48) : o.icon ? G.icon(o.icon, 32, 'var(--ink3)') : null,
      gap(12),
      h('div', { style: t(16, 600, 'var(--ink)', 22) }, o.title),
      gap(4),
      h('div', { style: t(14, 400, 'var(--ink2)', 20) }, o.text),
      o.action ? [gap(16), h('button', { type: 'button', class: 'rc-outlined', onclick: o.action[1] }, h('span', { style: t(15, 600, 'var(--brand)', 21.43) }, o.action[0]))] : null);
  }
  function stateList(child) { return h('div', { class: 'g-scroll rc-states', key: 'state' }, child); }

  /** The shape of the real screen, never a spinner on a blank page. */
  function skeleton() {
    function bar(w, ht, r) { return h('div', { class: 'rc-bone', style: { width: w == null ? '100%' : w + 'px', height: ht + 'px', borderRadius: (r == null ? 8 : r) + 'px' } }); }
    function mid(child) { return h('div', { style: { display: 'flex', justifyContent: 'center' } }, child); }
    return h('div', { class: 'rc-skeleton', key: 'skeleton', 'aria-busy': 'true' },
      mid(bar(96, 32, 16)), gap(16), mid(bar(110, 56)), gap(10), mid(bar(160, 14)), gap(28),
      h('div', { style: { display: 'flex', justifyContent: 'space-evenly', alignItems: 'center' } }, bar(42, 42, 21), bar(60, 60, 30), bar(42, 42, 21)),
      gap(28), bar(null, 72, 16), gap(16), bar(null, 140, 16));
  }

  // ─── Top: the overall score ─────────────────────────────────────────────────

  function hero(month, groups, subjectName, onPickMonth, onAddsUp) {
    var overall = month.overall, first = subjectFirstOf(subjectName);
    // Only the groups that counted this month, in wheel order.
    var counted = groups.filter(function (g) { return month.shares.some(function (s) { return s.key === g.key; }); }).map(function (g) { return g.key; });
    var names = counted.map(function (k) {
      return k === 'manager' ? (first == null ? 'Your manager' : 'Your reviews') : k === 'team' ? 'team' : k === 'stakeholders' ? 'stakeholders' : k === 'collaborators' ? 'collaborators' : 'self-review';
    });
    if (names.length && names[0].indexOf('Your') !== 0) names[0] = names[0][0].toUpperCase() + names[0].substring(1);
    var blend = names.length > 1 ? joinNames(names) + ', blended. '
      : names.length === 1 ? 'From ' + names[0].toLowerCase() + ' alone this month. '
      : 'Not enough feedback this month for an overall score. ';
    return h('div', {
      class: 'rc-hero', role: 'group',
      'aria-label': overall == null ? 'No overall feedback score for ' + monthLong(month.period) : 'Overall feedback score ' + score(overall) + ' out of 5, ' + monthLong(month.period),
    },
      h('div', { class: 'rc-hero-glow' }),
      h('div', { class: 'rc-hero-col' },
        monthPill(monthShort(month.period), 'Month: ' + monthLong(month.period) + '. Change', onPickMonth),
        gap(12),
        h('div', { class: 'rc-hero-score' },
          h('span', { class: 'rc-hero-number', style: Object.assign({ letterSpacing: '-2.5px' }, t(56, 700, 'var(--ink)', 64)) }, overall == null ? '—' : score(overall)),
          h('span', { style: Object.assign({ marginLeft: '4px' }, t(18, 400, 'var(--ink3)')) }, '/5')),
        h('div', { style: t(14, 600, 'var(--ink2)', 20) }, first == null ? 'Overall feedback score' : first + '’s overall feedback score'),
        gap(8),
        h('div', { class: 'rc-hero-blend', style: t(12, 400, 'var(--ink2)', 16) },
          blend,
          month.shares.length ? h('span', {
            class: 'rc-link', role: 'button', tabindex: '0', style: t(12, 600, 'var(--brand)'), onclick: onAddsUp,
            onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAddsUp(); } },
          }, 'See how it adds up') : null)));
  }

  // ─── The wheel: who it came from ────────────────────────────────────────────

  var STEP = 30;       // degrees between faces
  var RADIUS = 288;
  var WHEEL_TOP = 30;  // where the big circle starts
  var WHEEL_HEIGHT = 146;
  var FACE_WIDTH = 96; // wide enough for "Collaborators" under the face
  var TURN_MS = 450;
  var TOUCH_SLOP = 18; // the app's own: how far a finger moves before it is a drag

  /** Flutter's Cubic(a, b, c, d). */
  function cubic(a, b, c, d) {
    function at(p, q, m) { return 3 * p * (1 - m) * (1 - m) * m + 3 * q * (1 - m) * m * m + m * m * m; }
    return function (x) {
      var start = 0, end = 1;
      for (;;) {
        var mid = (start + end) / 2, estimate = at(a, c, mid);
        if (Math.abs(x - estimate) < .001) return at(b, d, mid);
        if (estimate < x) start = mid; else end = mid;
      }
    };
  }
  var TURN_CURVE = cubic(.2, .85, .22, 1);

  /** Where the phone asks for less motion the app's own animations run at a twentieth of their length. */
  function motionScale() { return G.S && G.S.reduceMotion ? .05 : 1; }

  /**
   * The wheel draws itself: the dial on a canvas, the faces over it, and the turn from one
   * group to the next. `set()` gives it what to show; `adopt()` the element it lives in.
   */
  function makeWheel(onSelect) {
    var el = null, canvas = null, layer = null, faces = {}, watch = null;
    var st = null, rot = null, turn = null, frame = 0;
    var press = null, draggedAt = 0;

    function adopt(node) {
      if (watch) watch.disconnect();
      el = node; faces = {};
      el.textContent = '';
      canvas = h('canvas', { class: 'rc-wheel-dial', 'aria-hidden': 'true' });
      layer = h('div', { class: 'rc-wheel-faces' });
      el.appendChild(canvas); el.appendChild(layer);
      el.appendChild(h('div', { class: 'rc-wheel-fade' }));
      el.addEventListener('pointerdown', function (e) { press = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, from: 0, drag: 0 }; });
      el.addEventListener('pointermove', function (e) {
        if (!press || press.id !== e.pointerId) return;
        var dx = e.clientX - press.x, dy = e.clientY - press.y;
        if (!press.on) {
          // Sideways first: the wheel's. Up or down first: the page scrolls.
          if (Math.abs(dx) > TOUCH_SLOP) { press.on = true; press.from = e.clientX; try { el.setPointerCapture(e.pointerId); } catch (x) {} }
          else if (Math.abs(dy) > TOUCH_SLOP) { press = null; return; }
        }
        if (press.on) press.drag = e.clientX - press.from;
      });
      el.addEventListener('pointerup', function (e) {
        if (!press || press.id !== e.pointerId) return;
        var p = press; press = null;
        if (!p.on) return;
        draggedAt = Date.now();
        if (Math.abs(p.drag) > 30 && st) onSelect(st.sel + (p.drag < 0 ? 1 : -1));
      });
      el.addEventListener('pointercancel', function () { press = null; });
      if (window.ResizeObserver) { watch = new ResizeObserver(function () { draw(); }); watch.observe(el); }
    }

    function set(next) {
      st = next;
      if (rot == null) { rot = st.sel; turn = null; }
      else if ((turn ? turn.to : rot) !== st.sel) {
        turn = { from: rot, to: st.sel, at: performance.now(), ms: TURN_MS * motionScale() };
        if (!frame) frame = requestAnimationFrame(step);
      }
      draw();
    }
    function step(now) {
      frame = 0;
      if (!turn) return;
      var p = turn.ms <= 0 ? 1 : Math.min(1, Math.max(0, (now - turn.at) / turn.ms));
      rot = p >= 1 ? turn.to : turn.from + (turn.to - turn.from) * TURN_CURVE(p);
      if (p >= 1) turn = null;
      draw();
      if (turn) frame = requestAnimationFrame(step);
    }
    function drop() {
      if (frame) cancelAnimationFrame(frame);
      if (watch) watch.disconnect();
      frame = 0; turn = null; rot = null; st = null; el = null; watch = null; faces = {};
    }

    /** The big soft dial the faces sit on, with tick marks that turn with it. */
    function paint(width, cy) {
      var ratio = window.devicePixelRatio || 1;
      var w = Math.round(width * ratio), ht = Math.round(WHEEL_HEIGHT * ratio);
      if (canvas.width !== w || canvas.height !== ht) { canvas.width = w; canvas.height = ht; }
      var c = canvas.getContext('2d');
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, width, WHEEL_HEIGHT);
      var cx = width / 2;
      [[300, '#EEF6FB'], [290, '#D9EBF5'], [280, '#EEF6FB'], [240, '#FFFFFF']].forEach(function (ring) {
        c.beginPath(); c.arc(cx, cy, ring[0], 0, Math.PI * 2); c.fillStyle = ring[1]; c.fill();
      });
      c.strokeStyle = 'rgba(5, 113, 166, .22)';
      c.lineWidth = 1.2;
      c.lineCap = 'butt';
      var rotation = rot * STEP, turned = ((rotation % 4) + 4) % 4;
      for (var deg = -64; deg <= 64; deg += 4) {
        var a = (deg - turned) * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
        c.beginPath(); c.moveTo(cx + dx * 273, cy + dy * 273); c.lineTo(cx + dx * 281, cy + dy * 281); c.stroke();
      }
    }

    function makeFace(i) {
      var disc = h('span', { class: 'rc-face-disc' });
      var name = h('span', { class: 'rc-face-name' }), count = h('span', { class: 'rc-face-count' });
      var face = h('button', { type: 'button', class: 'rc-face' }, disc, h('span', { class: 'rc-face-words' }, name, count));
      if (motionScale() !== 1) disc.style.transitionDuration = (300 * motionScale()) + 'ms';
      face.onclick = function () { if (Date.now() - draggedAt > 400) onSelect(i); };
      return { el: face, disc: disc, name: name, count: count, icon: '' };
    }

    function draw() {
      if (!el || !st || rot == null) return;
      var width = el.clientWidth;
      if (!width) return;
      var cx = width / 2, cy = WHEEL_TOP + 300;
      paint(width, cy);
      var n = st.groups.length, loops = n >= 3;
      var from = loops ? st.sel - 4 : 0, to = loops ? st.sel + 4 : n - 1;
      var order = [];
      for (var i = from; i <= to; i++) order.push(i);
      // Far faces first, so the chosen one is drawn on top.
      order.sort(function (a, b) { return Math.abs(b - rot) - Math.abs(a - rot); });
      var seen = {};
      order.forEach(function (i, z) {
        var info = st.groups[((i % n) + n) % n];
        var m = groupOf(st.month, info.key);
        var on = i === st.sel;
        var a = (i - rot) * STEP * Math.PI / 180;
        if (Math.abs(a) > Math.PI / 2) return;
        var size = on ? 60 : 42;
        var x = cx + RADIUS * Math.sin(a), y = cy - RADIUS * Math.cos(a);
        // Below the wheel's box: neither drawn nor tappable.
        if (y - size / 2 > WHEEL_HEIGHT) return;
        var waiting = !m || m.status !== 'ready';
        var shown = m && m.status === 'ready' ? m.score : null;
        var count = countLabel(info, m);
        var f = faces[i];
        if (!f) { f = faces[i] = makeFace(i); layer.appendChild(f.el); }
        seen[i] = true;
        var s = f.el.style;
        s.left = (x - FACE_WIDTH / 2) + 'px'; s.top = (y - size / 2) + 'px'; s.height = (size + 36) + 'px';
        s.opacity = String(waiting && !on ? .6 : (on ? 1 : .85));
        s.zIndex = String(z + 1);
        f.el.classList.toggle('is-on', on);
        f.el.setAttribute('aria-label', TITLE[info.key] + ', ' + count + (shown == null ? '' : ', ' + score(shown) + ' out of 5') + (on ? ', selected' : ''));
        f.el.setAttribute('aria-pressed', on ? 'true' : 'false');
        f.el.tabIndex = Math.abs(i - st.sel) <= 2 ? 0 : -1;
        var iconKey = info.key + '|' + size + '|' + (info.key === 'self' ? st.subjectName || '' : '');
        if (f.icon !== iconKey) {
          f.icon = iconKey;
          f.disc.textContent = '';
          f.disc.appendChild(groupIcon(info.key, info.key === 'self' ? size * .8 : size * .6, st.subjectName));
        }
        if (f.name.textContent !== SHORT[info.key]) f.name.textContent = SHORT[info.key];
        if (f.count.textContent !== count) f.count.textContent = count;
      });
      for (var k in faces) if (!seen[k]) { faces[k].el.remove(); delete faces[k]; }
    }

    return { adopt: adopt, set: set, drop: drop, get el() { return el; } };
  }

  // ─── Pull down to read again (the app's RefreshIndicator) ───────────────────

  var NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) el.appendChild(arguments[i]);
    return el;
  }

  function makePull(onRefresh) {
    var el = null, disc = null, arc = null, head = null, turning = null, scroller = null;
    var track = false, startY = 0, extent = 1, value = 0, armed = false, busy = false;
    var CIRC = 2 * Math.PI * 8.5;

    function adopt(node) {
      el = node;
      el.textContent = '';
      arc = svg('circle', { cx: 20.5, cy: 20.5, r: 8.5, fill: 'none', stroke: '#0571A6', 'stroke-width': 2.5, 'stroke-dasharray': '0 ' + CIRC });
      head = svg('path', { d: 'M0 -4.2 L4.2 0 L0 4.2 Z', fill: '#0571A6' });
      turning = svg('g', {}, arc, head);
      disc = h('div', { class: 'rc-pull-disc' });
      disc.appendChild(svg('svg', { class: 'rc-pull-arc', width: 41, height: 41, viewBox: '0 0 41 41' }, turning));
      disc.appendChild(h('span', { class: 'rc-pull-spin' }, G.spinner(17, '#0571A6')));
      el.appendChild(disc);
      show();
    }
    function listen(node) {
      scroller = node;
      node.addEventListener('touchstart', function (e) {
        track = !busy && node.scrollTop <= 0 && e.touches.length === 1;
        if (track) { startY = e.touches[0].clientY; extent = node.clientHeight || 1; value = 0; armed = false; }
      }, { passive: true });
      node.addEventListener('touchmove', function (e) {
        if (!track) return;
        var y = e.touches[0].clientY;
        if (node.scrollTop > 0) { startY = y; value = 0; armed = false; show(); return; }
        // Half the finger's travel, as the app counts a pull past the top.
        var next = Math.max(0, (y - startY) * .5) / (extent * .25);
        if (armed) next = Math.max(next, 1 / 1.5);
        value = Math.min(1, next);
        if (value >= 1 / 1.5) armed = true;
        show();
      }, { passive: true });
      function end(e) {
        if (!track) return;
        track = false;
        if (armed && e.type === 'touchend') refresh(); else { value = 0; armed = false; show(true); }
      }
      node.addEventListener('touchend', end, { passive: true });
      node.addEventListener('touchcancel', end, { passive: true });
    }
    function show(eased) {
      if (!el) return;
      // The app's: a box 89 tall (40 above the disc, 4 around it) opened from 0 to one and a half times.
      var top = busy ? 44 : 89 * value * 1.5 - 45;
      el.style.transition = eased ? 'transform .15s linear, opacity .2s linear' : 'none';
      el.style.transform = 'translate(-50%, ' + top + 'px)';
      el.style.opacity = busy || value > 0 ? '1' : '0';
      el.classList.toggle('is-busy', busy);
      if (!busy) {
        var sweep = value * .75;
        arc.setAttribute('stroke-dasharray', (sweep * CIRC) + ' ' + CIRC);
        arc.setAttribute('stroke-opacity', String(Math.min(1, value * 1.5)));
        head.setAttribute('fill-opacity', String(Math.min(1, value * 1.5)));
        var endAngle = sweep * 360;
        head.setAttribute('transform', 'translate(20.5 20.5) rotate(' + endAngle + ') translate(8.5 0) rotate(90) scale(' + Math.min(1, value * 1.5) + ')');
        turning.setAttribute('transform', 'rotate(' + (-90 + value * 270) + ' 20.5 20.5)');
      }
    }
    function refresh() {
      busy = true; value = 0; armed = false;
      show(true);
      var done = function () {
        if (!el) { busy = false; return; }
        disc.style.transition = 'transform .2s linear';
        disc.style.transform = 'scale(0)';
        setTimeout(function () {
          busy = false;
          if (!el) return;
          show();
          disc.style.transition = 'none'; disc.style.transform = '';
        }, 200);
      };
      var p;
      try { p = onRefresh(); } catch (x) { p = null; }
      Promise.resolve(p).then(done, done);
    }
    return { adopt: adopt, listen: listen, get el() { return el; }, get scroller() { return scroller; } };
  }

  // ─── The chosen group ───────────────────────────────────────────────────────

  function sourceCard(info, m, previousScore, previousPeriod, subjectName) {
    var ready = !!m && m.status === 'ready';
    var first = m && m.people.length ? m.people[0] : null;
    var managerName = info.key === 'manager' ? firstName(first ? first.name : null) : '';
    var subject = subjectFirstOf(subjectName);
    var from = info.key === 'manager' ? (subject != null ? 'From your monthly review' : !managerName ? 'From your manager' : 'From your manager, ' + managerName)
      : info.key === 'team' ? (subject == null ? 'From your team' : 'From ' + subject + '’s team')
      : info.key === 'self' ? (subject == null ? 'Their' : subject) + '’s self-review'
      : info.key === 'stakeholders' ? 'From stakeholders' : 'From collaborators';
    var privacy = info.named ? 'named' : 'names hidden';
    var meta = info.key === 'manager' ? 'Monthly review · named'
      : !m || m.status === 'none' ? 'Nothing this month · ' + privacy
      : m.status === 'waiting' ? m.replies + ' of ' + m.needed + ' replied · ' + privacy
      : m.asked != null ? m.replies + ' of ' + m.asked + ' replied · ' + privacy
      : m.replies + ' replied · ' + privacy;
    var shown = ready ? (m.score == null ? 0 : m.score) : null;
    var delta = ready && previousScore != null ? Math.round((shown - previousScore) * 10) / 10 : null;
    // Sora has no arrows, so the direction is an icon beside the number.
    var deltaText = delta == null ? null : Math.abs(delta).toFixed(1);
    var flat = delta == null || delta === 0;
    var deltaIcon = flat ? 'drag_handle_rounded' : delta > 0 ? 'arrow_upward_rounded' : 'arrow_downward_rounded';
    var deltaColor = flat ? 'var(--brand)' : delta > 0 ? 'var(--green)' : 'var(--amber)';
    var bars = [];
    if (m && m.status === 'waiting') for (var i = 0; i < m.needed; i++) bars.push(h('span', { class: 'rc-need' + (i < m.replies ? ' is-in' : '') }));

    return h('div', {
      class: 'rc-card rc-source', key: 'source', role: 'group',
      'aria-label': from + '. ' + meta + (ready ? '. ' + score(shown) + ' out of 5' : '')
        + (delta == null ? '' : '. ' + (delta >= 0 ? 'Up' : 'Down') + ' ' + Math.abs(delta).toFixed(1) + ' since ' + monthLong(previousPeriod)),
    },
      h('div', { class: 'rc-source-row' },
        groupIcon(info.key, 36, subjectName),
        h('div', { class: 'rc-source-words' },
          h('div', { style: t(14, 600, 'var(--ink)', 20) }, from),
          h('div', { style: t(11, 400, 'var(--ink3)', 16) }, meta)),
        ready ? h('div', { class: 'rc-source-score' },
          h('span', { class: 'rc-source-number', style: Object.assign({ letterSpacing: '-1px' }, t(28, 700, 'var(--ink)', 32)) }, score(shown)),
          h('span', { style: Object.assign({ marginLeft: '2px' }, t(12, 400, 'var(--ink3)')) }, '/5'),
          deltaText != null ? [
            // An icon has no line of its own to sit on: its foot goes on the numbers' line.
            h('span', { class: 'rc-delta-icon' }, G.icon(deltaIcon, 12, deltaColor)),
            h('span', { style: Object.assign({ marginLeft: '1px' }, t(11, 600, deltaColor)) }, deltaText),
          ] : null) : null),
      m && m.status === 'waiting' ? [
        gap(10),
        h('div', { class: 'rc-needs' }, bars),
        gap(10),
        h('div', { style: t(12, 400, 'var(--ink2)', 16) },
          'Their feedback shows once ' + m.needed + ' people reply, so no one stands out. It isn’t part of ' + whose(subjectName) + ' overall yet.'),
      ] : null);
  }

  function suwiCard(group, subjectName) {
    var subject = subjectFirstOf(subjectName);
    var firstPerson = group.people.length ? group.people[0] : null;
    var sub = group.key === 'manager' && subject != null ? 'From your monthly review'
      : group.key === 'manager' ? 'From ' + (!firstName(firstPerson ? firstPerson.name : null) ? 'your manager' : firstName(firstPerson.name)) + '’s monthly review'
      : group.key === 'team' ? 'From ' + group.replies + ' people in ' + whose(subjectName) + ' team'
      : group.key === 'self' ? 'From ' + (subject == null ? 'their' : subject) + '’s self-review'
      : 'From ' + group.replies + ' ' + PEOPLE[group.key];
    var isSelf = group.key === 'self';
    function item(words, icon, bg, fg) {
      return h('div', { class: 'rc-suwi-item' },
        h('span', { class: 'rc-suwi-dot', style: { background: bg } }, G.icon(icon, 11, fg)),
        h('div', { style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(14, 400, 'var(--ink)', 20)) }, words));
    }
    function head(words, color) {
      return h('div', { style: Object.assign({ letterSpacing: '.4px' }, t(11, 600, color, 16)) }, words.toUpperCase());
    }
    return h('div', { class: 'rc-suwi', key: 'suwi', role: 'group', 'aria-label': 'Suwi’s summary' },
      h('div', { class: 'rc-suwi-top' },
        img(SUWI, 36),
        h('div', { style: { flex: '1 1 0', minWidth: 0, marginLeft: '10px' } },
          h('div', { style: t(14, 600, 'var(--clay)', 20) }, 'Suwi’s summary'),
          h('div', { style: t(11, 400, 'var(--ink2)', 16) }, sub))),
      group.strengths.length ? [
        gap(12),
        head(isSelf ? 'What ' + (subject == null ? 'they' : subject) + ' rates highest' : 'What they value in ' + (subject == null ? 'you' : subject), 'var(--green)'),
        group.strengths.map(function (s) { return item(s, 'check_rounded', 'var(--green-tint)', 'var(--green)'); }),
      ] : null,
      group.strengths.length && group.grow.length ? [gap(12), h('div', { class: 'rc-suwi-rule' })] : null,
      group.grow.length ? [
        gap(12),
        head(isSelf ? 'Where ' + (subject == null ? 'they' : subject) + ' wants to grow' : 'Where ' + (subject == null ? 'you' : subject) + ' could grow', 'var(--clay)'),
        group.grow.map(function (s) { return item(s, 'north_east_rounded', 'var(--amber-tint)', 'var(--clay)'); }),
      ] : null);
  }

  // ─── Month by month ─────────────────────────────────────────────────────────

  function monthGraph(months, groupKey, selected, onPick, onOpenPicker) {
    // This group's score each month; null where it had nothing to show.
    var values = months.map(function (m) { var g = groupOf(m, groupKey); return g && g.status === 'ready' ? g.score : null; });
    var known = values.filter(function (v) { return v != null; });
    var lo = Math.min.apply(null, known) - .25, hi = Math.max.apply(null, known) + .1;
    function yOf(v) { return hi === lo ? 32 : 64 - (v - lo) / (hi - lo) * 64; }

    // The line and the soft area under it: one unit across is one month, up and down is in points.
    var pts = [];
    values.forEach(function (v, i) { if (v != null) pts.push([i + .5, yOf(v) + 28]); });
    var floor = 28 + 64, n = values.length, id = 'rc-area-' + groupKey;
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0] + ' ' + p[1]; }).join(' ');
    var drawing = svg('svg', { class: 'rc-graph-line', viewBox: '0 0 ' + n + ' 132', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      svg('defs', {}, svg('linearGradient', { id: id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: 0, y2: floor },
        svg('stop', { offset: 0, 'stop-color': '#0571A6', 'stop-opacity': .18 }), svg('stop', { offset: 1, 'stop-color': '#0571A6', 'stop-opacity': 0 }))),
      pts.length ? svg('path', { d: line + ' L' + pts[pts.length - 1][0] + ' ' + floor + ' L' + pts[0][0] + ' ' + floor + ' Z', fill: 'url(#' + id + ')' }) : null,
      pts.length ? svg('path', { d: line, fill: 'none', stroke: '#0571A6', 'stroke-width': 2, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }) : null);

    return h('div', { class: 'rc-card rc-graph', key: 'graph' },
      h('div', { class: 'rc-graph-top' },
        h('div', { style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(12, 600, 'var(--ink3)')) }, 'Month by month'),
        monthPill(monthShort(months[selected].period), 'Month: ' + monthLong(months[selected].period) + '. Change', onOpenPicker)),
      gap(6),
      h('div', { class: 'rc-graph-box' },
        drawing,
        h('div', { class: 'rc-graph-cols' }, months.map(function (m, i) {
          var v = values[i], on = i === selected, top = v == null ? null : yOf(v) + 28, size = on ? 16 : 8;
          return h('button', {
            type: 'button', class: 'rc-graph-col' + (on ? ' is-on' : ''), 'aria-pressed': on ? 'true' : 'false',
            'aria-label': v == null ? monthLong(m.period) + ', no feedback' : monthLong(m.period) + ', ' + score(v) + ' out of 5',
            onclick: function () { onPick(i); },
          },
            top != null && on ? h('span', { class: 'rc-graph-bubble', style: Object.assign({ top: (top - 34) + 'px' }, t(12, 700, '#fff')) }, score(v)) : null,
            top != null ? h('span', { class: 'rc-graph-dot', style: { top: (top - size / 2) + 'px' } }) : null,
            h('span', { class: 'rc-graph-label' }, h('span', { style: Object.assign({ display: 'block' }, t1(11, on ? 700 : 400, on ? 'var(--brand)' : v == null ? 'var(--line-strong)' : 'var(--ink3)')) }, monthName(m.period))));
        }))));
  }

  // ─── Question by question ───────────────────────────────────────────────────

  var TAGS = {
    strength: ['A real strength', 'var(--green-tint)', 'var(--green)', 'var(--green)'],
    grow: ['Room to grow', 'var(--amber-tint)', 'var(--amber)', 'var(--star)'],
    well: ['Going well', 'var(--brand-subtle)', 'var(--brand)', 'var(--brand)'],
  };

  function questionCard(q) {
    var tag = TAGS[q.tag];
    var from = q.fromComments === 1 ? 'From 1 comment' : 'From ' + q.fromComments + ' comments';
    return h('div', { class: 'rc-question', role: 'group', 'aria-label': q.text + ', ' + tag[0] + ', ' + score(q.score) + ' out of 5' },
      h('div', { class: 'rc-one-line', style: t(14, 600, 'var(--ink)', 20) }, q.text),
      gap(8),
      h('div', { class: 'rc-question-row' },
        h('span', { class: 'rc-tag', style: { background: tag[1] } }, h('span', { style: Object.assign({ display: 'block' }, t1(11, 600, tag[2])) }, tag[0])),
        h('span', { style: { flex: '1 1 0' } }),
        h('span', { style: t(12, 600, 'var(--ink2)') }, score(q.score))),
      gap(8),
      h('div', { class: 'rc-meter' }, h('div', { style: { width: (Math.min(1, Math.max(0, q.score / 5)) * 100) + '%', background: tag[3] } })),
      gap(10),
      q.summary == null
        ? h('div', { class: 'rc-question-none' }, h('div', { style: t1(11, 400, 'var(--ink3)') }, 'No comments on this one yet'))
        : h('div', { class: 'rc-question-suwi' },
          h('div', { style: { paddingTop: '1px', flex: 'none' } }, img(SUWI, 20)),
          h('div', { class: 'rc-question-words' },
            h('div', { class: 'rc-six-lines', style: t(12, 400, 'var(--ink)', 16) }, q.summary),
            h('div', { style: Object.assign({ marginTop: '3px', flex: 'none' }, t1(11, 400, 'var(--ink3)')) }, 'Suwi’s summary · ' + from))));
  }

  // ─── Each person's feedback ─────────────────────────────────────────────────

  var TINTS = [['#E6F2F8', '#0571A6'], ['#FDEEE6', '#A13A18'], ['#EAF6EE', '#16794A'], ['#F1ECFB', '#6B46C1']];

  function answerRow(answer, first) {
    var filled = Math.round(answer.score), dots = [];
    for (var n = 1; n <= 5; n++) dots.push(h('span', { class: 'rc-dot' + (n <= filled ? ' is-on' : '') }));
    return h('div', { class: 'rc-answer' + (first ? ' is-first' : '') },
      h('div', { class: 'rc-answer-row' },
        h('div', { style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(12, 600, 'var(--ink)')) }, answer.question),
        h('div', { class: 'rc-dots', role: 'img', 'aria-label': answer.question + ': ' + Math.round(answer.score) + ' out of 5' }, dots)),
      gap(6),
      answer.comment != null
        ? h('div', { class: 'rc-quote', style: t(12, 400, 'var(--ink)', 16) }, '“' + answer.comment + '”')
        : h('div', { style: t1(11, 400, 'var(--ink3)') }, 'No comment on this one'));
  }

  function personCard(person, groupKey, period, tint, subjectName, wide) {
    var who = person.anonymous ? 'Anonymous' : (person.name == null ? 'A colleague' : person.name);
    var sub = person.anonymous ? person.index + ' of ' + person.of + ' reviews'
      : groupKey === 'manager' ? (subjectFirstOf(subjectName) == null ? 'Your manager' : 'Your review') + ' · ' + monthName(period)
      : groupKey === 'self' ? 'Self-review · ' + monthName(period)
      : person.role == null ? '' : person.role;
    var comments = person.answers.filter(function (a) { return a.comment != null; }).length;
    var colors = TINTS[tint % TINTS.length];
    var face;
    if (person.anonymous) face = h('span', { class: 'rc-anon' }, G.icon('person_rounded', 32, 'var(--ink3)'));
    else {
      face = h('span', { class: 'rc-face-small', style: { background: colors[0] } }, h('span', { style: t(14, 700, colors[1]) }, person.initials == null ? '' : person.initials));
      var photo = G.media(person.photoUrl, 256);
      if (photo) face.appendChild(h('img', { src: photo, alt: '', onerror: function () { this.remove(); } }));
    }
    return h('div', {
      class: 'rc-person' + (wide ? '' : ' is-narrow'), role: 'group',
      'aria-label': who + ', ' + sub + ', ' + (comments === 0 ? 'rated only' : comments === 1 ? '1 comment' : comments + ' comments'),
    },
      h('div', { class: 'rc-person-top' },
        face,
        h('div', { style: { flex: '1 1 0', minWidth: 0, marginLeft: '10px' } },
          h('div', { class: 'rc-one-line', style: t(14, 600, 'var(--ink)', 20) }, who),
          sub ? h('div', { class: 'rc-one-line', style: t(11, 400, 'var(--ink3)', 16) }, sub) : null)),
      gap(6),
      person.answers.map(function (a, i) { return answerRow(a, i === 0); }));
  }

  function peopleCards(group, period, subjectName) {
    if (group.people.length === 1) return h('div', { key: 'people-one' }, personCard(group.people[0], group.key, period, 0, subjectName, true));
    // Cards as tall as the tallest, scrolled sideways.
    return h('div', { class: 'rc-side rc-people', key: 'people' },
      group.people.map(function (p, i) { return personCard(p, group.key, period, i, subjectName, false); }));
  }

  // ─── Loading the screen (ReceivedTab) ───────────────────────────────────────

  var made = 0;

  /**
   * Received, for the tab (the person's own) or inside a manager's view of a report.
   * o.fetch()        the server's answer (the `received` part), as a promise
   * o.subjectName()  someone else's feedback, for their manager: the wording follows ("Riya’s team"). Null: the person's own.
   * o.onRefresh()    a pull down: what to read again (default: this part's own answer)
   */
  function makeReceived(ctx, o) {
    var id = 'rc' + (++made);
    var s = { data: null, failed: false, body: null, run: 0 };
    var wheel = null, pull = makePull(function () { return o.onRefresh ? o.onRefresh() : load(); });

    function subject() { return o.subjectName ? o.subjectName() : null; }

    function load() {
      var run = s.run;
      return Promise.resolve().then(o.fetch).then(function (json) {
        if (run !== s.run) return;
        if (!isMap(json)) throw new Error('Received failed (0)');
        s.data = parseData(json);
        s.failed = false;
        ctx.render();
      }).catch(function () {
        if (run !== s.run) return;
        s.failed = true;
        ctx.render();
      });
    }
    /** As if opened afresh: the screen's shape while the answer is read again. */
    function restart() {
      s.run += 1; s.data = null; s.failed = false; s.body = null;
      if (wheel) { wheel.drop(); wheel = null; }
      ctx.render();
      return load();
    }

    /** The team when it has something to show (as the design opens), else the first group that does. */
    function firstReady(data) {
      var month = data.months[data.months.length - 1];
      function ready(g) { var m = groupOf(month, g.key); return !!m && m.status === 'ready'; }
      for (var i = 0; i < data.groups.length; i++) if (data.groups[i].key === 'team' && ready(data.groups[i])) return i;
      for (i = 0; i < data.groups.length; i++) if (ready(data.groups[i])) return i;
      return 0;
    }
    function select(sel) {
      var b = s.body, n = s.data.groups.length;
      if (n < 3) sel = Math.min(n - 1, Math.max(0, sel));
      if (sel === b.sel) return;
      G.dial();
      b.sel = sel;
      ctx.render();
    }
    function pickMonth() {
      var months = s.data.months;
      ctx.sheet('received/months', {
        months: months.map(function (m) { return { period: m.period, overall: m.overall }; }),
        selected: s.body.month,
      }).then(function (picked) {
        if (typeof picked !== 'number' || !s.body || !s.data || picked < 0 || picked >= s.data.months.length) return;
        s.body.month = picked;
        ctx.render();
      });
    }
    function openAddsUp() {
      var data = s.data, month = data.months[s.body.month], needed = {};
      month.groups.forEach(function (g) { needed[g.key] = g.needed; });
      ctx.sheet('received/how', {
        groups: data.groups.map(function (g) { return g.key; }), off: data.off, needed: needed,
        shares: month.shares, overall: month.overall, subjectFirst: subjectFirstOf(subject()),
      });
    }

    function body() {
      var data = s.data;
      if (!s.body) s.body = { month: data.months.length - 1, sel: firstReady(data) };
      var b = s.body;
      if (b.month >= data.months.length) b.month = data.months.length - 1;
      var n = data.groups.length, name = subject();
      var month = data.months[b.month];
      var info = data.groups[((b.sel % n) + n) % n];
      var current = groupOf(month, info.key);
      var before = b.month > 0 ? groupOf(data.months[b.month - 1], info.key) : null;
      var ready = !!current && current.status === 'ready';
      function setMonth(i) { if (b.month !== i) { b.month = i; ctx.render(); } }

      return h('div', { class: 'g-scroll rc-list', key: 'body' },
        hero(month, data.groups, name, pickMonth, openAddsUp),
        h('div', { class: 'rc-wheel', key: 'wheel', 'data-keep': '', role: 'group', 'aria-label': 'Pick who the feedback came from' }),
        h('div', { class: 'rc-col' },
          sourceCard(info, current, before && before.status === 'ready' ? before.score : null, b.month > 0 ? data.months[b.month - 1].period : null, name),
          ready && (current.strengths.length || current.grow.length) ? [gap(16), suwiCard(current, name)] : null,
          ready ? [gap(16), monthGraph(data.months, info.key, b.month, setMonth, pickMonth)] : null,
          // Anonymous groups (team, collaborators) send no single replies,
          // only averages and Suwi's summaries: count the replies, not people.
          ready && current.replies > 1 && current.questions.length ? [
            sectionHead({ key: 'questions-head', title: 'Question by question', sub: 'What everyone said about each one, summed up by Suwi' }),
            h('div', { class: 'rc-side rc-questions', key: 'questions' }, current.questions.map(questionCard)),
          ] : null,
          ready && current.people.length ? [
            sectionHead({
              key: 'people-head',
              title: info.key === 'manager' ? firstName(current.people[0].name) + '’s review' : 'Each person’s feedback',
              trailing: current.people.length > 1 ? current.people.length + ' people' : null,
            }),
            peopleCards(current, month.period, name),
          ] : null));
    }

    /** After each draw: the parts that draw themselves find their place and take what is on show. */
    function settle() {
      var root = document.querySelector('[data-rc="' + id + '"]');
      if (!root) return;
      var place = root.querySelector('.rc-wheel');
      if (!place || !s.body || !s.data) { if (wheel) { wheel.drop(); wheel = null; } }
      else {
        if (!wheel) wheel = makeWheel(select);
        if (wheel.el !== place) wheel.adopt(place);
        wheel.set({ groups: s.data.groups, month: s.data.months[s.body.month], sel: s.body.sel, subjectName: subject() });
      }
      var mark = root.querySelector('.rc-pull');
      if (mark && pull.el !== mark) pull.adopt(mark);
      var scroller = root.querySelector('.g-scroll');
      if (scroller && !scroller.__rcPull) { scroller.__rcPull = true; pull.listen(scroller); }
    }

    function view() {
      var data = s.data, shown;
      if (!data && s.failed) {
        shown = stateList(stateCard({
          icon: 'wifi_off_rounded', title: 'Couldn’t load your feedback', text: 'Check your connection and try again.',
          action: ['Try again', function () { s.failed = false; ctx.render(); load(); }],
        }));
      } else if (!data) shown = skeleton();
      else if (!data.enabled || !data.setUp) {
        shown = stateList(stateCard({
          image: SUWI, title: 'Feedback isn’t set up yet',
          text: 'Once your HR team sets up feedback for your company, what your manager and the people you work with say will show here.',
        }));
      } else if (!data.months.length || !data.groups.length) {
        var closes = data.firstClosesOn;
        shown = stateList(stateCard({
          image: 'icons/received_team.png', title: 'Your first feedback will show here',
          text: closes == null ? 'You’ll see what your manager and the people you work with think once your first feedback comes in.'
            : 'After the window closes on ' + dayLong(closes) + ', you’ll see what your manager and the people you work with think.',
        }));
      } else shown = body();
      if (shown.getAttribute('data-key') !== 'body') s.body = null;
      Promise.resolve().then(settle);
      return h('div', { class: 'rc-root', 'data-rc': id }, shown, h('div', { class: 'rc-pull', key: 'pull', 'data-keep': '', 'aria-hidden': 'true' }));
    }

    return { view: view, load: load, restart: restart };
  }

  // ─── The tab ────────────────────────────────────────────────────────────────

  G.tab('received', { label: 'Received' }, function (ctx) {
    var part = makeReceived(ctx, { fetch: function () { return G.api.get('/received'); } });
    part.load();
    return {
      view: part.view,
      // Picked afresh from the bar: the app's own Received starts over.
      reset: function () { part.restart(); },
    };
  });

  // ─── Sheets ─────────────────────────────────────────────────────────────────

  /** The app's sheets here have 20 pt top corners and their own grip, not the kit's. */
  function sheetFrame(cls, children) {
    var el = h('div', { class: 'rc-sheet ' + cls }, h('div', { class: 'rc-grip' }), children);
    Promise.resolve().then(function () {
      var panel = el.closest ? el.closest('.g-sheet-panel') : null;
      if (!panel) { var live = document.querySelector('.rc-sheet'); panel = live && live.closest ? live.closest('.g-sheet-panel') : null; }
      if (panel) panel.style.borderRadius = '20px 20px 0 0';
    });
    return el;
  }

  /** "Pick a month": {months: [{period, overall}], selected} → the index picked. */
  G.sheetScreen('received/months', function (ctx) {
    var months = maps(ctx.params.months), selected = ctx.params.selected;
    return {
      handle: false,
      view: function () {
        var rows = [];
        for (var i = months.length - 1; i >= 0; i--) (function (i) {
          var overall = num(months[i].overall);
          rows.push(h('button', { type: 'button', class: 'rc-month-row' + (i === selected ? ' is-on' : ''), 'aria-pressed': i === selected ? 'true' : 'false', onclick: function () { ctx.close(i); } },
            h('span', { style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(14, 400, 'var(--ink)', 21)) }, monthLong(text(months[i].period))),
            h('span', { style: t(14, 400, 'var(--ink3)', 20.3) }, overall == null ? '—' : score(overall))));
        })(i);
        return sheetFrame('rc-months',
          [h('div', { class: 'rc-months-title', role: 'heading' }, h('div', { style: t1(18, 600, 'var(--ink)') }, 'Pick a month')), rows, gap(8)]);
      },
    };
  });

  /** "See how it adds up": {groups, off, needed, shares, overall, subjectFirst}. */
  G.sheetScreen('received/how', function (ctx) {
    var p = ctx.params;
    var groups = (Array.isArray(p.groups) ? p.groups : []).map(keyOf).filter(Boolean);
    var off = (Array.isArray(p.off) ? p.off : []).map(keyOf).filter(Boolean);
    var shares = maps(p.shares).filter(function (s) { return keyOf(s.key); });
    var needed = isMap(p.needed) ? p.needed : {};
    var overall = num(p.overall), subjectFirst = str(p.subjectFirst);
    // Groups on the wheel that did not count this month (an anonymous group still short of replies).
    // Self-review never counts, so it isn't "not yet" either.
    var notYet = groups.filter(function (k) { return k !== 'self' && !shares.some(function (s) { return s.key === k; }); });
    function names(keys) { return joinNames(keys.map(function (k) { return PEOPLE[k]; })); }
    function cap(s) { return s[0].toUpperCase() + s.substring(1); }
    // Each group's own reason: the manager's one review, or the replies a group needs.
    function notYetNote() {
      var out = [];
      if (notYet.indexOf('manager') >= 0) out.push('Your manager joins once their review is sent.');
      var order = [], by = {};
      notYet.forEach(function (k) {
        if (k === 'manager') return;
        var n = typeof needed[k] === 'number' ? Math.trunc(needed[k]) : 1;
        if (!by[n]) { by[n] = []; order.push(n); }
        by[n].push(k);
      });
      order.forEach(function (n) {
        out.push(n > 1 ? cap(names(by[n])) + ' join once ' + n + ' people reply.' : cap(names(by[n])) + ' join once they reply.');
      });
      return out.join(' ') + ' HR sets how much each group counts.';
    }
    function note(words) {
      return h('div', { class: 'rc-sheet-note' },
        h('span', { style: { paddingTop: '1px', flex: 'none', display: 'flex' } }, G.icon('info_outline_rounded', 16, 'var(--ink3)')),
        h('div', { style: Object.assign({ flex: '1 1 0', minWidth: 0, marginLeft: '8px' }, t(12, 400, 'var(--ink3)', 16)) }, words));
    }
    function done() { ctx.close(null); }
    return {
      handle: false,
      view: function () {
        return sheetFrame('rc-how', [
          h('div', { class: 'rc-how-top' },
            h('div', { role: 'heading', style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(18, 600, 'var(--ink)', 24)) },
              subjectFirst == null ? 'How your overall feedback score adds up' : 'How ' + subjectFirst + '’s score adds up'),
            h('button', { type: 'button', class: 'rc-icon-button', 'aria-label': 'Close', onclick: done }, G.icon('close_rounded', 24, 'var(--ink2)'))),
          gap(4),
          h('div', { style: t(14, 400, 'var(--ink2)', 20) },
            'Each group’s average is multiplied by its share, then added up. A group’s own score is never ' + (subjectFirst == null ? 'your' : subjectFirst + '’s') + ' overall on its own.' + (subjectFirst == null ? '' : ' Self-review never counts.')),
          gap(12),
          h('div', { class: 'rc-shares' },
            shares.map(function (s) {
              var share = int(s.share);
              return h('div', { class: 'rc-share' },
                groupIcon(s.key, 32, ''),
                h('div', { style: { flex: '1 1 0', minWidth: 0, marginLeft: '12px' } },
                  h('div', { style: t(14, 600, 'var(--ink)') }, s.key === 'manager' ? 'Manager (monthly review)' : TITLE[s.key]),
                  h('div', { style: t1(11, 400, 'var(--ink3)') }, 'Counts ' + share + '%')),
                h('span', { style: t1(16, 700, 'var(--ink)') }, score(num(s.score) || 0)),
                h('span', { style: Object.assign({ marginLeft: '6px' }, t(12, 400, 'var(--ink3)')) }, '× ' + share + '%'));
            }),
            h('div', { class: 'rc-share is-total' },
              h('div', { style: Object.assign({ flex: '1 1 0', minWidth: 0 }, t(14, 700, 'var(--ink)')) }, 'Overall'),
              h('span', { style: t(22, 700, 'var(--ink)') }, overall == null ? '—' : score(overall)),
              h('span', { style: t(12, 400, 'var(--ink3)') }, '/5'))),
          notYet.length || off.length ? gap(12) : null,
          notYet.length ? note(notYetNote()) : null,
          off.length ? note('Your company isn’t collecting feedback from ' + names(off) + ' right now. HR sets which groups count and how much.') : null,
          gap(16),
          h('button', { type: 'button', class: 'rc-filled', onclick: done }, h('span', { style: t(15, 600, '#fff') }, 'Got it')),
        ]);
      },
    };
  });

  // ─── A report, for their manager (person_screen.dart) ───────────────────────

  /**
   * What's still to do, their feedback (with their self-review first) and their goals.
   * Opened with {userId, name?, initials?, photoUrl?, role?}: what the list that opened it already knows.
   */
  G.screen('person', function (ctx) {
    var params = ctx.params || {};
    var userId = text(params.userId);
    var given = {
      userId: userId, name: str(params.name) || '', photoUrl: str(params.photoUrl), role: str(params.role),
      initials: str(params.initials) || (str(params.name) ? G.initials(params.name) : '?'),
    };
    var view = null; // the server's {person, reportsToViewer, goalTodo, reviewersTodo}

    function parseView(j) {
      var person = isMap(j.person) ? j.person : {}, todo = isMap(j.todo) ? j.todo : {};
      var goal = isMap(todo.goal) ? todo.goal : null, rev = isMap(todo.reviewers) ? todo.reviewers : null;
      return {
        person: { userId: str(person.userId) || '', name: str(person.name) || 'A colleague', initials: str(person.initials) || '?', photoUrl: str(person.photoUrl), role: str(person.role) },
        reportsToViewer: person.reportsToViewer === true,
        goalTodo: goal ? { quarter: str(goal.quarter) || '', kind: str(goal.kind) || 'review' } : null,
        reviewersTodo: rev ? { period: str(rev.period) || '', pickBy: str(rev.pickBy) || '' } : null,
      };
    }
    function read() { return G.api.get('/people/' + encodeURIComponent(userId)); }
    /** The person and what's still to do; a failure leaves what is on show. */
    function load() {
      return read().then(function (j) { if (isMap(j)) { view = parseView(j); ctx.render(); } }, function () {});
    }
    function person() { return view ? view.person : given; }

    var part = makeReceived(ctx, {
      subjectName: function () { return person().name; },
      // One answer holds both the person and their feedback.
      fetch: function () {
        return read().then(function (j) {
          if (!isMap(j)) throw new Error('Received failed (0)');
          view = parseView(j);
          if (!isMap(j.received)) throw new Error('Received failed (0)');
          return j.received;
        });
      },
      onRefresh: function () { return part.restart(); },
    });
    part.load();

    function pick() {
      var p = person();
      ctx.open('reviewers', { userId: p.userId || userId, name: p.name }).then(load);
    }
    /** Their goals are the Goals part's screen; what's still to do is read again once it closes. */
    function goals() {
      var p = person();
      ctx.open('person/goals', { userId: p.userId || userId, name: p.name }).then(load);
    }
    function todoRow(o) {
      return h('div', { class: 'rc-todo' },
        h('span', { class: 'rc-todo-dot' }),
        h('div', { style: { flex: '1 1 0', minWidth: 0, marginLeft: '10px', lineHeight: 'normal' } },
          h('span', { style: t(14, 600, 'var(--ink)') }, o.text),
          o.when != null ? h('span', { style: t(13, 400, 'var(--ink3)') }, ' · ' + o.when) : null),
        h('button', { type: 'button', class: 'rc-text-button', onclick: o.onTap }, h('span', { style: t(14, 600, 'var(--brand)') }, o.action)));
    }

    return {
      view: function () {
        var p = person(), first = firstName(p.name), v = view;
        var goalTodo = v ? v.goalTodo : null, revTodo = v ? v.reviewersTodo : null;
        var todos = [];
        if (goalTodo) todos.push(todoRow({ text: goalTodo.kind === 'review' ? 'Review ' + first + '’s goal' : 'Send HR your review of ' + first + '’s goal', action: 'Review', onTap: goals }));
        if (revTodo) todos.push(todoRow({ text: 'Pick who reviews ' + first, when: 'by ' + G.day(revTodo.pickBy), action: 'Pick', onTap: pick }));
        var subtitle = [p.role, v && v.reportsToViewer ? 'reports to you' : null].filter(function (x) { return x != null; }).join(' · ');
        var rows = [];
        todos.forEach(function (row, i) { if (i > 0) rows.push(h('div', { class: 'rc-todo-rule' })); rows.push(row); });
        return h('div', { class: 'g-screen', key: 'person' },
          h('div', { class: 'g-bar' }, h('div', { class: 'g-bar-row' },
            h('button', { type: 'button', class: 'g-bar-back', 'aria-label': 'Back', onclick: function () { ctx.close(null); } }, G.icon('arrow_back_rounded', 24, 'var(--ink)')),
            h('div', { class: 'g-bar-leading' }, G.avatar({ initials: p.initials, photoUrl: p.photoUrl, size: 32 })),
            h('div', { class: 'g-bar-titles' },
              h('div', { class: 'g-bar-title' }, p.name),
              h('div', { class: 'g-bar-sub rc-bar-sub' }, subtitle)),
            h('div', { class: 'rc-bar-actions' },
              h('button', { type: 'button', class: 'rc-icon-button', 'aria-label': 'Pick reviewers', onclick: pick }, G.icon('group_add_outlined', 24, 'var(--ink2)'))))),
          h('div', { class: 'rc-tabs', role: 'tablist' },
            h('button', { type: 'button', role: 'tab', 'aria-selected': 'true', class: 'rc-tab is-on' }, h('span', { class: 'rc-tab-label' }, 'Feedback')),
            h('button', { type: 'button', role: 'tab', 'aria-selected': 'false', class: 'rc-tab', onclick: goals },
              h('span', { class: 'rc-tab-label' }, 'Goals', goalTodo ? h('span', { style: { marginLeft: '6px', display: 'inline-flex' } }, G.pill('1', { bg: 'var(--brand)', fg: '#fff' })) : null))),
          h('div', { class: 'rc-person-safe' },
            todos.length ? h('div', { class: 'rc-todos', key: 'todos' }, h('div', { class: 'rc-card rc-todo-card' }, rows)) : null,
            h('div', { class: 'rc-person-body', key: 'feedback' }, part.view()),
            v && v.reportsToViewer ? h('div', { class: 'g-footer', key: 'footer' },
              G.button({ label: 'Give ' + first + ' feedback', onPressed: function () { G.openNative('review', { userId: p.userId || userId }); } })) : null));
      },
    };
  });
})();
