/* Grow's web page: what every screen shares. `G` is the page's one global.
 *
 * The app shows this page in the Grow tab (route '') and once more for each
 * screen opened over it (a route like 'give/person'): see the contract in
 * mobile-app/lib/features/grow/web/grow_page_bridge.dart (`window.Sowaka`).
 *
 * A screen is registered with G.screen(route, make), a section of the tab with
 * G.tab(name, make), a sheet with G.sheetScreen(name, make). `make(ctx)` returns
 * { view(), visible?(), hidden?(), refresh?(), back?() }; view() returns the
 * screen's DOM (built with G.h), and ctx.render() draws it again after a change.
 */
var G = (function () {
  'use strict';
  var S = null;
  var screens = {}, tabs = {}, tabOrder = [], sheets = {};

  // ---- DOM ------------------------------------------------------------------

  /** h('div', {class: 'x', style: {gap: '8px'}, onclick: fn, key: id}, child, [children], 'text') */
  function h(tag, attrs) {
    var el = document.createElement(tag), handlers = null;
    if (attrs) {
      for (var name in attrs) {
        var value = attrs[name];
        if (value == null || value === false) continue;
        if (name === 'class') el.className = value;
        else if (name === 'style') {
          if (typeof value === 'string') el.style.cssText = value;
          else for (var p in value) if (value[p] != null) el.style.setProperty(p.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); }), String(value[p]));
        } else if (name === 'key') el.setAttribute('data-key', String(value));
        else if (name.slice(0, 2) === 'on' && typeof value === 'function') {
          el[name] = value;
          (handlers = handlers || []).push(name);
        } else if (name === 'value') { el.value = value; el.setAttribute('value', value); }
        else if (name === 'checked' || name === 'disabled' || name === 'readOnly') { el[name] = !!value; if (value) el.setAttribute(name.toLowerCase(), ''); }
        else el.setAttribute(name, value === true ? '' : String(value));
      }
    }
    if (handlers) el.__on = handlers;
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, child) {
    if (child == null || child === false || child === true) return;
    if (Array.isArray(child)) { for (var i = 0; i < child.length; i++) add(el, child[i]); return; }
    el.appendChild(child.nodeType ? child : document.createTextNode(String(child)));
  }

  /** Makes [from] look like [to] in place, so scroll positions, focus and what is being typed are kept. */
  function morph(from, to) {
    if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || keyOf(from) !== keyOf(to) || isKept(from) !== isKept(to)) {
      from.parentNode.replaceChild(to, from);
      return to;
    }
    if (from.nodeType === 3) { if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue; return from; }
    if (from.nodeType !== 1) return from;
    if (to.hasAttribute('data-keep')) return from; // a part that draws itself (a canvas, an animation)
    var i, name, fromAttrs = from.attributes, toAttrs = to.attributes;
    for (i = fromAttrs.length - 1; i >= 0; i--) { name = fromAttrs[i].name; if (!to.hasAttribute(name)) from.removeAttribute(name); }
    for (i = 0; i < toAttrs.length; i++) { name = toAttrs[i].name; if (from.getAttribute(name) !== toAttrs[i].value) from.setAttribute(name, toAttrs[i].value); }
    var old = from.__on || [], next = to.__on || [];
    for (i = 0; i < old.length; i++) if (next.indexOf(old[i]) < 0) from[old[i]] = null;
    for (i = 0; i < next.length; i++) from[next[i]] = to[next[i]];
    from.__on = next;
    if (from.nodeName === 'INPUT' || from.nodeName === 'TEXTAREA') {
      // What is being typed stands; a field not in use takes the new value.
      if (document.activeElement !== from || to.hasAttribute('data-force')) { if (from.value !== to.value) from.value = to.value; }
      if (from.checked !== to.checked) from.checked = to.checked;
      from.disabled = to.disabled;
      if (from.nodeName === 'TEXTAREA') return from;
    }
    var a = Array.prototype.slice.call(from.childNodes), b = Array.prototype.slice.call(to.childNodes);
    var keyed = null;
    for (i = 0; i < a.length; i++) { var k = keyOf(a[i]); if (k != null) (keyed = keyed || {})[k] = a[i]; }
    var cursor = from.firstChild;
    for (i = 0; i < b.length; i++) {
      var want = b[i], wk = keyOf(want), have = null;
      if (wk != null && keyed && keyed[wk]) { have = keyed[wk]; delete keyed[wk]; }
      else if (wk == null) { var c = cursor; while (c && keyOf(c) != null) c = c.nextSibling; have = c; }
      if (have) {
        if (have !== cursor) from.insertBefore(have, cursor); else cursor = cursor.nextSibling;
        morph(have, want);
      } else from.insertBefore(want, cursor);
    }
    while (cursor) { var gone = cursor; cursor = cursor.nextSibling; from.removeChild(gone); }
    return from;
  }
  function keyOf(node) { return node.nodeType === 1 ? node.getAttribute('data-key') : null; }
  // A part that draws itself is never taken for an ordinary one of the same tag, nor the other way round.
  function isKept(node) { return node.nodeType === 1 && node.hasAttribute('data-keep'); }

  /** Draws view() into [root] now, and again on each render(); several render() calls in a turn draw once. */
  function mount(root, view) {
    var queued = false, current = null, gone = false;
    function draw() {
      queued = false;
      if (gone) return;
      var next = view();
      if (!next) return;
      if (!current || current.parentNode !== root) { root.textContent = ''; root.appendChild(next); current = next; }
      else current = morph(current, next);
    }
    draw();
    return {
      render: function () { if (!queued && !gone) { queued = true; Promise.resolve().then(draw); } },
      now: draw,
      drop: function () { gone = true; },
    };
  }

  // ---- text, dates ----------------------------------------------------------

  /** The app's gt(size, weight, color, {height}) as a style object: height is the line's height in points. */
  function gt(size, weight, color, height) {
    var s = { fontSize: 'calc(' + size + 'px * var(--ts))', fontWeight: weight, color: color };
    if (height) s.lineHeight = 'calc(' + height + 'px * var(--ts))';
    return s;
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function dateOf(ymd) {
    ymd = String(ymd == null ? '' : ymd);
    // A full timestamp is read in the phone's own time zone.
    if (ymd.length > 10 && ymd.indexOf('T') >= 0) {
      var t = new Date(ymd);
      return isNaN(t) ? null : new Date(t.getFullYear(), t.getMonth(), t.getDate());
    }
    var p = ymd.split('-');
    if (p.length < 3) return null;
    var y = parseInt(p[0], 10), m = parseInt(p[1], 10), d = parseInt(p[2], 10);
    return isNaN(y) || isNaN(m) || isNaN(d) ? null : new Date(y, m - 1, d);
  }
  /** '2026-12-31' → '31 Dec'; {year} '31 Dec 2026'; {weekday} 'Thu, 31 Dec'. */
  function day(ymd, opts) {
    var d = dateOf(ymd);
    if (!d) return String(ymd);
    var base = d.getDate() + ' ' + MONTHS[d.getMonth()] + (opts && opts.year ? ' ' + d.getFullYear() : '');
    return opts && opts.weekday ? WEEKDAYS[(d.getDay() + 6) % 7] + ', ' + base : base;
  }
  /** '2026-12' → 'December' (or 'Dec' when short). */
  function month(period, short) {
    var m = parseInt(String(period).split('-')[1], 10);
    if (isNaN(m) || m < 1 || m > 12) return String(period);
    return short ? MONTHS[m - 1] : MONTHS_LONG[m - 1];
  }
  /** Today at midnight. The test bench fixes it (Sowaka.today = 'YYYY-MM-DD'). */
  function today() {
    var fixed = S && S.today ? dateOf(S.today) : null;
    if (fixed) return fixed;
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  /** Whole days from today to [ymd] (negative once past). */
  function daysUntil(ymd) {
    var d = dateOf(ymd);
    return d ? Math.round((d - today()) / 86400000) : 0;
  }
  function initials(name) {
    return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join('') || '?';
  }
  function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || ''; }

  // ---- the shared pieces (grow_kit.dart) -------------------------------------

  function asset(key) { return (window.GROW_ASSETS || {})[key] || ''; }

  /** A picture's whole address: `/media/…` paths get the server's; faces come at 256 wide. */
  function media(url, width) {
    if (!url) return '';
    if (url.indexOf('data:') === 0) return url;
    var whole = url.charAt(0) === '/' ? (S && S.apiBase ? S.apiBase : '') + url : url;
    if (width && url.indexOf('/media/') >= 0 && !/[?&]w=/.test(whole)) whole += (whole.indexOf('?') < 0 ? '?' : '&') + 'w=' + width;
    return whole;
  }

  /** One of the app's icons, by Flutter's name without `Icons.`: icon('mic_rounded', 24, 'var(--brand)'). */
  function icon(name, size, color, attrs) {
    var code = (window.GROW_ICONS || {})[name];
    var el = h('span', { class: 'g-icon', 'aria-hidden': 'true', style: { fontSize: (size || 24) + 'px', width: (size || 24) + 'px', height: (size || 24) + 'px', color: color || 'inherit' } }, code ? String.fromCodePoint(parseInt(code, 16)) : '');
    if (attrs) for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  var TINTS = [['#E6F2F8', '#0571A6'], ['#FDEEE6', '#A13A18'], ['#EAF6EE', '#16794A'], ['#F1ECFB', '#6B46C1']];

  /** GrowAvatar: the photo when there is one, else initials on a soft tint. */
  function avatar(o) {
    var size = o.size || 40, tint = TINTS[Math.abs(o.seed || 0) % TINTS.length];
    var el = h('span', { class: 'g-face' + (o.ring ? ' has-ring' : ''), style: { width: size + 'px', height: size + 'px', background: tint[0], color: tint[1], fontSize: (size * .36) + 'px' } }, o.initials || '?');
    if (o.photoUrl) el.appendChild(h('img', { src: media(o.photoUrl, 256), alt: '', onerror: function () { this.remove(); } }));
    return el;
  }
  /** GrowSelfFace: the person's own photo, else their initials on peach. */
  function selfFace(o) {
    var size = o.size || 40;
    var el = h('span', { class: 'g-face', style: { width: size + 'px', height: size + 'px', background: 'var(--peach)', color: 'var(--clay)', fontSize: (size * .38) + 'px', fontWeight: 700 } }, o.initials || '?');
    if (o.photoUrl) el.appendChild(h('img', { src: media(o.photoUrl, 256), alt: '', onerror: function () { this.remove(); } }));
    return el;
  }
  /** GrowAvatarStack: up to max faces overlapping, then "+N". people: [{initials, photoUrl}] */
  function avatarStack(people, o) {
    o = o || {};
    var size = o.size || 28, max = o.max || 3, shown = people.slice(0, max), more = people.length - shown.length;
    var count = shown.length + (more > 0 ? 1 : 0), step = (size + 4) * .76;
    if (!count) return h('span', { style: { display: 'block', height: size + 'px' } });
    var el = h('span', { class: 'g-faces', style: { display: 'block', height: (size + 4) + 'px', width: (step * (count - 1) + size + 4) + 'px' } });
    shown.forEach(function (p, i) {
      var face = avatar({ initials: p.initials, photoUrl: p.photoUrl, size: size + 4, seed: i, ring: true });
      face.style.left = (i * step) + 'px';
      el.appendChild(face);
    });
    if (more > 0) el.appendChild(h('span', { class: 'g-face has-ring', style: { left: (shown.length * step) + 'px', width: (size + 4) + 'px', height: (size + 4) + 'px', background: 'var(--subtle)', color: 'var(--ink2)', fontSize: (size * .36) + 'px' } }, '+' + more));
    return el;
  }

  /** GrowCard. o: {onTap, padding, color, border, label, class, style, key} */
  function card(o) {
    o = o || {};
    var style = { padding: o.padding == null ? null : (typeof o.padding === 'number' ? o.padding + 'px' : o.padding), background: o.color, borderColor: o.border };
    if (o.style) for (var k in o.style) style[k] = o.style[k];
    var el = h(o.onTap ? 'button' : 'div', { class: 'g-card' + (o.class ? ' ' + o.class : ''), style: style, onclick: o.onTap || null, 'aria-label': o.label || null, key: o.key, type: o.onTap ? 'button' : null });
    for (var i = 1; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }

  /** GrowButton. o: {label, onPressed, busy, secondary, icon, key} */
  function button(o) {
    var enabled = !!o.onPressed && !o.busy;
    return h('button', { type: 'button', class: 'g-btn' + (o.secondary ? ' is-secondary' : '') + (o.busy ? ' is-busy' : ''), disabled: !enabled, onclick: enabled ? o.onPressed : null, key: o.key },
      o.busy ? spinner(20) : [o.icon ? icon(o.icon, 18) : null, h('span', null, o.label)]);
  }
  function spinner(size, color) {
    return h('span', { class: 'g-spin', style: { width: (size || 20) + 'px', height: (size || 20) + 'px', color: color } });
  }
  function loading() { return h('div', { class: 'g-loading' }, h('span', { class: 'g-spin', style: { width: '36px', height: '36px', borderWidth: '4px' } })); }

  /** GrowNote. o: {icon, title, body, bg, fg} */
  function note(o) {
    return h('div', { class: 'g-note', style: { background: o.bg || 'var(--brand-subtle)' } },
      icon(o.icon, 18, o.fg || 'var(--brand)'),
      h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { class: 'g-note-title' }, o.title), o.body ? h('div', { class: 'g-note-body' }, o.body) : null));
  }
  /** GrowMessage. o: {title, body, onRetry} */
  function message(o) {
    return h('div', { class: 'g-message' }, h('div', { class: 'g-message-title' }, o.title),
      o.body ? h('div', { class: 'g-message-body' }, o.body) : null,
      o.onRetry ? h('button', { type: 'button', class: 'g-message-retry', onclick: o.onRetry }, 'Try again') : null);
  }
  function heading(text, trailing) {
    return h('div', { class: 'g-heading' }, h('div', { class: 'g-heading-text', role: 'heading' }, text), trailing || null);
  }
  /** GrowPill. o: {bg, fg, icon} */
  function pill(text, o) {
    o = o || {};
    return h('span', { class: 'g-pill', style: { background: o.bg || 'var(--subtle)', color: o.fg || 'var(--ink2)' } }, o.icon ? icon(o.icon, 12) : null, text);
  }

  /** GrowScaffold. o: {title, subtitle, leading, actions, body, footer, onBack, key, bodyClass}. The body scrolls. */
  function scaffold(o) {
    return h('div', { class: 'g-screen', key: o.key },
      h('div', { class: 'g-bar' }, h('div', { class: 'g-bar-row' },
        h('button', { type: 'button', class: 'g-bar-back', 'aria-label': 'Back', onclick: o.onBack || function () { close(); } }, icon('arrow_back_rounded', 24, 'var(--ink)')),
        o.leading ? h('div', { class: 'g-bar-leading' }, o.leading) : null,
        h('div', { class: 'g-bar-titles' }, h('div', { class: 'g-bar-title' }, o.title), o.subtitle ? h('div', { class: 'g-bar-sub' }, o.subtitle) : null),
        o.actions ? h('div', { class: 'g-bar-actions' }, o.actions) : null)),
      h('div', { class: 'g-scroll' + (o.bodyClass ? ' ' + o.bodyClass : ''), key: 'body' }, o.body),
      o.footer ? h('div', { class: 'g-footer' }, o.footer) : null);
  }

  // ---- the app around the page ------------------------------------------------

  function api(method, path, body) { return S.api(method, '/grow' + path, body); }
  api.get = function (path) { return api('GET', path); };
  api.post = function (path, body) { return api('POST', path, body || {}); };
  api.put = function (path, body) { return api('PUT', path, body || {}); };

  /** The server's sentence, or a plain one. */
  function errorText(error) { return error && error.message && error.status ? error.message : (error && error.message && /Sowaka|connection/.test(error.message) ? error.message : 'Something went wrong. Try again.'); }

  var toastEl = null, toastTimer = null;
  /** A floating message, as the app's snack bar: an error's sentence, or the text given. */
  function toast(what) {
    var text = typeof what === 'string' ? what : errorText(what);
    if (!toastEl) { toastEl = h('div', { class: 'g-toast', role: 'status' }); document.body.appendChild(toastEl); }
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 4000);
  }

  /** The dial's turn: the sound in the page (so it can change with the page), and a tick in the hand. */
  var audio = null, dialBuffer = null, dialLoading = false;
  function dial() {
    try { S.haptic('selection'); } catch (e) {}
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var src = asset('sounds/grow_dial.wav');
      if (!Ctx || !src) { S.sound('dial'); return; }
      audio = audio || new Ctx();
      if (audio.state === 'suspended') audio.resume();
      if (!dialBuffer) {
        if (dialLoading) return;
        dialLoading = true;
        var bin = atob(src.slice(src.indexOf(',') + 1)), bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        audio.decodeAudioData(bytes.buffer, function (buffer) { dialBuffer = buffer; dialLoading = false; playDial(); }, function () { dialLoading = false; });
        return;
      }
      playDial();
    } catch (e) {}
  }
  var dialSource = null;
  function playDial() {
    if (dialSource) { try { dialSource.stop(); } catch (e) {} }
    var gain = audio.createGain();
    gain.gain.value = .6;
    gain.connect(audio.destination);
    dialSource = audio.createBufferSource();
    dialSource.buffer = dialBuffer;
    dialSource.connect(gain);
    dialSource.start();
  }

  // ---- screens ----------------------------------------------------------------

  var current = null; // the screen this page is: {ctx, impl, ui}
  var openSheets = [];

  function screen(route, make) { screens[route] = make; }
  /** The screen registered for [route], to draw inside another (a person's Feedback and Goals share one page). */
  function screenOf(route) { return screens[route] || null; }
  function tab(name, o, make) { tabs[name] = { label: o.label, make: make }; tabOrder.push(name); }
  function sheetScreen(name, make) { sheets[name] = make; }

  /** A screen over this one. options: {dialog: true} rises from the foot of the screen, as the app's full-screen dialogs do. */
  function open(route, params, options) { return S.open(route, params || {}, options || {}); }
  function close(result) { S.close(result === undefined ? null : result); }

  /**
   * A sheet [name] over this screen; settles with what it closed with (null when dismissed). From the tab
   * it is opened by the app over the whole screen (the app's bar included); on a pushed screen it is drawn here.
   */
  function sheet(name, params) {
    if (S.route === '' && !S.sheetsInPage) return S.open('sheet/' + name, params || {}, { sheet: true });
    return new Promise(function (resolve) { showSheet(name, params || {}, resolve, false); });
  }

  function showSheet(name, params, done, isRoute) {
    var make = sheets[name];
    var layer = h('div', { class: 'g-sheet-layer' });
    var dim = h('div', { class: 'g-sheet-dim' });
    var panel = h('div', { class: 'g-sheet-panel', role: 'dialog' });
    layer.appendChild(dim); layer.appendChild(panel);
    document.body.appendChild(layer);
    var closed = false, ui = null;
    function finish(result) {
      if (closed) return;
      closed = true;
      layer.classList.remove('is-open');
      var i = openSheets.indexOf(entry);
      if (i >= 0) openSheets.splice(i, 1);
      if (impl && impl.closed) { try { impl.closed(result === undefined ? null : result); } catch (e) {} }
      setTimeout(function () { if (ui) ui.drop(); layer.remove(); done(result === undefined ? null : result); }, S.reduceMotion ? 0 : 250);
    }
    var ctx = { params: params, render: function () { if (ui) ui.render(); }, close: finish, sheet: sheet, open: open };
    var impl = make ? make(ctx) : { view: function () { return message({ title: 'Nothing here' }); } };
    var entry = { close: finish, impl: impl };
    openSheets.push(entry);
    dim.onclick = function () { finish(null); };
    ui = mount(panel, function () { return h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' } }, impl.handle === false ? null : h('div', { class: 'g-sheet-handle' }), impl.view()); });
    requestAnimationFrame(function () { requestAnimationFrame(function () { layer.classList.add('is-open'); if (isRoute) S.ready(); }); });
    return entry;
  }

  function setInsets(insets, keyboard) {
    var root = document.documentElement;
    if (insets) {
      S.insets = insets;
      root.style.setProperty('--inset-top', (insets.top || 0) + 'px');
      root.style.setProperty('--inset-bottom', (insets.bottom || 0) + 'px');
    }
    if (keyboard != null) root.classList.toggle('g-kb-open', keyboard > 0);
  }

  function startTab(root) {
    var state = { on: 0, badges: {}, made: {} };
    var panes = {};
    function make(name) {
      if (state.made[name]) return state.made[name];
      var pane = panes[name];
      var ctx = {
        params: {}, open: open, sheet: sheet, close: function () {},
        badge: function (n) { n = n || 0; if (state.badges[name] !== n) { state.badges[name] = n; ui.render(); } },
        render: function () { if (entry.ui) entry.ui.render(); },
        isOn: function () { return tabOrder[state.on] === name; },
      };
      var entry = state.made[name] = { ctx: ctx, impl: tabs[name].make(ctx), ui: null };
      entry.ui = mount(pane, function () { return entry.impl.view(); });
      return entry;
    }
    function select(i) {
      if (i === state.on) return;
      var was = state.made[tabOrder[state.on]];
      state.on = i;
      ui.now();
      if (was && was.impl.hidden) was.impl.hidden();
      var now = make(tabOrder[i]);
      if (now.impl.visible) now.impl.visible();
    }
    var ui = mount(root, function () {
      return h('div', { class: 'g-screen' },
        h('div', { class: 'g-sections', role: 'tablist' }, tabOrder.map(function (name, i) {
          var n = state.badges[name] || 0;
          return h('button', { type: 'button', role: 'tab', 'aria-selected': i === state.on ? 'true' : 'false', class: 'g-section' + (i === state.on ? ' is-on' : ''), onclick: function () { select(i); } },
            tabs[name].label, n > 0 ? h('span', { class: 'g-section-badge', 'aria-label': n + ' waiting' }, String(n)) : null);
        })),
        h('div', { class: 'g-panes' }, tabOrder.map(function (name, i) {
          return h('div', { class: 'g-pane' + (i === state.on ? ' is-on' : ''), key: 'pane-' + name, 'data-keep': '', 'data-pane': name });
        })));
    });
    tabOrder.forEach(function (name) { panes[name] = root.querySelector('[data-pane="' + name + '"]'); });
    // 'data-keep' stops the frame's redraw from touching a pane's own drawing; the class is set by hand.
    var drawFrame = ui.now;
    ui.now = function () { drawFrame(); tabOrder.forEach(function (name, i) { panes[name].classList.toggle('is-on', i === state.on); }); };
    ui.render = function () { Promise.resolve().then(ui.now); };
    // Every section starts at once, as the app's do: Give and Goals show their counts beside the label.
    tabOrder.forEach(make);
    var first = state.made[tabOrder[0]];
    if (first.impl.visible) first.impl.visible();
    return {
      event: function (e) {
        var on = state.made[tabOrder[state.on]];
        if (e.kind === 'reset') { select(0); tabOrder.forEach(function (name) { var m = state.made[name]; if (m && m.impl.reset) m.impl.reset(); }); }
        else if (e.kind === 'refresh') tabOrder.forEach(function (name) { var m = state.made[name]; if (m && m.impl.refresh) m.impl.refresh(); });
        else if (e.kind === 'visible') { if (on && on.impl.visible) on.impl.visible(); }
        else if (e.kind === 'hidden') { if (on && on.impl.hidden) on.impl.hidden(); }
        // The app was asked (a notification, a link) to show one part of the tab.
        else if (e.kind === 'go') { var to = tabOrder.indexOf(String(e.section || '')); if (to >= 0) select(to); }
      },
    };
  }

  /** The tab for a company without feedback from all round: make(ctx) → {view, refresh?, reset?, visible?, hidden?}. */
  var legacyHome = null;
  function legacy(make) { legacyHome = make; }

  /** What this app's shell can do, by the names in Sowaka.can: a page ahead of the app on a phone checks first. */
  function can(name) { return !!(S && S.can && S.can.indexOf(name) >= 0); }

  function start() {
    if (current) return;
    S = window.Sowaka;
    var root = document.getElementById('app');
    document.documentElement.style.setProperty('--ts', String(S.textScale || 1));
    document.documentElement.classList.toggle('g-reduce', !!S.reduceMotion);
    setInsets(S.insets, 0);
    var route = S.route || '';

    if (S.sheet || route.indexOf('sheet/') === 0) {
      // A sheet the app opened over the screen below: see-through, with its own dimming.
      document.documentElement.classList.add('g-sheet-route');
      document.body.classList.add('g-sheet-route');
      root.style.display = 'none';
      var entry = showSheet(route.replace(/^sheet\//, ''), S.params || {}, function (result) { S.close(result); }, true);
      current = { event: function (e) { if (e.kind === 'back') entry.close(null); else if (e.kind === 'insets') setInsets(e.insets, e.keyboard); } };
      S.guardBack(true);
    } else if (route === '' && S.user && S.user.feedback360 === false && !legacyHome && typeof S.useNative === 'function') {
      // This page draws Grow for companies with feedback from all round. For anyone else the app's own
      // Grow is asked for, until a home for them is registered here with G.legacy().
      S.useNative();
      current = { event: function () {} };
    } else if (route === '' && S.user && S.user.feedback360 === false && legacyHome) {
      var own = { params: {}, open: open, sheet: sheet, close: close, render: function () { if (ownUi) ownUi.render(); } };
      var ownImpl = legacyHome(own), ownUi = mount(root, function () { return ownImpl.view(); });
      current = { event: function (e) { if (e.kind === 'insets') setInsets(e.insets, e.keyboard); else if (ownImpl[e.kind]) ownImpl[e.kind](e); } };
      S.ready();
    } else if (route === '') {
      var home = startTab(root);
      current = { event: home.event };
      S.ready();
    } else {
      var make = screens[route];
      var ui = null;
      var ctx = { params: S.params || {}, open: open, sheet: sheet, close: close, render: function () { if (ui) ui.render(); } };
      var impl = make ? make(ctx) : { view: function () { return scaffold({ title: 'Grow', body: message({ title: 'This screen isn’t here yet', body: 'Update Sowaka to see it.' }) }); } };
      ui = mount(root, function () { return impl.view(); });
      current = {
        event: function (e) {
          if (e.kind === 'insets') setInsets(e.insets, e.keyboard);
          else if (e.kind === 'back') {
            if (openSheets.length) openSheets[openSheets.length - 1].close(null);
            else if (impl.back) impl.back(); else close();
          } else if (impl[e.kind]) impl[e.kind](e);
        },
      };
      requestAnimationFrame(function () { S.ready(); });
    }
    window.onSowakaGrow = function (e) {
      if (!e || !current) return;
      if (e.kind === 'speech') { if (speechListener) speechListener(e); return; }
      current.event(e);
    };
  }

  var speechListener = null;
  /** Speech into words. onEvent({words, level, status: 'listening' | 'done'}); settles once listening. */
  function listen(seconds, onEvent) { speechListener = onEvent; return S.listenStart(seconds ? { seconds: seconds } : {}); }
  function listenStop() { return S.listenStop().then(function (r) { speechListener = null; return (r && r.words) || ''; }); }
  function listenCancel() { speechListener = null; S.listenCancel(); }

  window.addEventListener('sowaka-ready', start);
  if (window.Sowaka && window.Sowaka.route != null) setTimeout(start, 0);

  return {
    h: h, mount: mount, morph: morph, gt: gt,
    day: day, month: month, today: today, daysUntil: daysUntil, dateOf: dateOf, initials: initials, firstName: firstName,
    MONTHS: MONTHS, MONTHS_LONG: MONTHS_LONG,
    asset: asset, media: media, icon: icon, avatar: avatar, selfFace: selfFace, avatarStack: avatarStack,
    card: card, button: button, spinner: spinner, loading: loading, note: note, message: message, heading: heading, pill: pill, scaffold: scaffold,
    api: api, errorText: errorText, toast: toast, dial: dial,
    screen: screen, screenOf: screenOf, tab: tab, sheetScreen: sheetScreen, open: open, close: close, sheet: sheet,
    listen: listen, listenStop: listenStop, listenCancel: listenCancel,
    haptic: function (kind) { try { S.haptic(kind || 'light'); } catch (e) {} },
    openNative: function (name, data) { S.openNative(name, data || {}); },
    /** Anywhere a notification can take the app: openDestination({destination: 'manage_leave'}). False on an app too old for it. */
    openDestination: function (data) { if (!can('destination')) return false; S.openDestination(data || {}); return true; },
    /** An https link, in the phone's browser. False on an app too old for it. */
    openUrl: function (url) { if (!can('url')) return false; S.openUrl(url); return true; },
    /** Small things kept on this phone for this person (a draft, a choice): get → the value or null; set(key, null) removes. */
    store: {
      get: function (key) { return can('store') ? S.store.get(key).catch(function () { return null; }) : Promise.resolve(null); },
      set: function (key, value) { return can('store') ? S.store.set(key, value).catch(function () {}) : Promise.resolve(); },
    },
    can: can, legacy: legacy,
    guardBack: function (on) { S.guardBack(!!on); },
    get S() { return S || window.Sowaka; },
  };
})();
