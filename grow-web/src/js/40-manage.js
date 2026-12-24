/* Grow › Manage: a manager's team (the app's manage/team_screen.dart) and the reviewer
 * picker with its pick sheet (manage/pick_reviewers_screen.dart).
 *
 *   team                   {people?, period?, named?, minReplies?}   → null
 *   reviewers              {userId, name?}                           → {saved: true} | null
 *   sheet reviewers/pick   {group, subject, picked}                  → the people picked | null
 */
(function () {
  'use strict';
  var h = G.h, gt = G.gt;

  // ---- what the server sent, read as grow_api.dart reads it ---------------------

  function str(v) { return typeof v === 'string' && v.length ? v : null; }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function int(v) { var n = num(v); return n == null ? 0 : (n < 0 ? Math.ceil(n) : Math.floor(n)); }
  function map(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function maps(v) { return Array.isArray(v) ? v.filter(map) : []; }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  /** Dart's round(): a half goes away from zero. */
  function round(n) { return n < 0 ? -Math.round(-n) : Math.round(n); }

  var GROUPS = ['self', 'team', 'stakeholders', 'collaborators', 'review'];
  var GROUP_TITLE = { self: 'Yourself', team: 'Your team', stakeholders: 'Stakeholders', collaborators: 'Collaborators', review: 'Monthly review' };
  var GROUP_ICON = { stakeholders: 'received_stakeholders', collaborators: 'received_collaborators', self: 'received_manager', review: 'received_manager', team: 'received_team' };
  function groupIcon(group) { return G.asset('icons/' + GROUP_ICON[group] + '.png'); }
  /** What a group is called in the picker. */
  function pickGroupName(group) { return group === 'team' ? 'Team members' : GROUP_TITLE[group]; }

  function person(j) {
    j = map(j) || {};
    return { userId: str(j.userId) || '', name: str(j.name) || 'A colleague', initials: str(j.initials) || '?', photoUrl: str(j.photoUrl), role: str(j.role) };
  }
  function firstName(name) { return String(name).trim().split(/\s+/)[0]; }
  function givePerson(j) {
    var p = person(j);
    p.group = GROUPS.indexOf(j.group) >= 0 ? j.group : 'team';
    p.given = j.given === true;
    p.last = str(j.last);
    p.todo = (Array.isArray(j.todo) ? j.todo : []).filter(function (t) { return typeof t === 'string'; });
    return p;
  }
  function growWindow(raw) {
    var j = map(raw);
    return j ? { period: str(j.period) || '', opensOn: str(j.opensOn) || '', closesOn: str(j.closesOn) || '', pickBy: str(j.pickBy) } : null;
  }
  /** GET /grow/team */
  function teamView(j) {
    j = map(j) || {};
    return {
      window: growWindow(j.window),
      people: maps(j.people).map(function (m) {
        var p = givePerson(m);
        p.group = 'review'; p.member = true; p.score = num(m.score); p.self = num(m.self);
        return p;
      }),
      months: maps(j.months).filter(function (m) { return num(m.score) != null; }).map(function (m) { return { period: str(m.period) || '', score: m.score }; }),
    };
  }
  /** GET /grow/give: the part of it a manager's team needs. */
  function giveView(j) {
    j = map(j) || {};
    if (j.enabled !== true || j.setUp !== true) return { period: null, named: true, minReplies: 3, team: [] };
    var team = map(j.team) || {}, win = growWindow(j.window);
    return { period: win ? win.period : null, named: team.named !== false, minReplies: num(j.minReplies) != null ? int(j.minReplies) : 3, team: maps(team.people).map(givePerson) };
  }
  /** GET, PUT /grow/people/:id/reviewers */
  function reviewerPicker(j) {
    j = map(j) || {};
    return {
      subject: person(j.subject),
      window: growWindow(j.window),
      groups: maps(j.groups).filter(function (g) { return GROUPS.indexOf(g.key) >= 0; }).map(function (g) {
        return {
          key: g.key, named: g.named !== false, needed: clamp(int(g.needed), 1, 99), picked: maps(g.picked).map(person), auto: g.auto === true,
          suggested: maps(g.suggested).map(function (s) { return { person: person(s), reason: str(s.reason) || '' }; }),
        };
      }),
    };
  }

  /** Dart's Uri.encodeComponent. */
  function id(value) { return encodeURIComponent(value); }
  /** Dart's Uri.encodeQueryComponent: a space is a plus, and only letters, digits and -._~ stand as they are. */
  function query(value) {
    return encodeURIComponent(value).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }).replace(/%20/g, '+');
  }

  // ---- small pieces ---------------------------------------------------------------

  var SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var el = document.createElementNS(SVG, tag);
    if (attrs) for (var name in attrs) if (attrs[name] != null) el.setAttribute(name, String(attrs[name]));
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (Array.isArray(child)) child.forEach(function (c) { if (c) el.appendChild(c); });
      else if (child) el.appendChild(child);
    }
    return el;
  }

  /** '2026-12' → 'Dec 2026' */
  function giveMonthYear(period) { return G.month(period, true) + ' ' + String(period).split('-')[0]; }
  function givePeople(n) { return n + ' ' + (n === 1 ? 'person' : 'people'); }
  function fixed1(n) { return Number(n).toFixed(1); }

  /** GiveDotPill: amber while something is missing, green when done. */
  function dotPill(text, tone) {
    return h('span', { class: 'mg-dotpill is-' + tone }, h('span', { class: 'mg-dotpill-dot' }), text);
  }
  /** GiveIconNote: a tinted line with a 3D icon. */
  function iconNote(icon, title, body) {
    return h('div', { class: 'mg-iconnote' }, h('img', { src: icon, alt: '', width: 32, height: 32 }),
      h('div', { class: 'mg-iconnote-text' }, h('div', { class: 'mg-iconnote-title' }, title), body ? h('div', { class: 'mg-iconnote-body' }, body) : null));
  }
  /** Who sees the giver's name in a group, as the list's top note (give_screens.dart's giveGroupNote). */
  function giveGroupNote(group, named, minReplies) {
    if (named) return iconNote(groupIcon(group), 'They’ll see your name', 'Your name shows with what you write.');
    if (group === 'team') return G.note({ icon: 'lock_outline_rounded', title: 'Your name stays hidden. Each person sees only an average, once ' + minReplies + ' people reply.' });
    return iconNote(groupIcon(group), 'Your name stays hidden', 'Each person sees an average once ' + minReplies + ' people reply.');
  }
  /** CircularProgressIndicator in the middle of the body. */
  function waiting() { return h('div', { class: 'mg-waiting', key: 'waiting' }, G.spinner(36, 'var(--brand)')); }

  /**
   * The app's scaffold keeps its body (and its footer) clear of the home indicator, with the screen's
   * ground showing under them: the kit's fills to the edge, so the classes that hold both back are set here.
   */
  function scaffold(o) {
    o.bodyClass = 'mg-body' + (o.footer ? ' has-foot' : '') + (o.fill ? ' mg-fill' : '');
    var el = G.scaffold(o);
    var foot = el.querySelector('.g-footer');
    if (foot) foot.className = 'g-footer mg-foot';
    return el;
  }

  // ---- Give › Your team, for a manager (team_screen.dart) --------------------------

  function todoWord(t) { return t === 'goal' ? 'Review goal' : t === 'feedback' ? 'Give feedback' : t === 'reviewers' ? 'Pick reviewers' : t; }

  /** The team's overall: the newest month's score, up or down since the first month shown, and the line month by month. */
  function teamOverall(months) {
    var last = months[months.length - 1], first = months[0];
    var diff = round((last.score - first.score) * 10) / 10;
    var label = months.length < 2 || diff === 0
      ? 'Team overall ' + fixed1(last.score) + ' out of 5'
      : 'Team overall ' + fixed1(last.score) + ' out of 5, ' + (diff > 0 ? 'up' : 'down') + ' from ' + fixed1(first.score) + ' in ' + G.month(first.period);
    // The app's gradient runs corner to corner, whatever the card's shape: the angle of its diagonal.
    var ts = (G.S && G.S.textScale) || 1;
    var width = Math.max(1, window.innerWidth - 32);
    var height = 34 + Math.max(40, 36 * ts) + (months.length > 1 ? 64 + 16 * ts : 0);
    var angle = 180 - Math.atan(width / height) * 180 / Math.PI;
    return h('div', { class: 'mg-overall', role: 'group', 'aria-label': label, style: { background: 'linear-gradient(' + angle.toFixed(2) + 'deg, #fff, #EEF6FB)' } },
      h('div', { class: 'mg-overall-row', 'aria-hidden': 'true' },
        h('img', { src: groupIcon('team'), alt: '', width: 40, height: 40 }),
        h('div', { class: 'mg-overall-title' }, 'Team overall'),
        h('div', { class: 'mg-overall-score' }, fixed1(last.score)),
        h('div', { class: 'mg-overall-of' }, '/5'),
        months.length > 1 && diff !== 0
          ? h('div', { class: 'mg-overall-arrow', style: { background: diff > 0 ? 'var(--green-tint)' : 'var(--amber-tint)' } },
            G.icon(diff > 0 ? 'arrow_upward_rounded' : 'arrow_downward_rounded', 14, diff > 0 ? 'var(--green)' : 'var(--amber)'))
          : null),
      months.length > 1 ? [
        teamLine(months.map(function (m) { return m.score; })),
        h('div', { class: 'mg-overall-months', 'aria-hidden': 'true' }, months.map(function (m, i) {
          return h('span', { class: i === months.length - 1 ? 'is-last' : null }, G.month(m.period, true));
        })),
      ] : null);
  }

  /** _LinePainter: the scores as one line across the card, a dot on the newest. Across is in hundredths of the width, down in points. */
  function teamLine(values) {
    var lo = Math.min.apply(null, values) - .25, hi = Math.max.apply(null, values) + .1, n = values.length, tall = 48;
    function x(i) { return (100 * i / (n - 1)) + '%'; }
    function y(i) { return tall - 6 - (tall - 12) * (values[i] - lo) / (hi - lo); }
    var parts = [];
    for (var i = 1; i < n; i++) parts.push(svg('line', { x1: x(i - 1), y1: y(i - 1), x2: x(i), y2: y(i) }));
    parts.push(svg('circle', { cx: x(n - 1), cy: y(n - 1), r: 4 }));
    return h('div', { class: 'mg-line', 'aria-hidden': 'true' }, svg('svg', { width: '100%', height: tall, 'aria-hidden': 'true' }, parts));
  }

  function legend() {
    return h('div', { class: 'mg-legend', 'aria-hidden': 'true' },
      h('span', { class: 'mg-legend-others' }), h('span', { class: 'mg-legend-word' }, 'Others'),
      h('span', { class: 'mg-legend-self' }), h('span', { class: 'mg-legend-word' }, 'Self'));
  }

  function scoreBar(score, self) {
    return h('div', { class: 'mg-bar' },
      h('span', { class: 'mg-bar-track' }),
      score != null ? h('span', { class: 'mg-bar-fill', style: { width: (clamp(score / 5, 0, 1) * 100) + '%' } }) : null,
      self != null ? h('span', { class: 'mg-bar-self', style: { left: 'calc(' + (clamp(self / 5, 0, 1) * 100) + '% - 1.5px)' } }) : null);
  }

  /** One report: a to-do badge on their face, their overall with a bar and a mark for their self-review, then what's next for them. */
  function reportRow(p, seed, scored, onTap) {
    var score = p.member ? p.score : null, self = p.member ? p.self : null, n = p.todo.length;
    var selfLine = !scored ? null
      : score == null ? (self != null ? 'Not enough replies yet · Self ' + fixed1(self) : 'Not enough replies yet')
        : (self != null ? 'Self ' + fixed1(self) : 'No self-review yet');
    var next = n === 0 ? 'All done for now' : 'Next: ' + todoWord(p.todo[0]);
    var more = n > 1 ? ' · +' + (n - 1) + ' more' : '';
    var label = [p.name]
      .concat(scored ? [score == null ? 'Not enough replies yet' : 'Score ' + fixed1(score) + ' out of 5'] : [])
      .concat(self != null ? ['Self-review ' + fixed1(self)] : [])
      .concat([n === 0 ? 'All done for now' : p.todo.map(todoWord).join(', ') + ' to do', 'Open profile']).join('. ');
    return h('div', { class: 'mg-row', key: 'report-' + p.userId },
      G.card({ onTap: onTap, padding: 14, label: label },
        h('div', { class: 'mg-report' },
          h('div', { class: 'mg-report-face' },
            G.avatar({ initials: p.initials, photoUrl: p.photoUrl, size: 40, seed: seed }),
            h('span', { class: 'mg-report-badge' + (n === 0 ? ' is-done' : '') }, n === 0 ? G.icon('check_rounded', 11, '#fff') : String(n))),
          h('div', { class: 'mg-report-main' },
            h('div', { class: 'mg-report-top' },
              h('div', { class: 'mg-report-name' }, p.name),
              scored ? h('div', { class: 'mg-report-score' }, score == null ? '–' : fixed1(score)) : null),
            scored ? [scoreBar(score, self), h('div', { class: 'mg-report-self' }, selfLine)]
              : p.role != null ? h('div', { class: 'mg-report-role' }, p.role) : null),
          G.icon('chevron_right_rounded', 18, 'var(--ink3)')),
        h('div', { class: 'mg-divider' }),
        h('div', { class: 'mg-report-next' },
          h('span', { class: n === 0 ? 'is-done' : 'is-todo' }, next), more ? h('span', { class: 'mg-report-more' }, more) : null)));
  }

  /** One person you give feedback to (give_screens.dart's GivePersonRow): their face, name and role, then given or pending. */
  function peerRow(p, seed, onTap) {
    return h('div', { class: 'mg-row', key: 'peer-' + p.group + '-' + p.userId },
      G.card({ onTap: onTap, padding: '12px 14px', label: [p.name].concat(p.role != null ? [p.role] : []).join(', ') + '. Your feedback ' + (p.given ? 'given' : 'pending') + '. Open profile' },
        h('div', { class: 'mg-peer' },
          G.avatar({ initials: p.initials, photoUrl: p.photoUrl, size: 40, seed: seed }),
          h('div', { class: 'mg-peer-main' },
            h('div', { class: 'mg-peer-name' }, p.name),
            p.role != null ? h('div', { class: 'mg-peer-role' }, p.role) : null),
          G.icon('chevron_right_rounded', 18, 'var(--ink3)')),
        h('div', { class: 'mg-divider is-peer' }),
        h('div', { class: 'mg-peer-state' },
          h('span', { class: 'mg-peer-mark', style: { background: p.given ? 'var(--green-tint)' : 'var(--amber-tint)' } },
            G.icon(p.given ? 'check_rounded' : 'schedule_rounded', 11, p.given ? 'var(--green)' : 'var(--amber)')),
          h('span', { class: 'mg-peer-word' }, p.given ? 'Your feedback given' : 'Your feedback pending'))));
  }

  G.screen('team', function (ctx) {
    var P = ctx.params || {};
    // Give's own team list, when it was handed over: the manager's reports ('review') and any peers ('team').
    var handed = Array.isArray(P.people);
    var list = handed ? maps(P.people).map(givePerson) : null;
    var period = handed ? str(P.period) : null;
    var named = handed ? P.named !== false : true;
    var minReplies = handed && num(P.minReplies) != null ? int(P.minReplies) : 3;
    var peers = list ? list.filter(function (p) { return p.group !== 'review'; }) : [];
    var team = null, failed = null, opening = false;

    function loadTeam() {
      return G.api.get('/team').then(function (j) { team = teamView(j); ctx.render(); return null; }, function (e) { return e; });
    }
    /** Opened with nothing: the page asks for Give's list itself. */
    function loadGive() {
      return G.api.get('/give').then(function (j) {
        var v = giveView(j);
        list = v.team; period = v.period; named = v.named; minReplies = v.minReplies;
        peers = list.filter(function (p) { return p.group !== 'review'; });
        ctx.render();
        return null;
      }, function (e) { return e; });
    }
    function load() {
      return Promise.all([loadTeam(), list ? null : loadGive()]).then(function (errors) {
        failed = !team && !list ? (errors[0] || errors[1]) : null;
        ctx.render();
      });
    }
    function retry() { failed = null; ctx.render(); load(); }

    function openReport(p) {
      if (opening) return;
      opening = true;
      ctx.open('person', { userId: p.userId, name: p.name, initials: p.initials, photoUrl: p.photoUrl, role: p.role }).then(function () { opening = false; return load(); });
    }
    function openPeer(p) {
      if (opening) return;
      opening = true;
      ctx.open('give/person', { userId: p.userId, group: p.group, name: p.name, initials: p.initials, photoUrl: p.photoUrl, role: p.role }).then(function () {
        opening = false;
        return G.api.get('/give');
      }).then(function (j) {
        var fresh = giveView(j).team;
        peers = peers.map(function (old) {
          for (var i = 0; i < fresh.length; i++) if (fresh[i].userId === old.userId && fresh[i].group === old.group) return fresh[i];
          return old;
        });
        ctx.render();
      }, function () {});
    }

    // RefreshIndicator: pulled down from the top, the list is read again.
    var pull = { from: null, by: 0, busy: false };
    function disc() { return document.querySelector('.mg-pull-disc'); }
    function place(by, glide) {
      var el = disc();
      if (!el) return;
      el.style.transition = glide ? 'transform .2s ease-out, opacity .2s linear' : 'none';
      el.style.transform = 'translateY(' + (by * 80) + 'px)';
      el.style.opacity = by > 0 ? '1' : '0';
      el.style.setProperty('--mg-pulled', String(Math.min(1, by)));
    }
    function pullStart(e) {
      pull.from = !pull.busy && e.touches.length === 1 && this.scrollTop <= 0 ? e.touches[0].clientY : null;
      pull.by = 0;
    }
    function pullMove(e) {
      if (pull.from == null || pull.busy) return;
      if (this.scrollTop > 0) { pull.from = null; pull.by = 0; place(0, true); return; }
      // Armed a quarter of the way down the list's own height, as the app's is.
      pull.by = clamp((e.touches[0].clientY - pull.from) / (this.clientHeight * .25), 0, 1) * 1.5;
      place(pull.by, false);
    }
    function pullEnd() {
      if (pull.from == null || pull.busy) return;
      pull.from = null;
      if (pull.by < 1) { pull.by = 0; place(0, true); return; }
      pull.busy = true;
      place(1, true);
      var el = disc();
      if (el) el.classList.add('is-turning');
      load().then(function () {
        var now = disc();
        if (now) { now.style.transition = 'transform .2s linear'; now.style.transform = 'translateY(80px) scale(0)'; }
        setTimeout(function () {
          var after = disc();
          if (after) after.classList.remove('is-turning');
          pull.busy = false; pull.by = 0;
          place(0, false);
        }, 200);
      });
    }

    function view() {
      var nothing = !team && !list;
      // Until the server answers, Give's own list stands in (without scores).
      var reports = team ? team.people : (list || []).filter(function (p) { return p.group === 'review'; });
      var month = period != null ? period : (team && team.window ? team.window.period : null);
      var body;
      if (nothing) {
        body = failed
          ? G.message({ title: 'Couldn’t load', body: failed.status ? failed.message : 'Check your connection.', onRetry: retry })
          : waiting();
      } else {
        body = [
          h('div', { class: 'mg-pull', key: 'pull', 'data-keep': '', 'aria-hidden': 'true' },
            h('div', { class: 'mg-pull-disc' }, svg('svg', { viewBox: '0 0 40 40', width: 40, height: 40 }, svg('circle', { cx: 20, cy: 20, r: 8.75, pathLength: 100 })))),
          h('div', { class: 'mg-list', key: 'list' },
            team && team.months.length ? teamOverall(team.months) : null,
            reports.length ? [
              h('div', { class: 'mg-people-head' }, h('div', { class: 'mg-people-title', role: 'heading' }, 'Your people'), legend()),
              reports.map(function (p, i) { return reportRow(p, i, !!team, function () { openReport(p); }); }),
            ] : null,
            peers.length ? [
              h('div', { class: 'mg-peers-note' }, giveGroupNote('team', named, minReplies)),
              h('div', { class: 'mg-people-head' },
                h('div', { class: 'mg-people-title', role: 'heading' }, 'People you review'),
                h('div', { class: 'mg-people-count' }, peers.filter(function (p) { return p.given; }).length + ' of ' + peers.length + ' given')),
              peers.map(function (p, i) { return peerRow(p, i + reports.length, function () { openPeer(p); }); }),
            ] : null),
        ];
      }
      var el = scaffold({
        title: 'Your team',
        subtitle: nothing ? null : [givePeople(reports.length)].concat(month != null ? [giveMonthYear(month)] : []).join(' · '),
        body: body, fill: nothing, key: 'team',
      });
      if (!nothing) {
        var scroller = el.querySelector('.g-scroll');
        scroller.ontouchstart = pullStart; scroller.ontouchmove = pullMove; scroller.ontouchend = pullEnd; scroller.ontouchcancel = pullEnd;
        scroller.__on = ['ontouchstart', 'ontouchmove', 'ontouchend', 'ontouchcancel'];
      }
      return el;
    }

    load();
    return { view: view };
  });

  // ---- pick a report's reviewers (pick_reviewers_screen.dart) -------------------------

  /** One group: how many are picked, whether names show, and whether it has enough to show. */
  function groupRow(group, picked, short, onTap) {
    var n = picked.length, name = pickGroupName(group.key);
    var vis = group.named ? 'Named' : 'Anonymous', status = short > 0 ? 'Pick ' + short + ' more' : 'Ready';
    return h('div', { class: 'mg-group', key: 'group-' + group.key },
      G.card({ onTap: onTap, padding: '12px 16px', label: name + ', ' + n + ' picked, ' + vis + '. ' + status },
        h('div', { class: 'mg-group-row' },
          h('img', { src: groupIcon(group.key), alt: '', width: 36, height: 36 }),
          h('div', { class: 'mg-group-main' },
            h('div', { class: 'mg-group-name' }, name),
            h('div', { class: 'mg-group-picked' },
              n ? G.avatarStack(picked, { size: 18, max: 4 }) : null,
              h('div', { class: 'mg-group-count' }, n + ' picked · ' + vis))),
          dotPill(status, short > 0 ? 'warning' : 'success'),
          G.icon('chevron_right_rounded', 18, 'var(--ink3)'))));
  }

  G.screen('reviewers', function (ctx) {
    var P = ctx.params || {};
    var userId = String(P.userId == null ? '' : P.userId), given = str(P.name);
    var picker = null, error = null, saving = false, editing = false;
    /** What the manager has picked, per group (starts from the saved picks). */
    var picks = {};

    function load() {
      return G.api.get('/people/' + id(userId) + '/reviewers').then(function (j) {
        picker = reviewerPicker(j);
        picks = {};
        picker.groups.forEach(function (g) { picks[g.key] = g.picked.slice(); });
        ctx.render();
      }, function (e) { error = e; ctx.render(); });
    }
    function name() { return given || picker.subject.name; }

    function edit(g) {
      if (editing) return;
      editing = true;
      // The system's back closes the sheet, not the screen under it.
      G.guardBack(true);
      ctx.sheet('reviewers/pick', { group: g, subject: { userId: userId, name: name() }, picked: (picks[g.key] || []).slice() }).then(function (result) {
        editing = false;
        G.guardBack(false);
        if (result == null) return;
        picks[g.key] = result;
        ctx.render();
      });
    }

    /** How many more a group needs before it can show. */
    function short(g) { return clamp(g.needed - (picks[g.key] || []).length, 0, 99); }

    function save() {
      if (saving) return;
      saving = true;
      ctx.render();
      // Every group goes, so a team still on its automatic picks is saved as picked.
      var groups = {};
      picker.groups.forEach(function (g) { groups[g.key] = (picks[g.key] || []).map(function (x) { return x.userId; }); });
      G.api.put('/people/' + id(userId) + '/reviewers', { groups: groups }).then(function () {
        // Said by the app, so it stays up over the screen this one closes to.
        try { G.S.toast('Picks saved'); } catch (e) {}
        ctx.close({ saved: true });
      }, function (e) { G.toast(e); }).then(function () { saving = false; ctx.render(); });
    }

    function view() {
      var p = picker, body, footer = null, fill = true;
      if (!p) {
        body = error
          ? G.message({ title: 'Couldn’t load', body: error.status ? error.message : 'Check your connection.', onRetry: load })
          : waiting();
      } else if (!p.window) {
        body = G.message({ title: 'No feedback window yet', body: 'HR sets when feedback opens. You can pick reviewers once a window is set.' });
      } else {
        var first = firstName(name());
        var left = p.groups.reduce(function (sum, g) { return sum + short(g); }, 0);
        fill = false;
        body = h('div', { class: 'mg-pick' },
          h('div', { class: 'mg-pick-who' },
            G.avatar({ initials: p.subject.initials, photoUrl: p.subject.photoUrl, size: 48 }),
            h('div', { class: 'mg-pick-who-text' },
              h('div', { class: 'mg-pick-ask', role: 'heading' }, 'Who gives feedback to ' + first + '?'),
              h('div', { class: 'mg-pick-sub' }, [p.subject.name].concat(p.subject.role != null ? [p.subject.role] : []).join(' · ')))),
          p.groups.map(function (g) { return groupRow(g, picks[g.key] || [], short(g), function () { edit(g); }); }),
          h('div', { class: 'mg-pick-lock' },
            G.icon('lock_outline_rounded', 14, 'var(--ink3)'),
            h('div', { class: 'mg-pick-lock-text' }, first + ' never sees who was picked. ' + first + ' sees names only on groups HR sets to Named.')));
        footer = G.button({ label: left > 0 ? 'Pick ' + left + ' more to save' : 'Save ' + first + '’s reviewers', busy: saving, onPressed: left > 0 ? null : save });
      }
      return scaffold({
        title: !p || !p.window ? 'Pick reviewers' : 'Reviewers for ' + G.month(p.window.period),
        body: body, footer: footer, fill: fill, key: 'reviewers',
      });
    }

    load();
    return { view: view };
  });

  /**
   * Search and tick people for one group: who is picked and suggestions first, then anyone in the
   * company by name, employee id, role or department. Closes with the people picked, in the order picked.
   */
  G.sheetScreen('reviewers/pick', function (ctx) {
    var g = ctx.params.group, subject = ctx.params.subject, before = ctx.params.picked || [];
    var first = firstName(subject.name);
    var picked = before.slice();
    var typed = '', results = null, debounce = null;
    var root = null, panel = null, full = window.innerHeight;

    function has(userId) { return picked.some(function (p) { return p.userId === userId; }); }
    function toggle(p) {
      if (has(p.userId)) picked = picked.filter(function (x) { return x.userId !== p.userId; });
      else picked.push(p);
      ctx.render();
    }
    /** Still up: the sheet's panel is on the page and open. */
    function live() { return !!(panel && panel.isConnected && panel.parentNode.classList.contains('is-open')); }

    function onSearch(q) {
      typed = q;
      clearTimeout(debounce);
      if (!q.trim()) { results = null; ctx.render(); return; }
      debounce = setTimeout(function () {
        if (!live()) return;
        G.api.get('/people/search?q=' + query(q.trim())).then(function (j) {
          if (live() && typed.trim() === q.trim()) { results = maps((map(j) || {}).people).map(person); ctx.render(); }
        }, function () {});
      }, 300);
    }
    function done(result) { clearTimeout(debounce); ctx.close(result); }

    // Dragged down by its top, the sheet goes with the finger; let go past half way (or flicked), it closes.
    var drag = null;
    function dragStart(e) {
      if (!panel || (e.target && e.target.closest && e.target.closest('button'))) return;
      drag = { from: e.clientY, by: 0, at: e.timeStamp, speed: 0 };
      try { this.setPointerCapture(e.pointerId); } catch (error) {}
    }
    function dragMove(e) {
      if (!drag) return;
      var by = Math.max(0, e.clientY - drag.from), dt = e.timeStamp - drag.at;
      if (dt > 0) drag.speed = (by - drag.by) / dt * 1000;
      drag.by = by; drag.at = e.timeStamp;
      panel.style.transition = 'none';
      panel.style.transform = 'translateY(' + by + 'px)';
    }
    function dragEnd() {
      if (!drag) return;
      var close = drag.speed > 700 || drag.by > panel.offsetHeight * .5;
      drag = null;
      panel.style.transition = '';
      panel.style.transform = '';
      if (close) done(null);
    }

    function rows() {
      var list = [], seen = {};
      seen[subject.userId] = true;
      function add(p, reason) { if (!seen[p.userId]) { seen[p.userId] = true; list.push({ person: p, reason: reason }); } }
      if (results) results.forEach(function (p) { add(p, null); });
      else {
        before.forEach(function (p) { add(p, g.auto ? 'Reports to ' + first : 'Picked'); });
        g.suggested.forEach(function (s) { add(s.person, s.reason); });
      }
      return list;
    }

    function view() {
      full = Math.max(full, window.innerHeight);
      var list = rows();
      var short = clamp(g.needed - picked.length, 0, 99);
      // Names show on a named group, so only an anonymous one can be traced.
      var hint = short > 0
        ? (g.named ? 'Pick ' + short + ' more' : 'Pick ' + short + ' more so no one can be traced')
        : g.named ? first + ' will see these names' : 'Enough people to keep it anonymous';
      var el = h('div', { class: 'mg-sheet', style: { height: (full * .8) + 'px' } },
        h('div', { class: 'mg-sheet-grab', onpointerdown: dragStart, onpointermove: dragMove, onpointerup: dragEnd, onpointercancel: dragEnd },
          h('div', { class: 'mg-sheet-handle' }),
          h('div', { class: 'mg-sheet-head' },
            h('div', { class: 'mg-sheet-title', role: 'heading' }, pickGroupName(g.key) + ' for ' + first),
            h('button', { type: 'button', class: 'mg-sheet-close', 'aria-label': 'Close', onclick: function () { done(null); } }, G.icon('close_rounded', 24, 'var(--ink)')))),
        h('div', { class: 'mg-sheet-top' },
          // Whether names show is HR's setting for the group.
          h('div', { class: 'mg-sheet-vis' },
            G.icon(g.named ? 'person_outline_rounded' : 'lock_outline_rounded', 20, 'var(--brand)'),
            h('div', { class: 'mg-sheet-vis-text' },
              h('div', { class: 'mg-sheet-vis-title' }, g.named ? first + ' sees their names' : first + ' doesn’t see their names'),
              h('div', { class: 'mg-sheet-vis-sub' }, g.named ? 'Their names show next to what they say' : 'Shown only as an average of ' + g.needed + ' or more'))),
          h('label', { class: 'mg-search' },
            h('span', { class: 'mg-search-icon' }, G.icon('search_rounded', 18, 'var(--ink3)')),
            h('input', {
              class: 'mg-search-input', type: 'text', placeholder: 'Search people', 'aria-label': 'Search people', value: typed,
              autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'search', oninput: function () { onSearch(this.value); },
            }))),
        list.length
          ? h('div', { class: 'mg-sheet-list', key: 'list' }, list.map(function (r, i) {
            var on = has(r.person.userId), p = r.person;
            var under = [].concat(p.role != null ? [p.role] : [], r.reason != null ? [r.reason] : []);
            return h('div', { class: 'mg-pick-item', key: 'p-' + p.userId },
              i > 0 ? h('div', { class: 'mg-pick-rule' }) : null,
              h('button', {
                type: 'button', class: 'mg-pick-row g-tap', role: 'checkbox', 'aria-checked': on ? 'true' : 'false',
                'aria-label': [p.name].concat(under).join(', '), onclick: function () { toggle(p); },
              },
              G.avatar({ initials: p.initials, photoUrl: p.photoUrl, size: 36, seed: i }),
              h('span', { class: 'mg-pick-row-text' },
                h('span', { class: 'mg-pick-row-name' }, p.name),
                under.length ? h('span', { class: 'mg-pick-row-sub' }, under.join(' · ')) : null),
              h('span', { class: 'mg-tick' + (on ? ' is-on' : '') }, on ? G.icon('check_rounded', 16, '#fff') : null)));
          }))
          : h('div', { class: 'mg-sheet-none', key: 'none' }, G.message({ title: results ? 'No one matches' : 'No suggestions yet', body: results ? null : 'Search for anyone in your company.' })),
        h('div', { class: 'mg-sheet-foot' },
          h('div', { class: 'mg-sheet-hint' + (short > 0 ? ' is-short' : '') }, hint),
          G.button({ label: 'Done · ' + picked.length + ' picked', onPressed: function () { done(picked.slice()); } })));
      if (!root) {
        // The sheet's own shape: 24 pt corners, to the very bottom of the screen, as tall as it asks.
        root = el;
        Promise.resolve().then(function () {
          panel = root.closest ? root.closest('.g-sheet-panel') : null;
          if (panel) panel.classList.add('mg-sheet-panel');
        });
      }
      return el;
    }

    return { view: view, handle: false };
  });
})();
