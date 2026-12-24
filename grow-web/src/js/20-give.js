/* Grow › Give (the app's give/give_screens.dart, give/give_kit.dart and give/grow_voice.dart):
 * the list of who you give feedback to, a group, a person's page, the form, "sent",
 * and talking instead of typing (the recorder and the check with Suwi's version).
 *
 * Screens: give/group, give/person, give/form, speak (see 01-routes.js for what each takes).
 */
(function () {
  'use strict';
  var h = G.h, gt = G.gt;
  var INK = 'var(--ink)', INK2 = 'var(--ink2)', INK3 = 'var(--ink3)', BRAND = 'var(--brand)';
  var seq = 0;

  // ---- what the server sends (grow_api.dart) ----------------------------------

  function str(v) { return typeof v === 'string' && v.length ? v : null; }
  function int(v) { return typeof v === 'number' && isFinite(v) ? Math.trunc(v) : 0; }
  function maps(v) { return Array.isArray(v) ? v.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); }) : []; }
  function map(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }

  var GROUPS = ['self', 'team', 'stakeholders', 'collaborators', 'review'];
  var GROUP_TITLE = { self: 'Yourself', team: 'Your team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', review: 'Monthly review' };
  function groupOf(raw) { return GROUPS.indexOf(raw) >= 0 ? raw : null; }

  function growPerson(j) {
    j = j || {};
    return { userId: str(j.userId) || '', name: str(j.name) || 'A colleague', initials: str(j.initials) || '?', photoUrl: str(j.photoUrl), role: str(j.role) };
  }
  function givePerson(j) {
    j = j || {};
    var p = growPerson(j);
    p.group = groupOf(j.group) || 'team';
    p.given = j.given === true;
    p.last = str(j.last);
    p.todo = (Array.isArray(j.todo) ? j.todo : []).filter(function (t) { return typeof t === 'string'; });
    return p;
  }
  function growWindow(raw) {
    var j = map(raw);
    return j ? { period: str(j.period) || '', opensOn: str(j.opensOn) || '', closesOn: str(j.closesOn) || '', pickBy: str(j.pickBy) } : null;
  }
  function giveView(j) {
    j = j || {};
    var v = {
      enabled: false, setUp: false, window: null, nextOpensOn: null, nextClosesOn: null, closed: null, voiceSeconds: null,
      given: 0, total: 0, self: null, manager: null, teamKind: 'peers', teamNamed: true, team: [],
      stakeholdersNamed: true, stakeholders: [], collaboratorsNamed: true, collaborators: [], minReplies: 3,
    };
    if (j.enabled !== true) return v;
    v.enabled = true;
    if (j.setUp !== true) return v;
    v.setUp = true;
    var self = map(j.self), team = map(j.team) || {}, st = map(j.stakeholders) || {}, co = map(j.collaborators) || {}, mgr = map(j.manager), closed = map(j.closed);
    v.window = growWindow(j.window);
    v.nextOpensOn = str(j.nextOpensOn);
    v.nextClosesOn = str(j.nextClosesOn);
    v.closed = closed ? { period: str(closed.period) || '', closesOn: str(closed.closesOn) || '', given: int(closed.given), total: int(closed.total), missed: int(closed.missed) } : null;
    v.voiceSeconds = typeof j.voiceSeconds === 'number' ? int(j.voiceSeconds) : null;
    v.given = int(j.given);
    v.total = int(j.total);
    v.self = self ? { given: self.given === true, managerName: str(self.managerName) || 'Your manager' } : null;
    v.manager = mgr ? givePerson(mgr) : null;
    v.teamKind = str(team.kind) || 'peers';
    v.teamNamed = team.named !== false;
    v.team = maps(team.people).map(givePerson);
    v.stakeholdersNamed = st.named !== false;
    v.stakeholders = maps(st.people).map(givePerson);
    v.collaboratorsNamed = co.named !== false;
    v.collaborators = maps(co.people).map(givePerson);
    v.minReplies = typeof j.minReplies === 'number' ? int(j.minReplies) : 3;
    return v;
  }
  function givePage(j) {
    j = j || {};
    return {
      subject: growPerson(map(j.subject) || {}),
      group: groupOf(j.group) || 'team',
      named: j.named !== false,
      minReplies: typeof j.minReplies === 'number' ? int(j.minReplies) : 3,
      managerName: str(j.managerName),
      questions: maps(j.questions).map(function (q) { return { id: str(q.id) || '', text: str(q.text) || '' }; }),
      window: growWindow(j.window),
      voiceSeconds: typeof j.voiceSeconds === 'number' ? int(j.voiceSeconds) : null,
      canGive: j.canGive === true,
      sentAt: str(j.sentAt),
      history: maps(j.history).map(function (x) {
        return {
          period: str(x.period) || '', sentAt: str(x.sentAt) || '',
          answers: maps(x.answers).map(function (a) { return { question: str(a.question) || '', score: int(a.score), comment: str(a.comment) }; }),
        };
      }),
      firstTime: j.firstTime === true,
      relation: str(j.relation) || str(j.group) || 'team',
      joinedOn: str(j.joinedOn),
    };
  }
  function pagePath(userId, group) { return '/give/' + encodeURIComponent(userId) + '?group=' + group; }

  /** The person giving: the app's signed-in user. */
  function viewer() {
    var u = (G.S && G.S.user) || {}, name = String(u.name || '');
    return { name: name, initials: G.initials(name), photoUrl: str(u.photoUrl), first: name.trim().split(/\s+/)[0] || '' };
  }
  /** "Couldn’t load" under a failed call: the server's sentence, or a plain one. */
  function loadError(e) { return e && e.status ? e.message : 'Check your connection.'; }

  // ---- Give's shared pieces (give_kit.dart) -----------------------------------

  var ICON = {
    lock: 'icons/give_lock.png', star: 'icons/give_star.png', manager: 'icons/received_manager.png',
    team: 'icons/received_team.png', stakeholders: 'icons/received_stakeholders.png', collaborators: 'icons/received_collaborators.png',
    suwi: 'icons/suwi_octopus.webp',
  };
  function groupIcon(g) { return g === 'stakeholders' ? ICON.stakeholders : g === 'collaborators' ? ICON.collaborators : g === 'team' ? ICON.team : ICON.manager; }
  function img(key, size) { return h('img', { src: G.asset(key), alt: '', width: size, height: size, style: { width: size + 'px', height: size + 'px', flex: 'none', objectFit: 'contain' } }); }

  /** '2026-12' → 'Dec 2026'; long: 'December 2026'. */
  function monthYear(period, long) { return G.month(period, !long) + ' ' + String(period).split('-')[0]; }
  function people(n) { return n + ' ' + (n === 1 ? 'person' : 'people'); }
  function text(value, size, weight, color, height, more) {
    var style = gt(size, weight, color, height);
    if (more) for (var k in more) style[k] = more[k];
    return h('div', { style: style }, value);
  }

  var TONE = {
    warning: ['var(--amber-tint)', 'var(--amber)'], info: ['var(--brand-subtle)', 'var(--brand)'], success: ['var(--green-tint)', 'var(--green)'],
    closed: ['var(--subtle)', 'var(--ink2)'],
  };
  /** A status pill with a dot: amber while nothing is done, blue part way, green when done. */
  function dotPill(label, tone) {
    var c = TONE[tone];
    return h('span', { class: 'gv-dotpill', style: { background: c[0], color: c[1] } }, h('i', { style: tone === 'closed' ? { background: 'var(--ink3)' } : null }), h('span', null, label));
  }
  function progressPill(done, total) { return dotPill(done + ' of ' + total, total > 0 && done >= total ? 'success' : done > 0 ? 'info' : 'warning'); }

  /** A tinted line with a 3D icon: who sees what. */
  function iconNote(icon, title, body) {
    return h('div', { class: 'gv-inote' }, img(icon, 32),
      h('div', { class: 'gv-col' }, text(title, 13, 600, INK, 18), body ? text(body, 12, 400, INK2, 17, { marginTop: '2px' }) : null));
  }
  /** A score out of 5 as five dots. */
  function dots(score) {
    var el = h('span', { class: 'gv-dots', role: 'img', 'aria-label': score + ' out of 5' });
    for (var i = 1; i <= 5; i++) el.appendChild(h('i', { style: { background: i <= score ? 'var(--brand)' : 'var(--line)' } }));
    return el;
  }
  function bone(width, height) { return h('span', { class: 'gv-bone', style: { width: width + 'px', height: (height || 12) + 'px' } }); }
  function boneRow() {
    return G.card({ padding: 14 }, h('div', { class: 'gv-row' },
      h('span', { class: 'gv-bone', style: { width: '40px', height: '40px', borderRadius: '50%' } }),
      h('div', { style: { marginLeft: '12px' } }, bone(120), h('div', { style: { height: '8px' } }), bone(80, 10))));
  }
  function chevron() { return G.icon('chevron_right_rounded', 18, INK3); }
  /** CircularProgressIndicator(color: brand), centred. */
  function busy() { return h('div', { class: 'gv-busy' }, h('span', { class: 'g-spin', style: { width: '36px', height: '36px', borderWidth: '4px', color: BRAND } })); }
  /** A Material TextButton: the words in brand (or [color]) over a 40 pt pill, 48 pt to touch. */
  function textButton(label, onTap, o) {
    o = o || {};
    return h('button', { type: 'button', class: 'gv-tbtn' + (o.icon ? ' has-icon' : ''), disabled: o.disabled, onclick: o.disabled ? null : onTap, key: o.key,
      style: gt(o.size || 13, 600, o.color || BRAND) },
      o.icon ? G.icon(o.icon, 18, BRAND) : null, h('span', null, label));
  }
  function relation(r) {
    return r === 'manager' ? 'Your manager' : r === 'stakeholders' ? 'Stakeholder' : r === 'collaborators' ? 'Collaborator' : r === 'self' ? 'Self-review' : 'Your team';
  }
  /** A GrowScaffold in Give's own class: the strip under the footer is the screen's ground, as the app's is. */
  function scaffold(o) {
    var el = G.scaffold(o);
    el.classList.add('gv-screen');
    if (o.class) el.classList.add(o.class);
    return el;
  }
  /** What give/person and give/form are opened with for someone on a list. */
  function personParams(p) { return { userId: p.userId, group: p.group, name: p.name, initials: p.initials, photoUrl: p.photoUrl, role: p.role }; }

  // ---- pull down to load again (Material's RefreshIndicator) ------------------

  function refresher(onRefresh) {
    var st = { y0: null, f: 0, mode: 'idle', t0: 0, raf: 0, node: null, scale: 1 };
    var SIZE = 41, BLOCK = 89; // the circle, and the circle with its 40 pt drop and margins
    function node(from) { var root = from && from.closest ? from.closest('.gv-tab') : null; st.node = (root && root.querySelector('.gv-ptr')) || st.node; return st.node; }
    function paint() {
      var el = st.node;
      if (!el || !el.isConnected) return;
      var top = 44 + (st.f - 1) * BLOCK;
      el.style.transform = 'translate(-50%, ' + top + 'px) scale(' + st.scale + ')';
      el.style.visibility = st.f > 0.5 && st.scale > 0 ? 'visible' : 'hidden';
      var c = el.firstChild, ctx2 = c.getContext('2d'), dpr = window.devicePixelRatio || 1;
      if (c.width !== SIZE * dpr) { c.width = SIZE * dpr; c.height = SIZE * dpr; }
      ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2.clearRect(0, 0, SIZE, SIZE);
      var r = (SIZE - 24) / 2, cx = SIZE / 2, cy = SIZE / 2, start, sweep, alpha = 1, arrow = 0;
      if (st.mode === 'refresh' || st.mode === 'done') {
        var t = ((performance.now() - st.t0) % 1333) / 1333;
        start = t * Math.PI * 2 * 1.5 - Math.PI / 2;
        sweep = (0.15 + 0.6 * (0.5 - 0.5 * Math.cos(t * Math.PI * 2))) * Math.PI * 2;
      } else {
        var v = Math.min(1, st.f / 1.0); // the drag's value: the arc grows to three quarters, the arrow comes in
        sweep = Math.max(0.001, 0.75 * v) * Math.PI * 2;
        start = -Math.PI / 2 + v * Math.PI;
        alpha = Math.min(1, 0.3 + 0.7 * v);
        arrow = Math.max(0, Math.min(1, (v - 0.1) / 0.23));
      }
      ctx2.globalAlpha = alpha;
      ctx2.strokeStyle = '#0571A6'; ctx2.fillStyle = '#0571A6'; ctx2.lineWidth = 2.5;
      ctx2.beginPath(); ctx2.arc(cx, cy, r, start, start + sweep); ctx2.stroke();
      if (arrow > 0) {
        var end = start + sweep, ux = Math.cos(end), uy = Math.sin(end), ar = 2.5 * 2 * arrow;
        var px = cx + ux * r - uy * ar, py = cy + uy * r + ux * ar;
        ctx2.beginPath();
        ctx2.moveTo(cx + ux * (r - ar), cy + uy * (r - ar));
        ctx2.lineTo(cx + ux * (r + ar), cy + uy * (r + ar));
        ctx2.lineTo(px, py);
        ctx2.closePath(); ctx2.fill();
      }
    }
    function animate(to, ms, key, then) {
      var from = st[key], t0 = performance.now();
      cancelAnimationFrame(st.raf);
      (function step() {
        var k = ms ? Math.min(1, (performance.now() - t0) / ms) : 1;
        st[key] = from + (to - from) * k;
        paint();
        if (k < 1) st.raf = requestAnimationFrame(step); else if (then) then();
      })();
    }
    function spin() { if (st.mode !== 'refresh' && st.mode !== 'done') return; paint(); st.spin = requestAnimationFrame(spin); }
    function finish() {
      st.mode = 'done';
      animate(0, 200, 'scale', function () { cancelAnimationFrame(st.spin); st.mode = 'idle'; st.f = 0; st.scale = 1; paint(); });
    }
    // Listened for on the document, not with ontouch… on the list: a browser without a touch
    // screen has no such property, and the list is redrawn while a finger is down.
    var on = {
      start: function (e) {
        st.y0 = null; st.list = null;
        if (st.mode !== 'idle' || !e.touches || e.touches.length !== 1) return;
        var s = e.target && e.target.closest ? e.target.closest('.gv-list') : null;
        if (!s || s.scrollTop > 0) return;
        node(s);
        st.list = s;
        st.y0 = e.touches[0].clientY; st.h = s.clientHeight || 600;
      },
      move: function (e) {
        if (st.y0 == null || !st.list || (st.mode !== 'idle' && st.mode !== 'drag')) return;
        var s = st.list, dy = e.touches[0].clientY - st.y0;
        if (dy <= 0 || s.scrollTop > 0) { if (st.mode === 'drag') { st.mode = 'idle'; st.f = 0; paint(); } return; }
        st.mode = 'drag';
        st.f = 1.5 * Math.min(1, dy / (st.h * 0.25));
        paint();
      },
      end: function () {
        if (st.mode !== 'drag') { st.y0 = null; return; }
        st.y0 = null;
        if (st.f >= 1) {
          st.mode = 'refresh'; st.t0 = performance.now();
          animate(1, 150, 'f');
          spin();
          Promise.resolve().then(onRefresh).then(finish, finish);
        } else {
          st.mode = 'cancel';
          animate(0, 200, 'f', function () { st.mode = 'idle'; paint(); });
        }
      },
    };
    document.addEventListener('touchstart', on.start, { passive: true });
    document.addEventListener('touchmove', on.move, { passive: true });
    document.addEventListener('touchend', on.end, { passive: true });
    document.addEventListener('touchcancel', on.end, { passive: true });
    return {
      view: function () { return h('div', { class: 'gv-ptr', 'data-keep': '', key: 'ptr', 'aria-hidden': 'true' }, h('canvas', { width: SIZE, height: SIZE })); },
    };
  }

  // ---- the tab: who's on your list --------------------------------------------

  G.tab('give', { label: 'Give' }, function (ctx) {
    var view = null, error = null, inflight = null, askedAt = 0;
    var me = viewer();

    function load() {
      if (inflight) return inflight;
      askedAt = Date.now();
      inflight = G.api.get('/give').then(function (j) {
        view = giveView(j);
        error = null;
        ctx.badge(view.setUp && view.window ? view.total - view.given : 0);
      }, function (e) { error = e || true; }).then(function () { inflight = null; ctx.render(); });
      return inflight;
    }
    function push(route, params) { return ctx.open(route, params).then(load); }
    var pull = refresher(load);

    function openGroup(v, group) {
      var period = v.window ? v.window.period : null;
      if (group === 'team' && v.teamKind === 'reports') {
        push('team', { people: v.team, period: period, named: v.teamNamed, minReplies: v.minReplies });
        return;
      }
      var list = group === 'stakeholders' ? v.stakeholders : group === 'collaborators' ? v.collaborators : v.team;
      var named = group === 'stakeholders' ? v.stakeholdersNamed : group === 'collaborators' ? v.collaboratorsNamed : v.teamNamed;
      push('give/group', { group: group, people: list, named: named, minReplies: v.minReplies, period: period });
    }

    function tile(o) {
      return G.card({ onTap: o.onTap, label: o.label, padding: 14, class: 'gv-tile', key: o.key },
        h('div', { class: 'gv-row' }, o.top, h('span', { class: 'gv-col' }), chevron()),
        text(o.title, 15, 600, INK, 20, { marginTop: '10px' }),
        h('div', { class: 'gv-ell', style: gt(12, 400, INK3, 16) }, o.sub),
        h('div', { style: { marginTop: '10px', display: 'flex' } }, o.pill));
    }
    function groupTile(v, group, title, list) {
      var done = list.filter(function (p) { return p.given; }).length;
      return tile({
        key: group, title: title, sub: people(list.length), top: G.avatarStack(list, { size: 26 }), pill: progressPill(done, list.length),
        label: title + ', ' + people(list.length) + '. ' + done + ' of ' + list.length + ' given',
        onTap: function () { openGroup(v, group); },
      });
    }
    function selfTile(given) {
      return G.card({ onTap: function () { push('give/form', { userId: '', group: 'self' }); }, padding: 14, key: 'self',
        label: 'Yourself. Self-review. ' + (given ? 'Given' : 'Pending') },
        h('div', { class: 'gv-row' },
          h('span', { class: 'gv-selfring' }, h('span', null, G.selfFace({ initials: me.initials, photoUrl: me.photoUrl, size: 40 }))),
          h('div', { class: 'gv-col', style: { marginLeft: '12px' } }, text('Yourself', 15, 600, INK, 20), text('Just you', 12, 400, INK3, 16)),
          dotPill(given ? 'Given' : 'Pending', given ? 'success' : 'warning'),
          h('span', { style: { width: '4px', flex: 'none' } }), chevron()));
    }
    /** No window open: all caught up (with when the next one runs), or the last one closed with some left ungiven. */
    function betweenWindows(v) {
      var closed = v.closed;
      if (closed && closed.missed > 0) {
        return G.card({ key: 'closed' },
          h('div', { class: 'gv-row' }, h('div', { class: 'gv-col', style: gt(15, 600, INK) }, G.month(closed.period) + ' feedback'), dotPill('Closed', 'closed')),
          text('The window closed on ' + G.day(closed.closesOn, { year: true }) + '. You didn’t give ' + closed.missed + ' of your ' + closed.total + ' ' + (closed.total === 1 ? 'review' : 'reviews') + '. If you need more time, ask HR to reopen it for you.',
            13, 400, INK2, 19, { marginTop: '8px' }));
      }
      var opens = v.nextOpensOn, closes = v.nextClosesOn;
      return G.card({ padding: '24px 20px', key: 'caught-up', class: 'gv-caught' },
        img(ICON.star, 48),
        text('You’re all caught up', 16, 600, INK, null, { marginTop: '12px' }),
        text(opens == null ? 'Your HR team hasn’t set the next feedback window yet.'
          : closes == null ? 'The next feedback window opens on ' + G.day(opens, { year: true }) + '.'
            : 'The next feedback window runs from ' + G.day(opens) + ' to ' + G.day(closes, { year: true }) + '.',
        13, 400, INK2, 19, { marginTop: '6px' }));
    }
    /** While the list loads: the shape of the real cards. */
    function skeleton() {
      function t() {
        return G.card({ padding: 14 }, h('div', { class: 'gv-bones' }, bone(70, 30), h('i', { style: { height: '12px' } }), bone(90), h('i', { style: { height: '6px' } }), bone(60, 10), h('i', { style: { height: '12px' } }), bone(50, 18)));
      }
      return h('div', { class: 'gv-tab', key: 'loading' }, h('div', { class: 'gv-skeleton', role: 'img', 'aria-label': 'Loading your list' },
        h('div', { class: 'gv-row', style: { justifyContent: 'space-between' } }, bone(140, 16), bone(110)),
        h('div', { style: { height: '16px' } }), boneRow(), h('div', { style: { height: '12px' } }),
        h('div', { class: 'gv-grid' }, t(), t(), t(), t())));
    }

    load();
    return {
      view: function () {
        var v = view;
        if (!v) {
          if (!error) return skeleton();
          return h('div', { class: 'gv-tab', key: 'error' }, G.message({ title: 'Couldn’t load your list', body: 'Check your connection.', onRetry: load }));
        }
        if (!v.enabled || !v.setUp) {
          return h('div', { class: 'gv-tab', key: 'off' }, G.message({ title: 'Feedback isn’t set up yet', body: 'Your HR team sets up who gives feedback and when. You’ll see your list here once it opens.' }));
        }
        var w = v.window, tiles = [];
        if (v.manager) {
          var m = v.manager;
          tiles.push(tile({
            key: 'manager', title: 'Your manager', sub: m.name, top: img(ICON.manager, 30), pill: dotPill(m.given ? 'Given' : 'Pending', m.given ? 'success' : 'warning'),
            label: 'Your manager, ' + m.name + '. ' + (m.given ? 'Given' : 'Pending') + '. Open profile',
            onTap: function () { push('give/person', personParams(m)); },
          }));
        }
        if (v.team.length) tiles.push(groupTile(v, 'team', 'Your team', v.team));
        if (v.stakeholders.length) tiles.push(groupTile(v, 'stakeholders', 'Stakeholders', v.stakeholders));
        if (v.collaborators.length) tiles.push(groupTile(v, 'collaborators', 'Collaborators', v.collaborators));
        return h('div', { class: 'gv-tab', key: 'list' },
          h('div', { class: 'g-scroll gv-list', key: 'scroll' },
            h('div', { class: 'gv-head' },
              h('div', { role: 'heading', style: gt(16, 600, INK, 22) }, 'Who’s on your list'),
              w ? h('div', { style: gt(12, 400, INK3) }, v.given + ' of ' + v.total + ' given · by ' + G.day(w.closesOn)) : null),
            h('div', { style: { height: '12px' } }),
            !w ? betweenWindows(v) : [
              v.self ? [selfTile(v.self.given), h('div', { style: { height: '12px' }, key: 'self-gap' })] : null,
              !tiles.length && !v.self
                ? G.message({ title: 'No one on your list this round', body: 'Your manager or HR picks who you give feedback to.' })
                : h('div', { class: 'gv-grid', key: 'grid' }, tiles),
            ]),
          pull.view());
      },
      refresh: function () { if (!inflight && Date.now() - askedAt > 1500) load(); },
      reset: function () { var s = document.querySelector('.g-pane[data-pane="give"] .g-scroll'); if (s) s.scrollTop = 0; },
    };
  });

  // ---- a group: the people in it, given or pending ------------------------------

  /** Who sees the giver's name in a group, as the list's top note. */
  function groupNote(group, named, minReplies) {
    if (named) return iconNote(groupIcon(group), 'They’ll see your name', 'Your name shows with what you write.');
    if (group === 'team') return G.note({ icon: 'lock_outline_rounded', title: 'Your name stays hidden. Each person sees only an average, once ' + minReplies + ' people reply.' });
    return iconNote(groupIcon(group), 'Your name stays hidden', 'Each person sees an average once ' + minReplies + ' people reply.');
  }
  /** One person you give feedback to: their face, name and role, then whether your feedback is given or pending. */
  function personRow(p, seed, onTap) {
    return G.card({ onTap: onTap, padding: '12px 14px', class: 'gv-prow', key: p.group + ':' + p.userId,
      label: [p.name].concat(p.role ? [p.role] : []).join(', ') + '. Your feedback ' + (p.given ? 'given' : 'pending') + '. Open profile' },
      h('div', { class: 'gv-row' },
        G.avatar({ initials: p.initials, photoUrl: p.photoUrl, size: 40, seed: seed }),
        h('div', { class: 'gv-col', style: { marginLeft: '12px' } }, text(p.name, 15, 600, INK, 20), p.role ? text(p.role, 12, 400, INK3, 16) : null),
        chevron()),
      h('div', { class: 'gv-divider', style: { margin: '8px 0' } }),
      h('div', { class: 'gv-row' },
        h('span', { class: 'gv-state', style: { background: p.given ? 'var(--green-tint)' : 'var(--amber-tint)' } },
          G.icon(p.given ? 'check_rounded' : 'schedule_rounded', 11, p.given ? 'var(--green)' : 'var(--amber)')),
        h('div', { style: gt(12, 400, INK2), class: 'gv-state-text' }, p.given ? 'Your feedback given' : 'Your feedback pending')));
  }
  function listHeading(title, trailing) {
    return h('div', { class: 'gv-lhead' }, h('div', { class: 'gv-col', role: 'heading', style: gt(13, 600, INK3) }, title),
      trailing != null ? h('div', { style: gt(12, 400, INK3) }, trailing) : null);
  }

  G.screen('give/group', function (ctx) {
    var P = ctx.params || {};
    var group = groupOf(P.group) || 'team';
    var list = maps(P.people).map(givePerson);
    var named = P.named !== false, minReplies = typeof P.minReplies === 'number' ? int(P.minReplies) : 3, period = str(P.period);

    function open(person) {
      ctx.open('give/person', personParams(person)).then(function () {
        return G.api.get('/give').then(function (j) {
          var v = giveView(j);
          var all = (v.manager ? [v.manager] : []).concat(v.team, v.stakeholders, v.collaborators);
          list = list.map(function (p) {
            for (var i = 0; i < all.length; i++) if (all[i].userId === p.userId && all[i].group === p.group) return all[i];
            return p;
          });
          ctx.render();
        }, function () {});
      });
    }
    return {
      view: function () {
        var given = list.filter(function (p) { return p.given; }).length;
        return scaffold({
          title: GROUP_TITLE[group],
          subtitle: [people(list.length)].concat(period ? [monthYear(period)] : []).join(' · '),
          body: h('div', { class: 'gv-pad' },
            groupNote(group, named, minReplies),
            h('div', { style: { height: '16px' } }),
            listHeading('People you review', given + ' of ' + list.length + ' given'),
            list.map(function (p, i) { return personRow(p, i, function () { open(p); }); }),
            text('Your manager picked these people for you. Open anyone to see what you gave them before.', 12, 400, INK3, 17, { marginTop: '8px' })),
        });
      },
    };
  });

  // ---- screens that follow one another in the same page -------------------------
  // The form gives way to "sent", and "sent" to the next person or the self-review
  // (the app's pushReplacement): each is drawn in this page in place of the last.

  function hosted(first) {
    return function (ctx) {
      var current = null, result = null;
      var nav = {
        open: ctx.open, render: ctx.render,
        close: function () { ctx.close(result); },
        sent: function () { result = { sent: true }; },
        replace: function (make, params) { current = make(nav, params || {}); ctx.render(); },
      };
      current = first(nav, ctx.params || {});
      return {
        view: function () { return current.view(); },
        back: function () { if (current.back) current.back(); else nav.close(); },
      };
    };
  }

  // ---- a person you give feedback to ---------------------------------------------

  function daysLeft(closesOn) {
    var d = G.daysUntil(closesOn);
    if (d < 0) return 'Closed';
    if (d === 0) return 'Last day';
    return d === 1 ? '1 day left' : d + ' days left';
  }
  function statusBar(bg, lead, label, after) {
    return h('div', { class: 'gv-status', style: { background: bg } }, lead,
      h('div', { class: 'gv-col' }, h('span', { style: gt(13, 600, INK) }, label), after ? h('span', { style: gt(13, 400, INK2) }, after) : null));
  }
  function firstTime(first, joinedOn) {
    return h('div', { class: 'gv-first' },
      h('span', { class: 'gv-first-ico' }, G.icon('chat_bubble_outline_rounded', 24, BRAND)),
      text('Your first feedback for ' + first, 15, 600, INK, null, { marginTop: '8px' }),
      text((joinedOn ? [first + ' joined in ' + G.month(joinedOn.substring(0, 7)) + '.'] : []).concat(['Once you give feedback, it shows up here, month by month.']).join(' '),
        13, 400, INK2, 19, { marginTop: '4px' }));
  }
  function historyCard(x) {
    var rows = [];
    x.answers.forEach(function (a, i) {
      if (i === 0) rows.push(h('div', { style: { height: '6px' } }));
      else rows.push(h('div', { class: 'gv-divider', style: { margin: '10px 0' } }));
      rows.push(h('div', { class: 'gv-row' }, h('div', { class: 'gv-col', style: gt(14, 600, INK, 20) }, a.question), h('span', { style: { width: '8px', flex: 'none' } }), dots(a.score)));
      rows.push(a.comment != null
        ? text('“' + a.comment + '”', 13, 400, INK2, 19, { marginTop: '4px' })
        : text('No comment on this one', 12, 400, INK3, null, { marginTop: '4px' }));
    });
    return G.card({ padding: '12px 14px 14px', label: 'Your feedback for ' + monthYear(x.period, true), key: 'history' },
      text(monthYear(x.period, true), 12, 600, INK3), rows);
  }
  /** How wide the months' menu is: its widest line, in steps of 56 pt (Material's popup menu). */
  function menuWidth(labels) {
    var probe = h('span', { style: { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', fontSize: 'calc(13px * var(--ts))', fontWeight: 400 } });
    document.body.appendChild(probe);
    var widest = 0;
    labels.forEach(function (l) { probe.textContent = l; widest = Math.max(widest, probe.getBoundingClientRect().width); });
    probe.remove();
    return Math.max(112, Math.min(280, Math.ceil((widest + 24) / 56) * 56));
  }

  function profile(nav, params) {
    var person = givePerson(params), known = !!str(params.name);
    var page = null, raw = null, error = null, month = 0, menu = null;
    var key = 'gv-person-' + (++seq);

    function load() {
      return G.api.get(pagePath(person.userId, person.group)).then(function (j) {
        raw = j; page = givePage(j);
        if (!known) { person.name = page.subject.name; person.initials = page.subject.initials; person.photoUrl = page.subject.photoUrl; }
        nav.render();
      }, function (e) { error = e || true; nav.render(); });
    }
    function give() {
      var p = page, s = p.subject;
      nav.open('give/form', { userId: s.userId, group: p.group, name: s.name, initials: s.initials, photoUrl: s.photoUrl, role: s.role, page: raw }).then(load);
    }
    function closeMenu() { if (!menu) return; menu = null; G.guardBack(false); nav.render(); }
    function openMenu(e) {
      var p = page, r = e.currentTarget.getBoundingClientRect();
      var width = menuWidth(p.history.map(function (x) { return monthYear(x.period, true); }));
      var height = Math.min(p.history.length * 48 + 16, window.innerHeight - 16);
      var left = Math.max(8, Math.min(r.right - width, window.innerWidth - 8 - width));
      var top = Math.max(8, Math.min(r.bottom, window.innerHeight - 8 - height));
      menu = { left: left, top: top, width: width };
      G.guardBack(true);
      nav.render();
    }
    load();

    return {
      back: function () { if (menu) closeMenu(); else nav.close(); },
      view: function () {
        var p = page, first = G.firstName(person.name), body;
        if (!p) {
          body = error ? G.message({ title: 'Couldn’t load', body: loadError(error), onRetry: load }) : busy();
        } else {
          var mon = p.window ? G.month(p.window.period) : null;
          var joined = p.joinedOn == null ? null : 'joined ' + monthYear(p.joinedOn.substring(0, 7));
          var toManager = p.relation === 'manager';
          var lock = toManager && !p.named
            ? 'Only you see this page. ' + first + ' never sees who said what, only an average once ' + p.minReplies + ' people reply.'
            : 'Only you see this page. It shows just the feedback you gave ' + first + ', not what others said or their score.';
          var x = p.history.length ? p.history[Math.max(0, Math.min(month, p.history.length - 1))] : null;
          var status = null;
          if (p.canGive && p.window) {
            status = statusBar('var(--amber-tint)', h('span', { class: 'gv-status-pill', style: gt(11, 600, 'var(--amber)') }, daysLeft(p.window.closesOn)),
              p.firstTime ? 'First feedback for ' + first : mon + ' feedback pending');
          } else if (p.sentAt != null) {
            status = statusBar('var(--green-tint)', h('span', { class: 'gv-status-check' }, G.icon('check_rounded', 13, 'var(--green)')),
              mon + ' feedback given', ' · ' + G.day(p.sentAt));
          }
          body = h('div', { class: 'gv-pad' },
            h('div', { class: 'gv-who' },
              G.avatar({ initials: person.initials, photoUrl: person.photoUrl, size: 64, seed: 0 }),
              text(person.name, 18, 600, INK, null, { marginTop: '8px' }),
              text((p.subject.role ? [p.subject.role] : []).concat([joined || relation(p.relation)]).join(' · '), 12, 400, INK3, null, { marginTop: '2px' })),
            h('div', { style: { height: '12px' } }),
            status ? [status, h('div', { style: { height: '12px' } })] : null,
            h('div', { class: 'gv-lock' }, G.icon('lock_outline_rounded', 14, INK3), h('div', { class: 'gv-col', style: gt(12, 400, INK3, 17) }, lock)),
            h('div', { style: { height: '16px' } }),
            !x ? firstTime(first, p.joinedOn) : [
              h('div', { class: 'gv-row' },
                h('div', { class: 'gv-col', role: 'heading', style: gt(13, 600, INK3) }, 'What you gave ' + first),
                h('button', { type: 'button', class: 'gv-month', 'aria-label': 'Pick a month', 'aria-haspopup': 'menu', onclick: openMenu },
                  h('span', { style: gt(13, 600, INK) }, monthYear(x.period, true)), G.icon('keyboard_arrow_down_rounded', 18, INK2))),
              h('div', { style: { height: '8px' } }),
              historyCard(x),
            ]);
        }
        var el = scaffold({
          key: key, title: person.name, body: body, bodyClass: p ? null : 'gv-centre',
          onBack: function () { nav.close(); },
          footer: !p || !p.canGive || p.sentAt != null ? null : G.button({ label: 'Give ' + first + ' feedback', onPressed: give }),
        });
        if (menu && p) {
          el.appendChild(h('div', { class: 'gv-menu-layer', key: 'menu', onclick: closeMenu },
            h('div', { class: 'gv-menu', role: 'menu', style: { left: menu.left + 'px', top: menu.top + 'px', width: menu.width + 'px' } },
              p.history.map(function (item, i) {
                return h('button', { type: 'button', role: 'menuitem', class: i === Math.max(0, Math.min(month, p.history.length - 1)) ? 'is-on' : null, style: gt(13, 400, INK),
                  onclick: function (e) { e.stopPropagation(); month = i; closeMenu(); } }, monthYear(item.period, true));
              }))));
        }
        return el;
      },
    };
  }
  G.screen('give/person', hosted(profile));

  // ---- the form: stars and a comment for each question ---------------------------

  var WORDS = ['Needs work', 'Fair', 'Good', 'Very good', 'Excellent'];

  /** A text box that grows with what is in it, from [min] lines to [max] (a TextField's minLines/maxLines). */
  function area(o) {
    return h('div', { class: 'gv-area ' + o.class, key: o.key },
      h('div', { class: 'gv-area-mirror', 'aria-hidden': 'true' }, o.value + '​'),
      h('textarea', { value: o.value, maxlength: 1500, placeholder: o.hint || null, 'aria-label': o.label || null, rows: o.min,
        oninput: function () { this.previousSibling.textContent = this.value + '​'; o.onInput(this.value); } }));
  }

  function form(nav, params) {
    var me = viewer();
    var group = groupOf(params.group) || 'team', self = group === 'self';
    var subject = self && !str(params.userId)
      ? { userId: '', name: me.name, initials: me.initials, photoUrl: me.photoUrl, role: null }
      : growPerson(params);
    var page = map(params.page) ? givePage(params.page) : null, error = null, answers = {}, sending = false;
    var key = 'gv-form-' + (++seq);

    function load() {
      return G.api.get(pagePath(subject.userId ? subject.userId : 'me', group)).then(function (j) { page = givePage(j); nav.render(); },
        function (e) { error = e || true; nav.render(); });
    }
    function answer(id) { return answers[id] || (answers[id] = { score: 0, comment: '', said: null, changes: null }); }
    function took(a, r) { if (!r) return; a.comment = String(r.text || ''); a.said = r.said == null ? null : String(r.said); a.changes = Array.isArray(r.changes) ? r.changes : []; nav.render(); }

    function speak(q) {
      var p = page, a = answer(q.id);
      nav.open('speak', { question: q.text, anonymous: !p.named, seconds: p.voiceSeconds }, { dialog: true }).then(function (r) { took(a, r); });
    }
    /** Edit Suwi's version on the check screen, as it was left. */
    function edit(q) {
      var p = page, a = answer(q.id);
      nav.open('speak', {
        question: q.text, anonymous: !p.named, seconds: p.voiceSeconds, said: a.said != null ? a.said : a.comment,
        initial: { text: a.comment, changes: a.changes || [], refined: true }, startEditing: true,
      }, { dialog: true }).then(function (r) { took(a, r); });
    }
    function send() {
      var p = page;
      if (sending) return;
      sending = true;
      nav.render();
      var body = {
        group: p.group,
        answers: p.questions.map(function (q) {
          var a = answer(q.id), one = { questionId: q.id, score: a.score }, comment = a.comment.trim();
          if (comment) one.comment = comment;
          return one;
        }),
      };
      G.api.post('/give/' + encodeURIComponent(p.subject.userId), body).then(function (r) {
        var closesOn = str(r && r.closesOn) || '';
        return G.api.get('/give').then(giveView, function () { return null; }).then(function (after) {
          sending = false;
          nav.sent();
          nav.replace(sent, { page: p, closesOn: closesOn, after: after });
        });
      }, function (e) {
        G.toast(e);
        sending = false;
        nav.render();
      });
    }

    function questionCard(n, q) {
      var a = answer(q.id), refined = a.changes != null && a.comment.length > 0;
      var stars = [];
      for (var i = 1; i <= 5; i++) {
        (function (i) {
          stars.push(h('button', { type: 'button', class: 'gv-star', 'aria-label': i + ' of 5, ' + WORDS[i - 1], 'aria-pressed': a.score === i ? 'true' : 'false',
            onclick: function () { G.haptic('selection'); a.score = i; nav.render(); } },
            G.icon(i <= a.score ? 'star_rounded' : 'star_outline_rounded', 32, i <= a.score ? BRAND : 'var(--line-strong)')));
        })(i);
      }
      return G.card({ key: 'q-' + q.id, class: 'gv-q' },
        h('div', { class: 'gv-row', style: { alignItems: 'flex-start' } },
          h('span', { class: 'gv-num', style: gt(11, 600, BRAND) }, String(n)),
          h('div', { class: 'gv-col', style: gt(15, 600, INK, 21) }, q.text)),
        h('div', { class: 'gv-row gv-stars' }, stars,
          h('div', { class: 'gv-col', style: gt(13, 600, a.score === 0 ? INK3 : BRAND) }, a.score === 0 ? 'Tap to rate' : WORDS[a.score - 1])),
        refined
          ? h('div', { class: 'gv-refined', key: 'refined' },
            h('div', { class: 'gv-row' }, img(ICON.suwi, 16), h('div', { style: gt(12, 600, BRAND) }, 'Refined by Suwi')),
            text(a.comment, 14, 400, INK, 20, { marginTop: '6px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' }),
            h('div', { class: 'gv-links' },
              textButton('Record again', function () { speak(q); }),
              textButton('Edit', function () { edit(q); }),
              textButton('Remove', function () { a.comment = ''; a.said = null; a.changes = null; nav.render(); }, { color: 'var(--red)' })))
          : h('div', { class: 'gv-field', key: 'field' },
            area({ class: 'gv-comment', value: a.comment, min: 2, hint: 'Speak or type an example. Optional.', onInput: function (v) { a.comment = v; } }),
            h('button', { type: 'button', class: 'gv-mic', 'aria-label': 'Speak an example for ' + q.text, onclick: function () { speak(q); } },
              G.icon('mic_none_rounded', 24, BRAND))));
    }

    if (!page) load();
    return {
      view: function () {
        var p = page;
        if (!p) {
          return scaffold({ key: key, title: self ? 'About you' : G.firstName(subject.name), bodyClass: 'gv-centre', onBack: function () { nav.close(); },
            body: error ? G.message({ title: 'Couldn’t load', body: loadError(error), onRetry: load }) : busy() });
        }
        var first = G.firstName(p.subject.name);
        var manager = (p.managerName || 'Your manager').split(' ')[0];
        var left = p.questions.filter(function (q) { return answer(q.id).score === 0; }).length;
        var lock = self
          ? iconNote(ICON.manager, manager + ' will see this', 'They see it next to what others said. It doesn’t change your score.')
          : p.named
            ? iconNote(groupIcon(p.group), first + ' sees your name', 'Your name shows with what you write.')
            : iconNote(ICON.lock, 'Your name stays hidden', first + ' sees an average once ' + p.minReplies + ' people have responded.');
        return scaffold({
          key: key,
          title: self ? 'About you' : first,
          subtitle: self ? ['Self-review'].concat(p.window ? [monthYear(p.window.period)] : []).join(' · ') : relation(p.relation),
          onBack: function () { nav.close(); },
          bodyClass: p.canGive ? null : 'gv-centre',
          body: !p.canGive
            ? G.message({ title: p.sentAt != null ? 'Already sent' : 'Not open right now',
              body: p.sentAt != null ? 'You sent this on ' + G.day(p.sentAt) + '.' : 'You can give feedback once the window opens.' })
            : h('div', { class: 'gv-pad' },
              lock,
              h('div', { style: { height: '16px' } }),
              p.questions.map(function (q, i) { return questionCard(i + 1, q); }),
              text(self || p.named
                ? 'Tap the mic on any question and just talk. Suwi tidies it up for you. Your recording isn’t stored.'
                : 'Tap the mic on any question and just talk. Suwi tidies it up and takes out anything that could identify you. Your recording isn’t stored.',
              12, 400, INK3, 17)),
          footer: !p.canGive ? null : G.button({
            label: left > 0 ? 'Rate ' + left + ' more to send' : self ? 'Send self-review' : 'Send feedback',
            busy: sending, onPressed: left === 0 ? send : null,
          }),
        });
      },
    };
  }
  G.screen('give/form', hosted(form));

  // ---- "Feedback sent": who sees it and when, the count, and who's next ------------

  function sent(nav, o) {
    var me = viewer(), page = o.page, after = o.after;
    var self = page.group === 'self';
    var first = G.firstName(page.subject.name);
    var manager = (page.managerName || 'Your manager').split(' ')[0];
    var when = G.day(o.closesOn, { year: true });
    var line = self
      ? 'Thanks, ' + me.first + '. ' + manager + ' will see it with the rest of your feedback after ' + when + '.'
      : page.named
        ? 'Thanks, ' + me.first + '. ' + first + ' will see it after the window closes on ' + when + '.'
        : page.relation === 'manager'
          ? 'Thanks, ' + me.first + '. ' + first + ' will see it in the team’s average after the window closes on ' + when + '.'
          : 'Thanks, ' + me.first + '. ' + first + ' will see it in an average after the window closes on ' + when + '.';
    // Who's next, in the list's order: the self-review, the manager, the team
    // (a manager's monthly reviews too), stakeholders, collaborators.
    var nextLabel = null, openNext = null;
    if (after) {
      if (after.self && !after.self.given && !self) {
        nextLabel = 'Next: Your self-review';
        openNext = function () { nav.replace(form, { userId: '', group: 'self' }); };
      } else {
        var next = (after.manager ? [after.manager] : []).concat(after.team, after.stakeholders, after.collaborators).filter(function (p) { return !p.given; })[0];
        if (next && next.group === 'review') {
          nextLabel = 'Next: ' + next.name + '’s monthly review';
          openNext = function () { nav.close(); G.openNative('review', { userId: next.userId }); };
        } else if (next) {
          nextLabel = 'Next: ' + next.name;
          openNext = function () { nav.replace(profile, personParams(next)); };
        }
      }
    }
    var key = 'gv-sent-' + (++seq);
    return {
      view: function () {
        return h('div', { class: 'gv-sent', key: key },
          h('div', { class: 'gv-space' }),
          img(ICON.star, 64),
          h('div', { role: 'heading', style: gt(22, 600, INK), class: 'gv-sent-title' }, self ? 'Self-review sent' : 'Feedback sent'),
          text(line, 14, 400, INK2, 20, { marginTop: '8px' }),
          after && after.total > 0 ? text(after.given + ' of ' + after.total + ' given', 13, 600, INK3, null, { marginTop: '16px' }) : null,
          h('div', { class: 'gv-space' }),
          nextLabel ? [G.button({ label: nextLabel, onPressed: openNext }), h('div', { style: { height: '8px', flex: 'none' } })] : null,
          textButton('Back to Grow', function () { nav.close(); }, { size: 14 }));
      },
    };
  }

  // ---- talk instead of typing (grow_voice.dart) ------------------------------------
  // The recorder ("0:14 of 2:00", the live words, Cancel / Done), then the check step
  // where Suwi's tidied version and what was said sit side by side. The recording is
  // never stored: the phone turns speech into words and only the words go to Suwi.

  function clock(s) { return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }

  G.screen('speak', function (ctx) {
    var P = ctx.params || {};
    var question = String(P.question == null ? '' : P.question), anonymous = P.anonymous === true;
    var seconds = typeof P.seconds === 'number' ? int(P.seconds) : null;
    var initial = map(P.initial);
    // The check step.
    var said = String(P.said == null ? '' : P.said).trim(), refined = null, loading = true, showSaid = false, editing = P.startEditing === true, edit = '';
    var phase = 'check', rec = null, focusEdit = false;

    // The recorder.
    function record(again) {
      var mine = rec = { words: '', elapsed: 0, level: 0, failed: false, timer: null, again: again, over: false };
      phase = 'record';
      if (again) G.guardBack(true);
      G.listen(seconds, function (e) {
        if (mine.over || rec !== mine || !e) return;
        var words = String(e.words == null ? '' : e.words), changed = words !== mine.words;
        mine.words = words;
        // A level comes with the sound, not with the words (those events carry none).
        if (e.status !== 'done' && !(changed && !e.level)) mine.level = Math.max(0, Math.min(1, Number(e.level) || 0));
        ctx.render();
      }).then(function () {
        if (mine.over || rec !== mine) { if (!rec || rec === mine || rec.over) G.listenCancel(); return; }
        mine.timer = setInterval(function () {
          mine.elapsed++;
          ctx.render();
          if (seconds != null && mine.elapsed >= seconds) done();
        }, 1000);
      }, function () {
        if (rec === mine && !mine.over) { mine.failed = true; ctx.render(); }
      });
      ctx.render();
    }
    function leave(mine) {
      mine.over = true;
      clearInterval(mine.timer);
      if (mine.again) G.guardBack(false);
    }
    function done() {
      var mine = rec;
      if (!mine || mine.over || mine.failed) return;
      leave(mine);
      G.listenStop().then(function (w) { return w; }, function () { return ''; }).then(function (w) {
        var words = String(w || mine.words || '').trim();
        if (!mine.again) {
          if (!words) { ctx.close(null); return; }
          said = words;
          phase = 'check';
          refine(said);
          return;
        }
        phase = 'check';
        if (!words) { ctx.render(); return; }
        said = words;
        editing = false;
        refine(said);
      });
    }
    function cancel() {
      var mine = rec;
      if (!mine || mine.over) return;
      leave(mine);
      G.listenCancel();
      if (!mine.again) { ctx.close(null); return; }
      phase = 'check';
      ctx.render();
    }

    function recorder() {
      var r = rec, bars = [];
      for (var i = 0; i < 36; i++) {
        var height = r.failed ? 6 : 6 + 52 * r.level * (1 - Math.abs(i - 17.5) / 17.5 * .7) * (.35 + .65 * (Math.sin(i * 1.7) + 1) / 2);
        bars.push(h('i', { style: { height: height.toFixed(2) + 'px', background: i >= 18 ? 'var(--brand)' : '#B9D6E8' } }));
      }
      function round(icon, label, semantics, onTap) {
        return h('button', { type: 'button', class: 'gv-round', 'aria-label': semantics, disabled: !onTap, onclick: onTap },
          h('span', { class: 'gv-round-c' }, G.icon(icon, 24, onTap ? INK : 'var(--line-strong)')),
          h('span', { style: gt(12, 600, INK2) }, label));
      }
      return h('div', { class: 'g-screen gv-rec', key: 'gv-rec' },
        h('div', { class: 'g-bar' }, h('div', { class: 'g-bar-row' },
          h('button', { type: 'button', class: 'g-bar-back', 'aria-label': 'Back', onclick: cancel }, G.icon('arrow_back_rounded', 24, INK)),
          h('div', { class: 'g-bar-titles' },
            h('div', { class: 'g-bar-title' }, question),
            h('div', { 'aria-live': 'polite', style: gt(12, 600, 'var(--red)', 16) }, seconds == null ? clock(r.elapsed) : clock(r.elapsed) + ' of ' + clock(seconds))))),
        h('div', { class: 'gv-rec-body' },
          h('div', { class: 'gv-rec-words' }, h('div', { class: 'gv-rec-scroll' },
            h('div', { 'aria-live': 'polite', style: gt(20, 500, r.words ? INK : INK3, 30) },
              r.failed ? 'Voice typing isn’t available on this phone, or the microphone is off for Sowaka. You can still type your comment.'
                : r.words ? r.words : 'Listening…'))),
          h('div', { class: 'gv-wave', 'aria-hidden': 'true' }, bars),
          text(anonymous ? 'Just talk. Suwi tidies it up and removes anything that could identify you.' : 'Just talk. Suwi tidies it up for you.',
            12, 400, INK3, 17, { marginTop: '16px', textAlign: 'center' }),
          h('div', { class: 'gv-rec-actions' },
            round('close_rounded', 'Cancel', 'Cancel recording', cancel),
            h('span', { class: 'gv-rec-mic', role: 'img', 'aria-label': r.failed ? 'Not listening' : 'Listening',
              style: r.failed ? { background: 'var(--subtle)' } : { background: 'var(--brand)', boxShadow: '0 0 16px ' + (4 + 8 * r.level).toFixed(2) + 'px rgba(5, 113, 166, .25)' } },
              G.icon('mic_rounded', 32, r.failed ? INK3 : '#fff')),
            round('check_rounded', 'Done', 'Done speaking', r.failed ? null : done))));
    }

    // The check: Suwi's version and what was said, then Edit, Say it again or Use this comment.
    function refine(words) {
      loading = true;
      ctx.render();
      return G.api.post('/refine', { text: words, question: question, anonymous: anonymous }).then(function (r) {
        r = r || {};
        refined = { text: str(r.text) || words, changes: (Array.isArray(r.changes) ? r.changes : []).filter(function (c) { return typeof c === 'string'; }), refined: r.refined === true };
        edit = refined.text;
      }, function () {
        refined = { text: words, changes: [], refined: false };
        edit = words;
      }).then(function () { loading = false; ctx.render(); });
    }
    /** Done editing: for a hidden group, Suwi checks the edited words again so nothing added points back to the giver. */
    function doneEditing() {
      var edited = edit.trim();
      editing = false;
      if (anonymous && edited && edited !== (refined ? refined.text : null)) refine(edited);
      else {
        if (refined) refined = { text: edited, changes: refined.changes, refined: refined.refined };
        ctx.render();
      }
    }
    function startEditing() { editing = true; showSaid = false; focusEdit = true; ctx.render(); focusSoon(); }
    function focusSoon() {
      Promise.resolve().then(function () {
        if (!focusEdit) return;
        var box = document.querySelector('.gv-edit textarea');
        if (!box) return;
        focusEdit = false;
        box.focus();
        try { box.setSelectionRange(box.value.length, box.value.length); } catch (e) {}
      });
    }
    function tab(label, on, onTap, lead) {
      return h('button', { type: 'button', class: on ? 'is-on' : null, 'aria-pressed': on ? 'true' : 'false', onclick: onTap, style: gt(13, 600, on ? BRAND : INK2) }, lead || null, h('span', null, label));
    }
    function check() {
      var r = refined, body;
      if (loading || !r) body = busy();
      else {
        var content;
        if (showSaid) content = text('“' + said + '”', 16, 400, INK2, 24, { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
        else if (editing) {
          content = [
            G.card({ padding: 12, key: 'edit' }, area({ class: 'gv-edit', value: edit, min: 4, onInput: function (v) { edit = v; ctx.render(); } })),
            text(anonymous ? 'Editing Suwi’s version. Suwi checks again that nothing points to you.' : 'Editing Suwi’s version.', 12, 400, INK3, null, { marginTop: '8px' }),
          ];
        } else content = text(edit, 16, 600, INK, 24, { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
        body = h('div', { class: 'gv-pad' },
          h('div', { class: 'gv-seg' },
            tab('Suwi’s version', !showSaid, function () { showSaid = false; ctx.render(); }, img(ICON.suwi, 16)),
            tab('What you said', showSaid, function () { showSaid = true; editing = false; ctx.render(); })),
          h('div', { style: { height: '16px' } }),
          content,
          !showSaid && !editing && r.changes.length ? h('div', { class: 'gv-changed' },
            h('div', { class: 'gv-row' }, G.icon('auto_awesome_rounded', 14, BRAND), h('div', { style: gt(12, 600, BRAND, null), class: 'gv-changed-title' }, 'What Suwi changed')),
            text(r.changes.join(' · '), 12, 400, INK2, 17, { marginTop: '4px' })) : null);
      }
      return scaffold({
        key: 'gv-check', title: question, subtitle: 'Check it before it goes', body: body, bodyClass: loading || !r ? 'gv-centre' : null,
        onBack: function () { ctx.close(null); },
        footer: [
          h('div', { class: 'gv-foot-row' },
            textButton(editing ? 'Done editing' : 'Edit', editing ? doneEditing : startEditing, { size: 14, icon: editing ? 'check_rounded' : 'edit_outlined', disabled: loading, key: 'edit' }),
            textButton('Say it again', function () { record(true); }, { size: 14, icon: 'mic_none_rounded', disabled: loading, key: 'again' })),
          h('div', { style: { height: '8px' } }),
          G.button({ label: 'Use this comment', onPressed: loading || editing || !edit.trim() ? null : function () {
            ctx.close({ text: edit.trim(), said: said, changes: r ? r.changes : [] });
          } }),
        ],
      });
    }

    if (initial) {
      // A version already checked (the form's Edit): opened as it was left, without asking Suwi again.
      refined = { text: String(initial.text == null ? '' : initial.text), changes: (Array.isArray(initial.changes) ? initial.changes : []).filter(function (c) { return typeof c === 'string'; }), refined: initial.refined === true };
      edit = refined.text;
      loading = false;
      if (editing) { focusEdit = true; requestAnimationFrame(focusSoon); }
    } else if (said) {
      editing = false;
      refine(said);
    } else {
      editing = false;
      record(false);
    }
    return {
      view: function () { return phase === 'record' ? recorder() : check(); },
      back: function () { if (phase === 'record') cancel(); else ctx.close(null); },
    };
  });

  // ---- plain dictation into a text box (GrowDictation) -------------------------------
  // The words go in as they are, with no Suwi step. Nothing in Give uses it; it is
  // the rest of grow_voice.dart, kept with the recorder it belongs to.
  //   var voice = G.give.dictation(ctx.render);  voice.toggle({ get: () => text, set: (t) => { text = t; } });  voice.listening

  function dictation(onChange) {
    var d = {
      listening: false,
      toggle: function (field) {
        if (d.listening) {
          d.listening = false;
          onChange();
          return G.listenStop();
        }
        var before = null;
        return G.listen(null, function (e) {
          if (!e) return;
          if (e.status === 'done') { if (d.listening) { d.listening = false; onChange(); } return; }
          if (before == null) return;
          var words = String(e.words == null ? '' : e.words).trim();
          if (words) { field.set(before ? before + ' ' + words : words); onChange(); }
        }).then(function () {
          before = String(field.get() || '').trim();
          d.listening = true;
          onChange();
        }, function () {
          G.toast('Voice typing isn’t available, or the microphone is off for Sowaka.');
        });
      },
      dispose: function () { d.listening = false; G.listenCancel(); },
    };
    return d;
  }
  G.give = { dictation: dictation };
})();
