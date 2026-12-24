/* Grow › Goals (the app's goals/goals_screens.dart, with the goal models and calls of grow_api.dart).
 *
 * The tab's Goals section, and the screens it opens:
 *   goals/write       write (or rewrite) the quarter's goal and send it to the manager
 *   goals/look-back   the look-back: how it went, on the 4-point scale, and why
 *   sheet goals/note  one text box (and Speak): a note for the 1:1
 *   person/goals      a report's goals, for their manager (or HR, who only looks)
 *   goals/suggest     the manager's note on what to change
 */
(function () {
  'use strict';
  var h = G.h;

  // ---- what the server sends (grow_api.dart) -----------------------------------

  function s(v) { return typeof v === 'string' && v.length ? v : null; }
  function b(v) { return v === true; }
  function map(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function maps(v) { return Array.isArray(v) ? v.filter(map) : []; }
  function enc(id) { return encodeURIComponent(id); }

  /** The 4-point scale both the person and their manager use at the end, each with its colour. */
  var RATINGS = [
    { wire: 'exceeded', label: 'Exceeded', sub: 'Did more than the number', fg: 'var(--green)', bg: 'var(--green-tint)', dot: '#16794A' },
    { wire: 'met', label: 'Met', sub: 'Reached the number', fg: 'var(--brand)', bg: 'var(--brand-subtle)', dot: 'var(--brand)' },
    { wire: 'partly', label: 'Partly met', sub: 'Got some of the way', fg: 'var(--amber)', bg: 'var(--amber-tint)', dot: '#D97706' },
    { wire: 'not_met', label: 'Not met', sub: 'Didn’t get there', fg: 'var(--ink2)', bg: 'var(--subtle)', dot: '#7A8794' },
  ];
  function ratingOf(raw) { for (var i = 0; i < RATINGS.length; i++) if (RATINGS[i].wire === raw) return RATINGS[i]; return null; }
  var STATUSES = ['waiting', 'changes', 'approved', 'lookedBack', 'reviewed'];

  function quarterOf(raw) {
    var j = map(raw);
    if (!j) return null;
    return {
      quarter: s(j.quarter) || '', label: s(j.label) || '', startsOn: s(j.startsOn) || '', endsOn: s(j.endsOn) || '',
      setBy: s(j.setBy) || '', lookBackOpensOn: s(j.lookBackOpensOn) || '', lookBackOpen: b(j.lookBackOpen), ended: b(j.ended),
    };
  }
  function notesOf(v) { return maps(v).map(function (n) { return { text: s(n.text) || '', at: s(n.at) || '' }; }); }
  function goalOf(raw) {
    var j = map(raw);
    if (!j) return null;
    var idea = map(j.fromIdea), sug = map(j.suggestion), lb = map(j.lookBack), mr = map(j.managerReview), check = map(j.check);
    return {
      raw: j,
      id: s(j.id) || '', quarter: s(j.quarter) || '', text: s(j.text) || '',
      fromIdea: idea ? { title: s(idea.title) || '', from: s(idea.from) || '' } : null,
      status: STATUSES.indexOf(j.status) >= 0 ? j.status : 'waiting',
      sentAt: s(j.sentAt),
      suggestion: sug ? { text: s(sug.note) || '', at: s(sug.at) || '' } : null,
      previousText: s(j.previousText), approvedAt: s(j.approvedAt), myNotes: notesOf(j.myNotes),
      lookBack: lb && ratingOf(lb.rating) ? { rating: ratingOf(lb.rating), text: s(lb.text) || '', sentAt: s(lb.sentAt) || '' } : null,
      // The manager's view only.
      quarterInfo: quarterOf(map(j.quarter)),
      managerNotes: notesOf(j.managerNotes),
      managerReview: mr && ratingOf(mr.rating) ? { rating: ratingOf(mr.rating), comment: s(mr.comment) || '', sentAt: s(mr.sentAt) || '' } : null,
      hasNumber: check ? b(check.hasNumber) : null,
      fromFeedback: check ? s(check.fromFeedback) : null,
    };
  }
  function firstOf(name) { return String(name).trim().split(/\s+/)[0]; }

  /** GET /grow/goals: the person's own goals. */
  function goalsOf(raw) {
    var j = map(raw) || {};
    if (!b(j.enabled)) return { enabled: false, setUp: false, today: '', ideas: [], past: [] };
    if (!b(j.setUp)) return { enabled: true, setUp: false, today: '', ideas: [], past: [] };
    var cur = map(j.current) || {}, due = map(j.lookBackDue), next = map(j.next);
    var v = {
      raw: j, enabled: true, setUp: true,
      today: s(j.today) || '', managerName: s(j.managerName),
      current: quarterOf(cur), canWrite: b(cur.canWrite), joiner: b(cur.joiner), joinedOn: s(cur.joinedOn), goal: goalOf(cur.goal),
      lookBackDue: due ? quarterOf(due) : null, lookBackGoal: due ? goalOf(due.goal) : null,
      next: next ? { label: s(next.label) || '', opensOn: s(next.opensOn) || '' } : null,
      ideas: maps(j.ideas).map(function (i) { return { title: s(i.title) || '', from: s(i.from) || '' }; }),
      past: [],
    };
    maps(j.past).forEach(function (p) { var g = goalOf(p.goal); if (g) v.past.push({ quarter: quarterOf(p), goal: g }); });
    v.managerFirst = firstOf(v.managerName || 'your manager');
    return v;
  }
  /** What needs the person: a goal to write or rewrite, or a look-back. */
  function badgeOf(v) {
    if (!v.setUp) return 0;
    var n = 0;
    if (v.lookBackDue) n++;
    if (v.goal && v.goal.status === 'approved' && v.current && v.current.lookBackOpen) n++;
    if (!v.joiner && (!v.goal || v.goal.status === 'changes')) n++;
    return n;
  }
  function personOf(raw) {
    var j = map(raw) || {};
    return { userId: s(j.userId) || '', name: s(j.name) || 'A colleague', initials: s(j.initials) || '?', photoUrl: s(j.photoUrl), role: s(j.role) };
  }
  /** GET /grow/people/:id/goals: a report's goals, for their manager. */
  function personGoalsOf(raw) {
    var j = map(raw) || {}, cur = map(j.current);
    var d = {
      raw: j, person: personOf(j.person), canAct: j.canAct !== false, today: s(j.today) || '',
      current: quarterOf(cur), joiner: b(cur && cur.joiner), joinedOn: s(cur && cur.joinedOn),
      goal: goalOf(j.goal), others: maps(j.others).map(goalOf).filter(Boolean),
    };
    // Their goal for the current quarter, if they have one.
    var want = d.current ? d.current.quarter : null;
    d.currentGoal = (d.goal ? [d.goal] : []).concat(d.others).filter(function (g) { return (g.quarterInfo ? g.quarterInfo.quarter : null) === want; })[0] || null;
    return d;
  }
  /** GET /grow/people/:id: who they are and what is still to do for them. */
  function personViewOf(raw) {
    var j = map(raw) || {}, person = map(j.person) || {}, todo = map(j.todo) || {}, goal = map(todo.goal), rev = map(todo.reviewers);
    return {
      person: personOf(person), reportsToViewer: b(person.reportsToViewer),
      goalTodo: goal ? { quarter: s(goal.quarter) || '', kind: s(goal.kind) || 'review' } : null,
      reviewersTodo: rev ? { period: s(rev.period) || '', pickBy: s(rev.pickBy) || '' } : null,
    };
  }

  // ---- days ----------------------------------------------------------------------

  /** A goal says how much: the same check the server makes for the manager. */
  function goalHasNumber(text) { return /\d|%|₹/.test(text); }
  /** The server's day ('2026-12-22'), else the phone's. */
  function dayOf(ymd) { return (ymd && G.dateOf(ymd)) || G.today(); }
  function ymdOf(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  /** Whole days from [today] to [ymd] (negative once past). */
  function daysUntil(ymd, today) { var d = G.dateOf(ymd); return d ? Math.round((d - today) / 86400000) : 0; }
  /** '1 Jan – 31 Mar 2027' */
  function rangeOf(q) { return G.day(q.startsOn) + ' – ' + G.day(q.endsOn, { year: true }); }

  // ---- small parts -----------------------------------------------------------------

  function gap(n) { return h('div', { class: 'gl-gap', style: { height: n + 'px' } }); }
  function divider(strong) { return h('div', { class: 'gl-divider' + (strong ? ' is-strong' : '') }); }
  function text(cls, value, attrs) {
    var a = { class: cls };
    if (attrs) for (var k in attrs) a[k] = attrs[k];
    return h('div', a, value);
  }
  function loading() { return h('div', { class: 'gl-loading' }, h('span', { class: 'g-spin gl-spin', role: 'progressbar' })); }

  /** A status word with a dot, on the right of a goal card's quarter line. */
  function status(def) {
    return h('span', { class: 'gl-status', style: { background: def.bg, color: def.fg } }, h('span', { class: 'gl-status-dot', style: { background: def.fg } }), def.text);
  }
  function waitingFor(name) { return { text: 'Waiting for ' + name, fg: 'var(--amber)', bg: 'var(--amber-tint)' }; }
  var IN_PROGRESS = { text: 'In progress', fg: 'var(--brand)', bg: 'var(--brand-subtle)' };
  function ratingPill(r) { return G.pill(r.label, { bg: r.bg, fg: r.fg }); }

  /** 'JAN – MAR 2027' on the left, the status on the right. */
  function quarterLine(label, trailing) {
    return h('div', { class: 'gl-qline' }, h('div', { class: 'gl-qline-label' }, label.toUpperCase()), trailing || null);
  }

  /** The quarter's From–To bar: how far in, and how many days are left. */
  function quarterBar(q, today) {
    var toStart = daysUntil(q.startsOn, today), toEnd = daysUntil(q.endsOn, today), done, mid;
    if (toStart > 0) { done = 0; mid = 'Starts ' + G.day(q.startsOn); }
    else if (toEnd < 0) { done = 1; mid = 'Quarter ended'; }
    else {
      var total = toEnd - toStart;
      done = total <= 0 ? 1 : Math.min(1, Math.max(0, -toStart / total));
      mid = toEnd === 0 ? 'Last day' : toEnd + ' ' + (toEnd === 1 ? 'day' : 'days') + ' left';
    }
    return h('div', { class: 'gl-qbar' },
      h('div', { class: 'gl-qbar-track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(done * 100)) },
        h('div', { class: 'gl-qbar-fill', style: { width: (done * 100) + '%' } })),
      h('div', { class: 'gl-qbar-row' },
        h('span', { class: 'gl-qbar-end' }, G.day(q.startsOn)),
        h('span', { class: 'gl-qbar-mid' }, mid),
        h('span', { class: 'gl-qbar-end' }, G.day(q.endsOn))));
  }

  /** A grey box inside a card: someone's note, a look-back. */
  function inset(label, value, extra) {
    return h('div', { class: 'gl-inset' }, text('gl-inset-label', label), text('gl-inset-text', value), extra || null);
  }

  /** A tinted line at the top: approved, changes suggested, look-back sent. */
  function banner(o) {
    return h('div', { class: 'gl-banner', role: 'status', 'aria-live': 'polite', style: { background: o.bg } },
      G.icon(o.icon, 18, o.fg),
      h('div', { class: 'gl-banner-words' }, text('gl-banner-title', o.title), o.sub != null ? text('gl-banner-sub', o.sub) : null));
  }

  /** The lock line: who sees this. */
  function lock(value) {
    return h('div', { class: 'gl-lock' }, G.icon('lock_outline_rounded', 14, 'var(--ink3)'), text('gl-lock-text', value));
  }

  /** A question over a card or a box: its line is 22/16 of its size, and the app rounds the line to a whole point at its foot. */
  function label(value, size) {
    size = size || 16;
    var line = size * 22 / 16, rest = Math.round(line) - line;
    return h('div', { class: 'gl-label', role: 'heading', style: { fontSize: 'calc(' + size + 'px * var(--ts))', lineHeight: 'calc(' + line + 'px * var(--ts))', marginBottom: rest ? 'calc(' + rest + 'px * var(--ts))' : null } }, value);
  }

  // ---- plain dictation into a text box (GrowDictation in give/grow_voice.dart) ---------

  var NO_VOICE = 'Voice typing isn’t available, or the microphone is off for Sowaka.';

  /**
   * A big writing box with Speak inside it, bottom right. The words spoken go in as they are,
   * after what was there. `box.text` is what is in it; `box.view({hint, minLines, maxLength})` draws it.
   */
  function writeBox(ctx, initial) {
    var box = { text: initial || '', listening: false }, before = '', force = false, round = 0;

    function put(words) {
      words = String(words == null ? '' : words).trim();
      if (!words) return;
      box.text = before ? before + ' ' + words : words;
      force = true;
      ctx.render();
    }
    function heard(e) {
      put(e.words);
      if (e.status === 'done' && box.listening) { box.listening = false; ctx.render(); }
    }
    box.toggle = function () {
      if (box.listening) {
        box.listening = false;
        ctx.render();
        G.listenStop().then(put, function () {});
        return;
      }
      var mine = ++round;
      before = box.text.trim();
      G.listen(null, function (e) { if (mine === round) heard(e); }).then(function () {
        if (mine !== round) return;
        box.listening = true;
        ctx.render();
      }, function () {
        G.toast(NO_VOICE);
      });
    };
    box.dispose = function () { round++; box.listening = false; G.listenCancel(); };
    box.view = function (o) {
      var min = o.minLines || 6, forced = force;
      force = false;
      return h('div', { class: 'gl-box' + (box.listening ? ' is-listening' : ''), key: o.key || 'box' },
        h('div', {
          class: 'gl-box-grow', 'data-value': box.text, style: { '--gl-min': min, '--gl-max': min + 6 },
          onclick: function (e) { if (e.target === this) { var field = this.querySelector('textarea'); if (field) field.focus(); } },
        },
          h('textarea', {
            class: 'gl-box-text', rows: '1', placeholder: o.hint, maxlength: String(o.maxLength || 1200), value: box.text, 'data-force': forced ? '' : null,
            oninput: function () { box.text = this.value; this.parentNode.setAttribute('data-value', box.text); ctx.render(); },
          })),
        h('button', { type: 'button', class: 'gl-speak' + (box.listening ? ' is-on' : ''), 'aria-label': box.listening ? 'Stop speaking' : 'Say it instead', onclick: box.toggle },
          G.icon(box.listening ? 'stop_rounded' : 'mic_none_rounded', 18, '#fff'),
          h('span', null, box.listening ? 'Stop' : 'Speak')));
    };
    return box;
  }

  // ---- pull down to read again (the app's RefreshIndicator) -----------------------------

  var pull = { read: null, on: false, busy: false, y0: 0, value: 0, box: null, node: null, arc: null };
  function pullParts() {
    if (pull.node) return;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 40 40');
    pull.arc = document.createElementNS(ns, 'circle');
    pull.arc.setAttribute('cx', '20'); pull.arc.setAttribute('cy', '20'); pull.arc.setAttribute('r', '8.75');
    svg.appendChild(pull.arc);
    pull.node = h('div', { class: 'gl-pull-dot', 'aria-hidden': 'true' });
    pull.node.appendChild(svg);
    pull.box = h('div', { class: 'gl-pull-box' }, pull.node);
    document.body.appendChild(pull.box);
  }
  function pullPlace(scroller) {
    var r = scroller.getBoundingClientRect();
    pull.box.style.top = r.top + 'px'; pull.box.style.left = r.left + 'px'; pull.box.style.width = r.width + 'px'; pull.box.style.height = r.height + 'px';
    return r;
  }
  /** Where the dot sits: its top runs from 40 above the list to 40 below its top edge at 1, and on to 1.5. */
  function pullDraw(factor, sweep, moving) {
    var round = 2 * Math.PI * 8.75;
    pull.node.style.transition = moving ? 'transform .15s ease, opacity .2s ease' : 'none';
    pull.node.style.transform = 'translateY(' + (factor * 80 - 40) + 'px)';
    pull.node.style.opacity = factor > 0 ? '1' : '0';
    pull.arc.style.strokeDasharray = (round * sweep) + ' ' + round;
    pull.arc.style.opacity = String(Math.min(1, .3 + sweep));
  }
  function pullEnd() {
    if (!pull.on) return;
    pull.on = false;
    if (pull.value < 1 || !pull.read) { pullDraw(0, 0, true); return; }
    pull.busy = true;
    pull.node.classList.add('is-turning');
    pullDraw(1, .75, true);
    var done = function () {
      pull.busy = false;
      pull.node.style.transition = 'transform .2s ease, opacity .2s ease';
      pull.node.style.transform = 'translateY(40px) scale(0)';
      setTimeout(function () { pull.node.classList.remove('is-turning'); pullDraw(0, 0, false); }, 200);
    };
    Promise.resolve(pull.read()).then(done, done);
  }
  document.addEventListener('touchstart', function (e) {
    if (pull.busy || !pull.read || e.touches.length !== 1 || !e.target.closest) return;
    var scroller = e.target.closest('.gl-pull');
    if (!scroller || scroller.scrollTop > 0) return;
    pullParts();
    pull.on = true; pull.value = 0; pull.y0 = e.touches[0].clientY; pull.scroller = scroller;
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!pull.on) return;
    var dy = e.touches[0].clientY - pull.y0;
    if (dy <= 0 || pull.scroller.scrollTop > 0) { pull.value = 0; pullDraw(0, 0, false); return; }
    if (e.cancelable) e.preventDefault();
    var r = pullPlace(pull.scroller);
    pull.value = Math.min(1, dy / (r.height * .25));
    pullDraw(pull.value * 1.5, pull.value * .75, false);
  }, { passive: false });
  document.addEventListener('touchend', pullEnd);
  document.addEventListener('touchcancel', function () { if (pull.on) { pull.on = false; pullDraw(0, 0, true); } });

  // ---- parts of the lists -----------------------------------------------------------

  /** "Goals for Jan – Mar 2027 are open. Set yours by Sun, 10 Jan." */
  function openLine(q, today) {
    var late = today > q.setBy;
    return h('div', { class: 'gl-open', role: 'group' },
      G.icon('notifications_none_rounded', 16, 'var(--amber)'),
      h('div', { class: 'gl-open-text' },
        h('b', null, 'Goals for ' + q.label + ' are open.'),
        late ? ' Yours was due on ' + G.day(q.setBy, { weekday: true }) + '.' : ' Set yours by ' + G.day(q.setBy, { weekday: true }) + '.'));
  }

  /** The dashed line around "Write your own goal": 6 on, 4 off, from the foot of the left side, as the app draws it. */
  function dashes() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('class', 'gl-dashes'); svg.setAttribute('data-keep', ''); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#CDD0D7'); path.setAttribute('stroke-width', '1.5'); path.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(path);
    function draw() {
      var box = svg.getBoundingClientRect(), w = box.width, t = box.height;
      if (!w || !t) return;
      var r = 15.25, x0 = .75, y0 = .75, x1 = w - .75, y1 = t - .75, arc = ' A' + r + ' ' + r + ' 0 0 1 ';
      path.setAttribute('d', 'M' + x0 + ' ' + (y1 - r) + ' L' + x0 + ' ' + (y0 + r) + arc + (x0 + r) + ' ' + y0 + ' L' + (x1 - r) + ' ' + y0 + arc + x1 + ' ' + (y0 + r) +
        ' L' + x1 + ' ' + (y1 - r) + arc + (x1 - r) + ' ' + y1 + ' L' + (x0 + r) + ' ' + y1 + arc + x0 + ' ' + (y1 - r) + ' Z');
    }
    requestAnimationFrame(function () {
      if (!svg.isConnected) return;
      draw();
      if (window.ResizeObserver) new ResizeObserver(draw).observe(svg);
    });
    return svg;
  }

  /** The dashed "Write your own goal" row. */
  function writeOwnRow(onTap) {
    return h('button', { type: 'button', class: 'gl-own', onclick: onTap },
      dashes(),
      h('span', { class: 'gl-own-plus' }, G.icon('add_rounded', 18, 'var(--brand)')),
      h('span', { class: 'gl-own-text' }, 'Write your own goal'));
  }

  /** Suwi's ideas: one small tinted card, one line each. */
  function ideasCard(ideas, onPick) {
    return h('div', { class: 'gl-ideas', role: 'group', 'aria-label': 'Suwi’s ideas' },
      h('div', { class: 'gl-ideas-head' }, h('img', { src: G.asset('icons/suwi_octopus.webp'), width: '20', height: '20', alt: '' }), h('span', null, 'Or start from a Suwi idea')),
      ideas.map(function (idea) {
        return h('button', { type: 'button', class: 'gl-idea', 'aria-label': 'Suwi idea: ' + idea.title + '. Based on feedback from ' + idea.from, onclick: function () { onPick(idea); } },
          h('span', { class: 'gl-idea-title' }, idea.title), G.icon('chevron_right_rounded', 20, 'var(--ink3)'));
      }));
  }

  /** Joined partway through the quarter: no goal this quarter, no button, no badge. */
  function joinerCard(q, joinedOn, next) {
    var when = joinedOn == null ? 'You joined partway through ' + q.label : 'You joined on ' + G.day(joinedOn) + ', partway through ' + q.label;
    return G.card({ padding: '24px 16px', class: 'gl-joiner' },
      h('span', { class: 'gl-joiner-flag' }, G.icon('flag_outlined', 24, 'var(--brand)')),
      gap(10),
      text('gl-joiner-title', next == null ? 'Your first goal is for next quarter' : 'Your first goal is for ' + next.label),
      gap(4),
      text('gl-joiner-body', when + ', so there’s no goal this quarter.' + (next == null ? '' : ' Goals for ' + next.label + ' open on ' + G.day(next.opensOn) + '.')));
  }

  /** Private notes for the 1:1: only the writer ever sees them. */
  function notesCard(notes, onAdd, footnote) {
    return G.card({ padding: 14, class: 'gl-col' },
      h('div', { class: 'gl-notes-head' },
        h('div', { class: 'gl-notes-title', role: 'heading' }, 'My notes for the 1:1'),
        G.icon('lock_outline_rounded', 12, 'var(--ink3)'),
        h('span', { class: 'gl-notes-only' }, 'Only you')),
      notes.slice(0, 5).map(function (n) {
        return [gap(8), divider(), gap(8), text('gl-note-text', n.text), text('gl-note-day', G.day(n.at))];
      }),
      gap(10),
      h('div', {
        class: 'gl-add', role: 'button', tabindex: '0', 'aria-label': 'Add a note',
        onclick: function () { onAdd(false); },
        onkeydown: function (e) { if (e.target === this && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onAdd(false); } },
      },
        h('span', { class: 'gl-add-text' }, 'Add a note'),
        h('button', { type: 'button', class: 'gl-add-mic', 'aria-label': 'Speak a note', onclick: function (e) { e.stopPropagation(); onAdd(true); } },
          G.icon('mic_none_rounded', 18, 'var(--brand)'))),
      footnote != null ? [gap(10), text('gl-notes-foot', footnote)] : null);
  }

  /** Earlier quarters: tap one to see the goal and the look-back. `open` remembers which are open. */
  function pastQuarters(o) {
    var years = {};
    o.items.forEach(function (p) { years[p.quarter.endsOn.split('-')[0]] = true; });
    var list = Object.keys(years);
    return h('div', { class: 'gl-past', role: 'group', 'aria-label': o.title },
      h('div', { class: 'gl-past-head' },
        h('div', { class: 'gl-past-title', role: 'heading' }, o.title),
        list.length === 1 ? h('span', { class: 'gl-past-year' }, list[0]) : null),
      o.items.map(function (p, i) {
        var g = p.goal, lb = g.lookBack, id = (p.quarter.quarter || 'q') + ':' + i, isOpen = !!o.open[id];
        return h('div', { class: 'gl-pastq' + (isOpen ? ' is-open' : ''), key: 'past-' + id },
          h('button', { type: 'button', class: 'gl-pastq-head', 'aria-expanded': isOpen ? 'true' : 'false', onclick: function () { o.open[id] = !isOpen; o.render(); } },
            h('span', { class: 'gl-pastq-words' },
              h('span', { class: 'gl-pastq-label' }, p.quarter.label),
              h('span', { class: 'gl-pastq-title' }, g.fromIdea ? g.fromIdea.title : g.text)),
            lb ? ratingPill(lb.rating) : G.pill(g.status === 'approved' ? 'No look-back' : 'Not approved'),
            G.icon('expand_more_rounded', 24, 'var(--ink3)', { class: 'g-icon gl-pastq-arrow' })),
          isOpen ? h('div', { class: 'gl-pastq-body' },
            text('gl-pastq-text', g.text),
            lb ? [gap(8), inset(lb.sentAt === '' ? o.lookBackLabel : o.lookBackLabel + ' · ' + G.day(lb.sentAt), lb.text)] : null) : null);
      }));
  }

  /** The four ratings, two by two. `theirPick` marks the person's own answer on the manager's review. */
  function ratingChoices(o) {
    return h('div', { class: 'gl-ratings', role: 'radiogroup' }, RATINGS.map(function (r) {
      var on = o.value === r, pick = o.theirPick === r && o.theirName != null;
      return h('button', {
        type: 'button', class: 'gl-rating' + (on ? ' is-on' : ''), role: 'radio', 'aria-checked': on ? 'true' : 'false',
        'aria-label': r.label + ', ' + r.sub + (pick ? ', ' + o.theirName + '’s pick' : ''),
        style: { '--gl-line': on ? r.dot : null }, onclick: function () { o.onChanged(r); },
      },
        h('span', { class: 'gl-rating-dot', style: { background: on ? r.dot : null } }),
        h('span', { class: 'gl-rating-words' },
          h('span', { class: 'gl-rating-label' }, r.label),
          h('span', { class: 'gl-rating-sub' }, r.sub),
          pick ? h('span', { class: 'gl-rating-pick' }, o.theirName + '’s pick') : null));
    }));
  }

  function checkLine(ok, value) {
    return h('div', { class: 'gl-check' },
      G.icon(ok ? 'check_rounded' : 'info_outline_rounded', 16, ok ? 'var(--green)' : 'var(--amber)'),
      text('gl-check-text', value));
  }

  /** A pushed screen in the app's frame; under its footer the home indicator's strip is the screen's own grey. */
  function frame(o) {
    var el = G.scaffold(o);
    el.className += ' gl-screen';
    return el;
  }

  // ---- the person's own Goals section -----------------------------------------------------

  G.tab('goals', { label: 'Goals' }, function (ctx) {
    var view = null, error = null, open = {}, stamp = 0;

    function set(raw) {
      stamp += 1;
      view = goalsOf(raw);
      error = null;
      ctx.render();
      ctx.badge(badgeOf(view));
    }
    /** Reads the goals. An answer that comes after a newer one (a goal just sent, a note just added) is dropped. */
    function load() {
      var mine = stamp;
      return G.api.get('/goals').then(function (raw) { if (mine === stamp) set(raw); }, function (e) { if (mine !== stamp) return; error = e; ctx.render(); });
    }
    function write(idea) {
      var v = view;
      ctx.open('goals/write', { view: v.raw, idea: idea || (v.goal && v.goal.fromIdea) || null }).then(function (r) { if (r) set(r); });
    }
    function lookBack(q, g, rawQuarter) {
      ctx.open('goals/look-back', { quarter: rawQuarter, goal: g.raw, managerFirst: view.managerFirst, today: view.today }).then(function (r) { if (r) set(r); });
    }
    function note(g, speak) {
      ctx.sheet('goals/note', { title: 'Note for your 1:1', hint: 'What do you want to bring up?', speak: !!speak }).then(function (value) {
        // A sheet tapped away cannot say so itself: nothing is left listening.
        G.listenCancel();
        if (value == null) return;
        G.api.post('/goals/' + enc(g.id) + '/notes', { text: value }).then(set, function (e) { G.toast(e); });
      });
    }

    /** The line at the top once something has happened to the goal. */
    function bannerFor(v, g, q, today) {
      var mgr = v.managerFirst;
      if (g.status === 'approved') {
        var at = g.approvedAt;
        if (at == null) return null;
        var starts = today < q.startsOn;
        if (!starts && at !== today) return null;
        return banner({ icon: 'check_circle_outline_rounded', title: mgr + ' approved your goal', sub: starts ? G.day(at) + ' · it starts on ' + G.day(q.startsOn) : G.day(at), fg: 'var(--green)', bg: 'var(--green-tint)' });
      }
      if (g.status === 'changes') {
        var sg = g.suggestion;
        return banner({ icon: 'edit_note_rounded', title: mgr + ' suggested changes', sub: sg == null || sg.at === '' ? null : G.day(sg.at) + ' · edit your goal and send it again', fg: 'var(--brand)', bg: 'var(--brand-subtle)' });
      }
      if (g.status === 'lookedBack' || g.status === 'reviewed') {
        var parts = [];
        if (g.lookBack) parts.push(G.day(g.lookBack.sentAt));
        if (v.next) parts.push('your goal for ' + v.next.label + ' opens on ' + G.day(v.next.opensOn));
        return banner({ icon: 'check_circle_outline_rounded', title: 'Your look-back is with ' + mgr + ' and HR', sub: parts.join(' · '), fg: 'var(--green)', bg: 'var(--green-tint)' });
      }
      return null;
    }

    function myGoalCard(v, g, q, today) {
      var mgr = v.managerFirst, open_ = q.lookBackOpen;
      var st = g.status === 'waiting' ? waitingFor(mgr)
        : g.status === 'changes' ? { text: 'Changes suggested', fg: 'var(--amber)', bg: 'var(--amber-tint)' }
        : g.status === 'approved' ? IN_PROGRESS
        : { text: 'Review sent', fg: 'var(--green)', bg: 'var(--green-tint)' };
      return G.card({ padding: 14, class: 'gl-col', label: 'Goal for ' + q.label + '. ' + st.text },
        quarterLine(q.label, status(st)),
        gap(10),
        label('What will you achieve by ' + G.day(q.endsOn) + '?', 15),
        gap(6),
        text('gl-goal-text', g.text),
        g.status === 'changes' && g.suggestion ? [gap(10), inset(mgr + '’s note', '“' + g.suggestion.text + '”')] : null,
        gap(12),
        quarterBar(q, today),
        g.status === 'waiting' ? [gap(10), text('gl-goal-sent', (g.sentAt == null ? 'Sent' : 'Sent ' + G.day(g.sentAt)) + '. You can still edit it until ' + mgr + ' reviews.')] : null,
        g.status === 'changes' && v.canWrite ? [gap(12), G.button({ label: 'Edit and send again', onPressed: function () { write(); } })] : null,
        g.status === 'approved' ? [gap(10), divider(),
          h('button', { type: 'button', class: 'gl-look' + (open_ ? ' is-open' : ''), disabled: !open_, onclick: open_ ? function () { lookBack(q, g, v.raw.current); } : null },
            h('span', { class: 'gl-look-text' }, 'Look back on your goal'),
            open_ ? null : h('span', { class: 'gl-look-when' }, 'Opens ' + G.day(q.lookBackOpensOn)),
            G.icon('chevron_right_rounded', 24, open_ ? 'var(--brand)' : 'var(--line-strong)'))] : null);
    }

    function draw() {
      var v = view;
      if (!v) {
        return h('div', { class: 'gl-tab', key: 'wait' }, error
          ? G.message({ title: 'Couldn’t load your goals', body: 'Check your connection.', onRetry: load })
          : loading());
      }
      if (!v.enabled || !v.setUp || !v.current) return h('div', { class: 'gl-tab', key: 'off' }, G.message({ title: 'Goals aren’t set up yet' }));
      var q = v.current, g = v.goal, mgr = v.managerFirst, today = dayOf(v.today), todayYmd = v.today === '' ? ymdOf(today) : v.today;
      var rows = [];
      if (v.lookBackDue && v.lookBackGoal) {
        var dq = v.lookBackDue, dg = v.lookBackGoal;
        rows.push(G.card({ color: 'var(--amber-tint)', border: 'var(--amber-tint)', class: 'gl-due', key: 'due', onTap: function () { lookBack(dq, dg, v.raw.lookBackDue); } },
          G.icon('flag_outlined', 24, 'var(--amber)'),
          h('span', { class: 'gl-due-words' },
            h('span', { class: 'gl-due-title' }, 'Look back on your ' + dq.label + ' goal'),
            todayYmd <= dq.endsOn ? h('span', { class: 'gl-due-when' }, 'Needed by ' + G.day(dq.endsOn)) : null),
          G.icon('chevron_right_rounded', 24, 'var(--amber)')));
      }
      if (v.joiner) rows.push(joinerCard(q, v.joinedOn, v.next));
      else if (!g) {
        if (v.managerName == null) rows.push(G.note({ icon: 'info_outline_rounded', title: 'Ask HR to add your manager, then set your goal here.', bg: 'var(--amber-tint)', fg: 'var(--amber)' }));
        else {
          rows.push(openLine(q, todayYmd));
          rows.push(writeOwnRow(function () { write(); }));
          if (v.ideas.length) rows.push(ideasCard(v.ideas, function (idea) { write(idea); }));
        }
      } else {
        var top = bannerFor(v, g, q, todayYmd);
        if (top) rows.push(top);
        rows.push(myGoalCard(v, g, q, today));
        if (g.status === 'approved') {
          rows.push(notesCard(g.myNotes, function (speak) { note(g, speak); }, q.lookBackOpen ? null : 'Your look-back opens ' + G.day(q.lookBackOpensOn) + '.'));
        }
        if (g.lookBack && (g.status === 'lookedBack' || g.status === 'reviewed')) {
          var lb = g.lookBack;
          rows.push(G.card({ class: 'gl-col gl-mine' },
            text('gl-card-title', 'Your review'), gap(8), ratingPill(lb.rating), gap(8),
            text('gl-body', lb.text), gap(8),
            text('gl-small', 'Sent to ' + mgr + ' and HR · ' + G.day(lb.sentAt))));
        }
      }
      if (v.past.length && !v.joiner) rows.push(pastQuarters({ items: v.past, lookBackLabel: 'Your look-back', title: 'Past quarters', open: open, render: ctx.render }));
      return h('div', { class: 'gl-tab', key: 'on' },
        h('div', { class: 'g-scroll gl-list gl-pull', key: 'list' }, rows),
        g && g.status === 'waiting' && v.canWrite ? h('div', { class: 'gl-foot', key: 'foot' }, G.button({ label: 'Edit goal', onPressed: function () { write(); } })) : null);
    }

    pull.read = load;
    load();
    return {
      view: draw,
      // A screen over the tab closed: what it changed is read again.
      refresh: function () { load(); },
      // The tab picked afresh: as it opens.
      reset: function () {
        view = null; error = null; open = {};
        ctx.render();
        load();
      },
    };
  });

  // ---- writing the goal ------------------------------------------------------------------

  /** Write (or rewrite) the quarter's goal and send it to the manager. */
  G.screen('goals/write', function (ctx) {
    var v = goalsOf(ctx.params.view), g = v.goal, q = v.current, mgr = v.managerFirst || 'your';
    var pi = map(ctx.params.idea), idea = pi ? { title: s(pi.title) || '', from: s(pi.from) || '' } : null;
    // An idea starts the box with its words, ready to edit.
    var box = writeBox(ctx, (g && g.text) || (idea && idea.title) || ''), sending = false;

    function leave(result) { box.dispose(); ctx.close(result); }
    function send() {
      sending = true;
      ctx.render();
      var body = { text: box.text.trim() };
      if (idea) body.fromIdea = { title: idea.title, from: idea.from };
      G.api.post('/goals', body).then(function (r) { leave(r); }, function (e) { G.toast(e); }).then(function () { sending = false; ctx.render(); });
    }
    return {
      view: function () {
        if (!q) return frame({ title: 'Your goal', body: G.message({ title: 'Goals aren’t set up yet' }), bodyClass: 'gl-center', onBack: function () { leave(null); } });
        var t = box.text.trim();
        var check = t === '' ? { icon: 'info_outline_rounded', fg: 'var(--ink3)', text: 'Add a number so you both know when it’s done' }
          : goalHasNumber(t) ? { icon: 'check_circle_outline_rounded', fg: 'var(--green)', text: 'Suwi: it has a number, so it can be measured' }
          : { icon: 'info_outline_rounded', fg: 'var(--amber)', text: 'Suwi: add a number, like how many or how often' };
        return frame({
          title: g == null ? 'Your goal' : 'Edit your goal', subtitle: rangeOf(q), bodyClass: 'gl-page', onBack: function () { leave(null); },
          body: [
            g && g.status === 'changes' && g.suggestion ? [inset(mgr + '’s note', '“' + g.suggestion.text + '”'), gap(16)] : null,
            label('What will you achieve by ' + G.day(q.endsOn) + '?', 18),
            gap(12),
            idea ? [h('div', { class: 'gl-from', key: 'from' },
              h('div', { class: 'gl-from-text' }, h('b', null, 'From Suwi’s idea'), idea.from === '' ? '. Make it yours.' : ' · based on feedback from ' + idea.from + '. Make it yours.'),
              // A new goal goes back to the ideas; an edit just drops the tag.
              h('button', { type: 'button', class: 'gl-textbtn gl-from-change', onclick: g == null ? function () { leave(null); } : function () { idea = null; ctx.render(); } }, h('span', null, 'Change'))),
              gap(12)] : null,
            box.view({ minLines: 7, hint: 'What you will do, the number that shows it’s done, and by when. For example: reply to design review requests within 1 working day, in 10 of 12 weeks.' }),
            gap(10),
            h('div', { class: 'gl-suwi-check', role: 'status', 'aria-live': 'polite', key: 'check' }, G.icon(check.icon, 16, check.fg), h('div', { class: 'gl-suwi-check-text', style: { color: check.fg } }, check.text)),
            gap(14),
            h('div', { class: 'gl-quarter-row' }, h('span', { class: 'gl-quarter-name' }, 'Quarter'), h('span', { class: 'gl-quarter-range' }, rangeOf(q))),
            gap(12),
            lock(mgr + ' sees this goal and can approve it or suggest changes. You’ll see the answer here.'),
          ],
          footer: G.button({ label: 'Send to ' + mgr, busy: sending, onPressed: t.length >= 10 ? send : null }),
        });
      },
    };
  });

  // ---- the look-back -----------------------------------------------------------------------

  /** The compulsory look-back: how it went, on the 4-point scale, and why. */
  G.screen('goals/look-back', function (ctx) {
    var q = quarterOf(ctx.params.quarter) || quarterOf({}), goal = goalOf(ctx.params.goal) || goalOf({});
    var mgr = s(ctx.params.managerFirst) || 'your';
    var given = s(ctx.params.today) || '';
    var rating = null, sending = false, showGoal = false, box = writeBox(ctx, '');

    function leave(result) { box.dispose(); ctx.close(result); }
    function send() {
      sending = true;
      ctx.render();
      G.api.post('/goals/' + enc(goal.id) + '/look-back', { rating: rating.wire, text: box.text.trim() })
        .then(function (r) { leave(r); }, function (e) { G.toast(e); }).then(function () { sending = false; ctx.render(); });
    }
    return {
      view: function () {
        var today = given === '' ? ymdOf(dayOf('')) : given;
        var hasText = box.text.trim().length >= 10, ready = rating != null && hasText;
        return frame({
          title: 'Look back on your goal', subtitle: today <= q.endsOn ? 'Needed by ' + G.day(q.endsOn) : q.label, bodyClass: 'gl-page', onBack: function () { leave(null); },
          body: [
            G.card({ padding: 0, class: 'gl-col' },
              h('button', { type: 'button', class: 'gl-yours', 'aria-expanded': showGoal ? 'true' : 'false', onclick: function () { showGoal = !showGoal; ctx.render(); } },
                h('span', { class: 'gl-yours-text' }, 'Your goal · ' + q.label),
                G.icon(showGoal ? 'expand_less_rounded' : 'expand_more_rounded', 24, 'var(--ink3)')),
              showGoal ? text('gl-yours-goal', goal.text) : null),
            gap(18),
            label('How did you do against your goal?', 18),
            gap(10),
            ratingChoices({ value: rating, onChanged: function (r) { rating = r; ctx.render(); } }),
            gap(18),
            label('What did you do, and what got in the way?'),
            gap(8),
            box.view({ minLines: 7, maxLength: 2000, hint: 'What you did against the number, what helped, and any difficulty you hit. Speak it if that’s easier.' }),
            gap(12),
            lock('Goes to ' + mgr + ' and HR. You can’t skip this one.'),
          ],
          footer: [
            text('gl-foot-hint', ready ? mgr + ' and HR get it right away' : !hasText ? 'Write or speak a few lines to send' : 'Pick how you did to send'),
            gap(8),
            G.button({ label: 'Send review', busy: sending, onPressed: ready ? send : null }),
          ],
        });
      },
    };
  });

  // ---- a note for the 1:1 ------------------------------------------------------------------

  /** A sheet with one text box (and Speak); closes with the text, or null. */
  G.sheetScreen('goals/note', function (ctx) {
    var p = ctx.params || {}, box = writeBox(ctx, ''), min = typeof p.minLength === 'number' ? p.minLength : 1;
    // The app's own sheet for a note: 20 pt corners, and the keyboard's room instead of the home indicator's.
    requestAnimationFrame(function () {
      var mine = document.querySelector('.gl-sheet'), panel = mine && mine.closest('.g-sheet-panel');
      if (panel) panel.classList.add('gl-sheet-panel');
      if (p.speak) box.toggle();
    });
    return {
      handle: false,
      view: function () {
        var ok = box.text.trim().length >= min;
        return h('div', { class: 'gl-sheet' },
          text('gl-sheet-title', s(p.title) || ''),
          s(p.help) ? [gap(4), text('gl-sheet-help', p.help)] : null,
          gap(12),
          box.view({ hint: s(p.hint) || '', minLines: 3, maxLength: 800 }),
          gap(12),
          G.button({ label: s(p.action) || 'Save note', onPressed: ok ? function () { var value = box.text.trim(); box.dispose(); ctx.close(value); } : null }));
      },
    };
  });

  // ---- a manager's view of a report's goals ---------------------------------------------------

  /**
   * A report's goals, on the app's person screen with its Goals tab on show: who they are, what is
   * still to do for them, then the goal in its state. `bare` draws the goals alone.
   */
  G.screen('person/goals', function (ctx) {
    var p = ctx.params || {}, userId = String(p.userId == null ? '' : p.userId), bare = p.bare === true;
    var given = { userId: userId, name: s(p.name) || 'A colleague', initials: s(p.initials) || (s(p.name) ? G.initials(p.name) : '?'), photoUrl: s(p.photoUrl), role: s(p.role) };
    var about = null, data = null, error = null, busy = false, rating = null, showEarlier = false, open = {};
    var comment = writeBox(ctx, '');

    function who() { return (about && about.person) || (!s(p.name) && data && data.person.userId ? data.person : given); }
    /** Who they are and what is still to do, for the bar and the list above the goal. */
    function loadAbout() {
      if (bare) return;
      G.api.get('/people/' + enc(userId)).then(function (j) { about = personViewOf(j); ctx.render(); }, function () {});
    }
    function load() {
      return G.api.get('/people/' + enc(userId) + '/goals').then(function (j) { data = personGoalsOf(j); ctx.render(); }, function (e) { error = e; ctx.render(); });
    }
    function run(call) {
      busy = true;
      ctx.render();
      call().then(function (j) { data = personGoalsOf(j); ctx.render(); loadAbout(); }, function (e) { G.toast(e); }).then(function () { busy = false; ctx.render(); });
    }
    function suggest(g) {
      ctx.open('goals/suggest', { userId: userId, name: who().name, goal: g.raw }).then(function (r) {
        if (!r) return;
        data = personGoalsOf(r);
        ctx.render();
        loadAbout();
      });
    }
    function note(g, speak) {
      ctx.sheet('goals/note', { title: 'Note for your 1:1', hint: 'What do you want to bring up?', speak: !!speak }).then(function (value) {
        G.listenCancel();
        if (value == null) return;
        run(function () { return G.api.post('/goals/' + enc(g.id) + '/notes', { text: value }); });
      });
    }
    function pick() {
      ctx.open('reviewers', { userId: userId, name: who().name }).then(loadAbout);
    }
    function leave(result) { comment.dispose(); ctx.close(result); }

    /** A quarter with no goal from them: not sent yet, or they joined partway. */
    function noGoal(d, first) {
      var q = d.current, today = d.today === '' ? ymdOf(dayOf('')) : d.today, line;
      if (d.joiner) {
        line = d.joinedOn == null ? first + ' joined partway through ' + q.label + ', so there’s no goal this quarter.'
          : first + ' joined on ' + G.day(d.joinedOn) + ', partway through ' + q.label + ', so there’s no goal this quarter.';
      } else {
        line = today > q.setBy ? first + '’s goal was due on ' + G.day(q.setBy, { weekday: true }) + '.' : first + '’s goal is due by ' + G.day(q.setBy, { weekday: true }) + '.';
      }
      return G.card({ padding: 14, class: 'gl-col', key: 'none' },
        quarterLine(q.label, status({ text: d.joiner ? 'No goal this quarter' : 'Not sent yet', fg: 'var(--ink2)', bg: 'var(--subtle)' })),
        gap(10),
        text('gl-goal-text', line));
    }

    /** The goal that needs the manager first, in its state. */
    function focus(d, g, q, first, today) {
      var acts = d.canAct, todayYmd = d.today === '' ? ymdOf(today) : d.today, sg = g.suggestion;
      var words = text('gl-goal-text', g.text);
      if (g.status === 'waiting') {
        var sentLine = [];
        if (g.sentAt != null) sentLine.push('Sent ' + G.day(g.sentAt));
        if (todayYmd <= q.setBy) sentLine.push('review by ' + G.day(q.setBy));
        return [
          G.card({ padding: 14, class: 'gl-col', key: 'goal' },
            quarterLine(q.label, status({ text: 'Needs your review', fg: 'var(--amber)', bg: 'var(--amber-tint)' })),
            gap(10),
            label('What ' + first + ' will achieve by ' + G.day(q.endsOn), 15),
            gap(6),
            words,
            sg ? [gap(10), inset(sg.at === '' ? 'Your note' : 'Your note · ' + G.day(sg.at), '“' + sg.text + '”',
              g.previousText == null ? null : h('div', { class: 'gl-earlier' },
                h('button', { type: 'button', class: 'gl-earlier-link', onclick: function () { showEarlier = !showEarlier; ctx.render(); } }, showEarlier ? 'Hide the earlier version' : 'See the earlier version'),
                showEarlier ? [gap(4), text('gl-earlier-text', g.previousText)] : null))] : null,
            gap(10),
            text('gl-small-12', sentLine.join(' · '))),
          G.card({ color: 'var(--subtle)', border: 'var(--subtle)', padding: 14, class: 'gl-col', label: 'Suwi’s check', key: 'check' },
            h('div', { class: 'gl-suwi-head' }, h('img', { src: G.asset('icons/suwi_octopus.webp'), width: '24', height: '24', alt: '' }), h('span', null, 'Suwi’s check')),
            gap(6),
            checkLine(g.hasNumber === true, g.hasNumber === true ? 'Has a number, so you’ll both know when it’s done' : 'No number yet: you may not agree on when it’s done'),
            g.fromFeedback != null ? checkLine(true, g.fromFeedback) : null),
        ];
      }
      if (g.status === 'changes') {
        return [
          G.card({ padding: 14, class: 'gl-col', key: 'goal' },
            quarterLine(q.label, status(waitingFor(first))),
            gap(10),
            label('What ' + first + ' will achieve by ' + G.day(q.endsOn), 15),
            gap(6),
            words,
            sg ? [gap(10), inset(sg.at === '' ? 'Your note' : 'Your note · ' + G.day(sg.at), '“' + sg.text + '”')] : null),
        ];
      }
      if (g.status === 'approved') {
        return [
          G.card({ padding: 14, class: 'gl-col', key: 'goal' },
            quarterLine(q.label, status(IN_PROGRESS)),
            gap(10),
            words,
            gap(12),
            quarterBar(q, today),
            g.approvedAt != null ? [gap(10), text('gl-small-12', acts ? 'You approved it on ' + G.day(g.approvedAt) + '.' : 'Approved on ' + G.day(g.approvedAt) + '.')] : null),
          acts ? notesCard(g.managerNotes, function (speak) { note(g, speak); }, null) : null,
          text('gl-small-12 gl-centred', q.lookBackOpen ? 'Yours opens once ' + first + ' sends their look-back.'
            : first + '’s look-back opens ' + G.day(q.lookBackOpensOn) + '. Yours opens once they send it.'),
        ];
      }
      // Looked back on, or reviewed.
      var lb = g.lookBack, mr = g.managerReview;
      return [
        G.card({ color: 'var(--subtle)', border: 'var(--subtle)', padding: 14, class: 'gl-col', key: 'goal' },
          quarterLine('Goal · ' + q.label, g.approvedAt == null ? null : h('span', { class: 'gl-small' }, (acts ? 'You approved' : 'Approved') + ' ' + G.day(g.approvedAt))),
          gap(8),
          words,
          lb ? [gap(12), divider(true), gap(12),
            h('div', { class: 'gl-row' }, h('div', { class: 'gl-card-title gl-grow' }, first + '’s look-back'), ratingPill(lb.rating)),
            gap(6),
            text('gl-body', lb.text),
            lb.sentAt !== '' ? [gap(6), text('gl-small', 'Sent ' + G.day(lb.sentAt))] : null] : null),
        g.status === 'lookedBack' && acts ? [
          label('How did ' + first + ' do?', 18),
          ratingChoices({ value: rating, onChanged: function (r) { rating = r; ctx.render(); }, theirPick: lb ? lb.rating : null, theirName: first }),
          label('What should HR know?'),
          comment.view({ minLines: 4, maxLength: 2000, hint: 'Results against the number, and anything outside ' + first + '’s control.' }),
          lock('Only HR sees your rating and comment. ' + first + ' never does. HR uses it for pay reviews and support plans.'),
        ] : null,
        mr ? G.card({ padding: 14, class: 'gl-col', key: 'review' },
          h('div', { class: 'gl-row' }, h('div', { class: 'gl-card-title gl-grow' }, acts ? 'Your review for HR' : 'Manager’s review'), ratingPill(mr.rating)),
          gap(6),
          text('gl-body', mr.comment),
          mr.sentAt !== '' ? [gap(6), text('gl-small', 'Sent to HR · ' + G.day(mr.sentAt))] : null) : null,
      ];
    }

    /** The goals themselves: {rows} to scroll, or {middle} alone in the middle, and the foot's buttons. */
    function goals(first) {
      var d = data;
      if (!d) return { middle: error ? G.message({ title: 'Couldn’t load goals', body: String((error && error.message) || error), onRetry: load }) : loading() };
      var g = d.goal, today = dayOf(d.today);
      if (!g && !d.current) return { middle: G.message({ title: 'Goals aren’t set up yet' }) };
      var q = g ? g.quarterInfo : null, acts = d.canAct, rows = [];
      if (d.current && !d.currentGoal) rows.push(noGoal(d, first));
      if (g && q) rows.push(focus(d, g, q, first, today));
      if (d.others.length) {
        rows.push(pastQuarters({
          title: 'Other quarters', lookBackLabel: first + '’s look-back', open: open, render: ctx.render,
          items: d.others.filter(function (o) { return o.quarterInfo; }).map(function (o) { return { quarter: o.quarterInfo, goal: o }; }),
        }));
      }
      var foot = null;
      if (g && acts && g.status === 'waiting') {
        foot = h('div', { class: 'gl-foot gl-foot-two', key: 'foot' },
          h('div', { class: 'gl-foot-3' }, G.button({ label: 'Suggest changes', secondary: true, onPressed: busy ? null : function () { suggest(g); } })),
          h('div', { class: 'gl-foot-2' }, G.button({ label: 'Approve', busy: busy, onPressed: function () { run(function () { return G.api.post('/people/' + enc(userId) + '/goals/' + enc(g.id) + '/approve'); }); } })));
      } else if (g && acts && g.status === 'lookedBack') {
        var ok = rating != null && comment.text.trim().length >= 10;
        foot = h('div', { class: 'gl-foot', key: 'foot' },
          G.button({
            label: 'Send to HR', busy: busy,
            onPressed: ok ? function () { run(function () { return G.api.post('/people/' + enc(userId) + '/goals/' + enc(g.id) + '/review', { rating: rating.wire, comment: comment.text.trim() }); }); } : null,
          }));
      }
      return { rows: rows, foot: foot };
    }

    function todoRow(words, when, action, onTap) {
      return h('div', { class: 'gl-todo' },
        h('span', { class: 'gl-todo-dot' }),
        h('div', { class: 'gl-todo-text' }, h('b', null, words), when ? h('span', { class: 'gl-todo-when' }, ' · ' + when) : null),
        h('button', { type: 'button', class: 'gl-textbtn', onclick: onTap }, h('span', null, action)));
    }

    pull.read = load;
    loadAbout();
    load();
    return {
      view: function () {
        var person = who(), first = firstOf(person.name), part = goals(first);
        var list = part.middle
          ? h('div', { class: 'g-scroll gl-center', key: 'body' }, part.middle)
          : h('div', { class: 'g-scroll gl-list gl-pull', key: 'body' }, part.rows);
        if (bare) return h('div', { class: 'g-screen gl-screen gl-bare' }, list, part.foot || null);

        var goalTodo = about ? about.goalTodo : null, revTodo = about ? about.reviewersTodo : null, todos = [];
        // Already on Goals, where the review is.
        if (goalTodo) todos.push(todoRow(goalTodo.kind === 'review' ? 'Review ' + first + '’s goal' : 'Send HR your review of ' + first + '’s goal', null, 'Review', function () {}));
        if (revTodo) todos.push(todoRow('Pick who reviews ' + first, 'by ' + G.day(revTodo.pickBy), 'Pick', pick));
        var sub = [];
        if (person.role != null) sub.push(person.role);
        if (about && about.reportsToViewer) sub.push('reports to you');
        var el = frame({
          title: person.name, subtitle: sub.join(' · ') || ' ', onBack: function () { leave(null); },
          leading: G.avatar({ initials: person.initials, photoUrl: person.photoUrl, size: 32 }),
          actions: h('button', { type: 'button', class: 'gl-bar-action', 'aria-label': 'Pick reviewers', title: 'Pick reviewers', onclick: pick }, G.icon('group_add_outlined', 24, 'var(--ink2)')),
          body: null,
        });
        el.replaceChild(list, el.children[1]);
        el.insertBefore(h('div', { class: 'gl-tabs', role: 'tablist', key: 'tabs' },
          h('button', { type: 'button', class: 'gl-tabs-tab', role: 'tab', 'aria-selected': 'false', onclick: function () { leave({ tab: 'feedback' }); } }, h('span', { class: 'gl-tabs-label' }, 'Feedback')),
          h('button', { type: 'button', class: 'gl-tabs-tab is-on', role: 'tab', 'aria-selected': 'true' },
            h('span', { class: 'gl-tabs-label' }, 'Goals', goalTodo ? G.pill('1', { bg: 'var(--brand)', fg: '#fff' }) : null))), list);
        if (todos.length) {
          el.insertBefore(h('div', { class: 'gl-todos', key: 'todos' }, G.card({ padding: '4px 14px' }, todos.map(function (row, i) { return [i > 0 ? divider() : null, row]; }))), list);
        }
        if (part.foot) el.appendChild(part.foot);
        return el;
      },
    };
  });

  /** Suggest changes: a note the person reads; they edit the goal and send it again. The manager never edits the goal itself. */
  G.screen('goals/suggest', function (ctx) {
    var p = ctx.params || {}, userId = String(p.userId == null ? '' : p.userId), goal = goalOf(p.goal) || goalOf({});
    var first = firstOf(s(p.name) || 'A colleague'), q = goal.quarterInfo, sending = false, box = writeBox(ctx, '');

    function leave(result) { box.dispose(); ctx.close(result); }
    function send() {
      sending = true;
      ctx.render();
      G.api.post('/people/' + enc(userId) + '/goals/' + enc(goal.id) + '/suggest', { note: box.text.trim() })
        .then(function (r) { leave(r); }, function (e) { G.toast(e); }).then(function () { sending = false; ctx.render(); });
    }
    return {
      view: function () {
        return frame({
          title: 'Suggest changes', subtitle: q == null ? null : rangeOf(q), bodyClass: 'gl-page', onBack: function () { leave(null); },
          body: [
            label(q == null ? 'What ' + first + ' will achieve' : 'What ' + first + ' will achieve by ' + G.day(q.endsOn)),
            gap(8),
            text('gl-theirs', goal.text),
            gap(18),
            h('div', { class: 'gl-label gl-ask', role: 'heading' }, 'What should ' + first + ' change? ', h('span', { class: 'gl-ask-who' }, '(' + first + ' sees this)')),
            gap(8),
            box.view({ minLines: 4, maxLength: 800, hint: 'A line so ' + first + ' knows what to change' }),
            gap(12),
            lock(first + ' sees your note with the goal, edits it and sends it to you again.'),
          ],
          footer: G.button({ label: 'Send to ' + first, busy: sending, onPressed: box.text.trim().length >= 5 ? send : null }),
        });
      },
    };
  });
})();
