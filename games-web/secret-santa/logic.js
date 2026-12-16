/* Secret Santa in the app: the design's screens on real data.

   The markup is the design canvas's own (src/Main.dc.html, with the edits build.js lists); this is its
   script, rewritten to read and write the server instead of the prototype's mock. Every key the markup
   reads is returned by renderVals(), under the design's own names.

   The server puts a signed ticket in the page (window.__SANTA = {ticket, hopTicket}). The app loads a
   game page under a policy that allows no connection, so a page that finds that policy reloads itself
   once at the same address plus ?ticket=<hopTicket>; that copy may reach /santa/api on this server. */
var T = window.__SANTA || null;
var ART = window.__SANTA_ART || {};
var HOPPING = false;
var BLOCKED = (function () {
  var metas = document.querySelectorAll('meta[http-equiv]');
  for (var i = 0; i < metas.length; i++) {
    if (String(metas[i].httpEquiv).toLowerCase() !== 'content-security-policy') continue;
    var parts = String(metas[i].content || '').split(';').map(function (s) { return s.trim(); });
    var rule = parts.filter(function (s) { return /^connect-src\s/i.test(s); })[0] || parts.filter(function (s) { return /^default-src\s/i.test(s); })[0];
    if (rule && /'none'/.test(rule)) return true;
  }
  return false;
})();
if (T && T.ticket && BLOCKED && !/[?&]ticket=/.test(location.search) && /^https?:$/.test(location.protocol)) {
  HOPPING = true;
  /* The address carries the short hop token, never the ticket itself. */
  location.replace(location.origin + location.pathname + '?ticket=' + encodeURIComponent(T.hopTicket || T.ticket));
}

var IST = 5.5 * 36e5;
var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/* Every date is shown in India time, whatever the phone is set to. */
function india(ms) { return new Date(ms + IST); }
function shortDay(ms) { var d = india(ms); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }
function weekDay(ms) { var d = india(ms); return DAYS[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }
function clock(ms) { var d = india(ms), h = d.getUTCHours(), m = d.getUTCMinutes(); return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); }
function longDay(ms) { var d = india(ms); return DAYS_LONG[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MONTHS_LONG[d.getUTCMonth()]; }
function dayMs(day) { return Date.parse(day + 'T00:00:00.000Z') - IST; }
function indiaDay(ms) { return india(ms).toISOString().slice(0, 10); }
function inr(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
function initialOf(name) { return (String(name || '').trim().charAt(0) || '?').toUpperCase(); }

class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { load: HOPPING ? 'hopping' : 'loading', phase: 'closed', picks: [], customs: [], note: '' };
    this.offset = 0;
  }
  componentDidMount() {
    this.iv = setInterval(() => this.tick(), 1000);
    this.onVisible = () => { if (document.visibilityState === 'hidden') this.flush(true); else if (this.state.load === 'ready') this.refresh(); };
    this.onHide = () => this.flush(true);
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('pagehide', this.onHide);
    /* The app's back arrow asks the page first: inside the reveal it steps back, otherwise it leaves. */
    window.sowakaBack = () => this.back();
    if (!HOPPING) this.boot();
  }
  componentWillUnmount() {
    clearInterval(this.iv); clearTimeout(this.tt); clearTimeout(this.tt2); clearTimeout(this.ft); clearTimeout(this.saveTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('pagehide', this.onHide);
  }

  /* ---------- the server ---------- */
  api(method, path, body, keepalive) {
    var headers = { 'X-Santa-Ticket': String(T.ticket) };
    if (body) headers['Content-Type'] = 'application/json';
    return fetch('/santa/api/' + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', keepalive: !!keepalive })
      .then((r) => r.json().catch(() => ({})).then((j) => {
        if (!r.ok || !j.success) { var e = new Error(j.message || 'Something went wrong. Try again.'); e.status = r.status; throw e; }
        return j;
      }));
  }
  boot() {
    if (!T || !T.ticket) { this.setState({ load: 'error', errorText: 'Open Secret Santa from the Games tab in the Sowaka app.', canRetry: false }); return; }
    if (BLOCKED) { this.setState({ load: 'error', errorText: 'Secret Santa could not reach the server. Close and reopen it.', canRetry: false }); return; }
    this.refresh(true);
  }
  refresh(first) {
    if (this.reading) return;
    this.reading = true;
    this.api('GET', 'state').then((data) => { this.reading = false; this.take(data); }, (e) => {
      this.reading = false;
      if (e.status === 401) this.setState({ load: 'error', errorText: 'This page has expired. Close and reopen Secret Santa.', canRetry: false });
      else if (first || this.state.load !== 'ready') this.setState({ load: 'error', errorText: e.status === 403 ? e.message : 'Check your connection and try again.', canRetry: e.status !== 403 });
    });
  }
  /* What the server said, kept whole; the wishlist being edited is the page's own until it is saved. */
  take(data) {
    this.offset = Date.parse(data.now) - Date.now();
    var next = { load: 'ready', data: data, now: Date.now() };
    if (data.me && !this.dirty) { next.picks = data.me.picks || []; next.customs = data.me.customs || []; next.note = data.me.note || ''; }
    this.setState(next);
  }
  now() { return Date.now() + this.offset; }
  tick() {
    var s = this.state, ev = s.data && s.data.event;
    /* The timer ran out (or names are being drawn): ask again until the server says what happened. */
    if (s.load === 'ready' && ev && ((ev.status === 'open' && this.now() >= Date.parse(ev.closesAt)) || ev.status === 'drawing')) {
      if (!this.lastAsk || Date.now() - this.lastAsk > 2500) { this.lastAsk = Date.now(); this.flush(); this.refresh(); }
    }
    this.setState({ now: Date.now(), tick: !s.tick });
  }
  act(path, optimistic) {
    if (this.busy) return;
    this.busy = true;
    if (optimistic) this.setState(optimistic);
    this.api('POST', path).then((data) => { this.busy = false; this.take(data); }, (e) => {
      this.busy = false;
      this.flash(e.status === 409 ? e.message : 'That did not go through. Try again.');
      this.refresh();
    });
  }

  /* ---------- the wishlist: saved as it changes ---------- */
  edit(change) {
    this.dirty = true;
    this.setState(change);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 700);
  }
  flush(leaving) {
    clearTimeout(this.saveTimer);
    if (!this.dirty || !T || !T.ticket) return;
    var s = this.state, ev = s.data && s.data.event;
    if (!ev || ev.status !== 'open' || !s.data.me || s.data.me.state !== 'in') { this.dirty = false; return; }
    var sent = { picks: s.picks, customs: s.customs.filter((c) => s.picks.indexOf(c.id) >= 0), note: s.note };
    var stamp = this.saveStamp = (this.saveStamp || 0) + 1;
    this.api('POST', 'wishlist', sent, leaving).then(() => {
      /* Nothing typed since this one left: the page and the server agree. */
      if (stamp === this.saveStamp && this.state.picks === s.picks && this.state.customs === s.customs && this.state.note === s.note) this.dirty = false;
    }, (e) => {
      if (leaving) return;
      if (e.status === 409) { this.dirty = false; this.refresh(); }
      else this.flash('Not saved yet. Check your connection.');
    });
  }

  back() {
    var s = this.state;
    if (s.adding) { this.setState({ adding: false }); return true; }
    if (s.step === 'ready' && this.where() === 'closed') { this.setState({ step: '', phase: 'closed', shown: false }); return true; }
    if (s.step === 'reveal' && this.where() === 'closed') { this.setState({ step: 'ready', phase: 'opened', shown: true }); return true; }
    return false;
  }
  /* The screen the server's answer puts this person on, before any step they took on the page.
     (Not named `base`: that is the drawing library's own word on a component.) */
  where() {
    var s = this.state, d = s.data;
    if (s.load !== 'ready') return s.load === 'error' ? 'error' : 'loading';
    if (!d || !d.event) return 'none';
    var ev = d.event, me = d.me || { state: 'none' };
    if (ev.status === 'open') {
      if (this.now() >= Date.parse(ev.closesAt)) return me.state === 'in' ? 'loading' : 'late';
      return me.state === 'in' ? 'pick' : me.state === 'out' ? 'optout' : 'invite';
    }
    if (ev.status === 'drawing') return me.state === 'in' ? 'loading' : 'late';
    if (ev.status === 'short') return me.state === 'in' ? 'short' : 'late';
    if (me.state === 'in' && d.match) return me.opened ? 'reveal' : 'closed';
    return 'late';
  }

  renderVals() {
    const s = this.state;
    const d = s.data || {};
    const ev = d.event || null;
    const accent = '#B23500';
    const base = this.where();
    const screen = base === 'closed' && (s.step === 'ready' || s.step === 'reveal') ? s.step : base;
    const now = this.now();
    const giftIcon = ART.gift;

    /* ---- the gifts, and their own ideas ---- */
    const picks = s.picks, customs = s.customs;
    const ITEMS = (d.gifts || []).map((g) => [g.id, g.name, ART[g.id] || giftIcon, false]);
    customs.forEach((c) => ITEMS.push([c.id, c.name, giftIcon, true]));
    const items = ITEMS.map(([id, name, icon, custom]) => {
      const on = picks.includes(id);
      return {
        id, name, icon, pressed: on ? 'true' : 'false', label: name + (on ? ', in your wishlist' : ''),
        heartFill: on ? accent : 'none', heartStroke: on ? accent : '#9ea3ae', heartScale: on ? 'scale(1.15)' : 'scale(1)',
        tileStyle: on ? 'background: #fbefe8; border: 1.5px solid ' + accent + ';' : 'background: #ffffff; border: 1px solid #e2e3e8;',
        nameColor: '#16181d', iconOpacity: '1',
        toggle: () => {
          if (on) this.edit(custom ? { picks: picks.filter((x) => x !== id), customs: customs.filter((c) => c.id !== id), toast: '' } : { picks: picks.filter((x) => x !== id), toast: '' });
          else this.edit({ picks: picks.concat(id), toast: '' });
        }
      };
    });
    const byId = (id) => items.find((x) => x.id === id);
    const myPicks = picks.map(byId).filter(Boolean);

    /* ---- the timer ---- */
    const closesAt = ev ? Date.parse(ev.closesAt) : 0;
    const left = Math.max(0, closesAt - now);
    const two = (n) => String(n).padStart(2, '0');
    const cd = { d: String(Math.floor(left / 864e5)), h: two(Math.floor(left / 36e5) % 24), m: two(Math.floor(left / 6e4) % 60), s: two(Math.floor(left / 1e3) % 60) };

    const pills = {
      invite: { text: 'Open to join', bg: '#e8f7ee', fg: '#15803d' },
      pick: { text: 'Wishlist open', bg: '#fef4e2', fg: '#b45309' },
      ready: { text: 'Names drawn', bg: '#e8f7ee', fg: '#15803d' },
      reveal: { text: 'Names drawn', bg: '#e8f7ee', fg: '#15803d' },
      closed: { text: 'Names drawn', bg: '#e8f7ee', fg: '#15803d' },
      optout: { text: 'Not joined', bg: '#efeff2', fg: '#4a4e5a' },
      late: { text: 'Not joined', bg: '#efeff2', fg: '#4a4e5a' },
      short: { text: 'Wishlist closed', bg: '#efeff2', fg: '#4a4e5a' }
    };

    /* ---- who is in ---- */
    const joined = d.joined || 0;
    const faces = (d.faces || []).slice(0, 3).map((f, k) => ({ photo: f.photoUrl || '', noPhoto: !f.photoUrl, initial: initialOf(f.name), ml: k ? '-8px' : '0' }));
    const more = joined - faces.length - (d.me && d.me.state === 'in' ? 1 : 0);
    const crowdText = joined === 0 ? 'Be the first to join' : joined === 1 ? '1 colleague is in' : joined + ' colleagues are in';

    /* ---- the screen for someone not taking part: the design's "sitting this one out", reworded per case ---- */
    const closesText = ev ? weekDay(closesAt) + ', ' + clock(closesAt) : '';
    const outs = {
      optout: { title: "You're sitting this one out", line1: 'No problem. Change your mind?', line2: "Santa's sleigh still has room.", canJoin: true, foot: 'Joining closes ' + closesText },
      late: { title: 'Joining has closed', line1: 'Names are already drawn.', line2: 'See you at the next one!', canJoin: false, foot: '' },
      short: { title: 'Not enough elves this time', line1: 'Too few colleagues joined,', line2: "so names weren't drawn.", canJoin: false, foot: '' },
      none: { title: "Secret Santa isn't on right now", line1: 'Check back when your HR team', line2: 'sets one up.', canJoin: false, foot: '' }
    };
    const out = outs[screen] || outs.optout;

    /* ---- the colleague they gift ---- */
    const m = d.match || null;
    const wishes = m ? m.wishes : [];
    const match = m ? { name: m.name, first: m.firstName, team: m.team, photo: m.photoUrl || '', noPhoto: !m.photoUrl, initial: initialOf(m.name), note: m.note || '' } : {};
    const bgs = ['#FFF1D6', '#E3F0E8', '#FBE3E0', '#E6EEF8'];
    const theirTags = wishes.map((w, k) => {
      const rot = [[-5, 3], [4, -3], [-3, 5], [3, -4]][k % 4][s.tick ? 0 : 1];
      return { name: w.name, icon: (!w.custom && ART[w.id]) || giftIcon, string: [18, 30, 22, 26][k % 4] + 'px', style: 'background-color: ' + bgs[k % 4] + '; transform: rotate(' + rot + 'deg);' };
    });
    const giftMs = ev ? dayMs(ev.giftDay) : 0;
    const days = ev ? Math.round((dayMs(ev.giftDay) - dayMs(indiaDay(now))) / 864e5) : 0;

    const hs = Math.floor(now / 1400) % 4;
    const how = {};
    [0, 1, 2, 3].forEach((k) => {
      how['t' + k] = k === hs ? 'background: #fbefe8; border: 1.5px solid ' + accent + '; transform: translateY(-2px);' : 'background: #ffffff; border: 1.5px solid transparent; transform: none;';
      how['i' + k] = k === hs ? 'scale(1.15) rotate(-6deg)' : 'scale(.9)';
    });
    const phase = s.phase || 'closed';
    const draft = s.draft || '';
    const go = (to) => () => { clearTimeout(this.tt); clearTimeout(this.tt2); this.setState({ step: to, phase: 'closed', shown: false }); };

    return {
      accent, art: ART, cd, how, pill: pills[screen] || null,
      isLoading: screen === 'loading', isError: screen === 'error', errorText: s.errorText || '', canRetry: s.canRetry !== false,
      retry: () => { this.setState({ load: 'loading' }); this.refresh(true); },
      isInvite: screen === 'invite', isPick: screen === 'pick', isReady: screen === 'ready', isReveal: screen === 'reveal',
      isOptout: screen === 'optout' || screen === 'late' || screen === 'short' || screen === 'none', isClosed: screen === 'closed',
      out, hasCrowd: !!ev && joined > 0 && screen !== 'short' && screen !== 'none',

      startShort: ev ? shortDay(Date.parse(ev.startedAt)) : '', giftShort: ev ? shortDay(giftMs) : '',
      budgetText: ev ? inr(ev.budget) : '', closesText, closesLong: ev ? longDay(closesAt) + ', ' + clock(closesAt) : '',
      giftDayText: ev ? weekDay(giftMs) : '',
      faces, moreFaces: more > 0 ? '+' + more : '', moreMargin: faces.length ? '-8px' : '0', crowdText,

      items, myPicks, hasWishes: myPicks.length > 0, noWishes: myPicks.length === 0, note: s.note,
      adding: !!s.adding, addingAttr: s.adding ? 'true' : 'false', draft, draftEmpty: !draft.trim(),
      addTile: s.adding ? 'background: #fbefe8; border: 1.5px solid ' + accent + ';' : 'background: #ffffff; border: 1.5px dashed #cdd0d7;',
      addBtnStyle: draft.trim() ? 'background: ' + accent + '; color: #ffffff; cursor: pointer;' : 'background: #e2e3e8; color: #6b7080; cursor: not-allowed;',
      addToggle: () => this.setState({ adding: !s.adding }),
      setDraft: (e) => this.setState({ draft: e.target.value }),
      addCustom: () => {
        const t = draft.trim();
        if (!t) return;
        if (customs.length >= 10) { this.flash('That is plenty of ideas. Remove one to add another.'); return; }
        const id = 'c' + Date.now().toString(36);
        this.edit({ customs: customs.concat({ id, name: t.slice(0, 60) }), picks: picks.concat(id), draft: '', adding: false });
      },
      setNote: (e) => this.edit({ note: e.target.value.slice(0, 120) }),

      match, theirTags, hasTheirWishes: theirTags.length > 0, noTheirWishes: !!m && theirTags.length === 0, manyWishes: theirTags.length > 3,
      daysNum: days > 0 ? String(days) : days === 0 ? 'Today' : 'Done', daysLabel: days > 1 ? 'days to go' : days === 1 ? 'day to go' : days === 0 ? 'is gift day' : 'gift day is over',

      bob: s.tick ? 'translateY(-6px)' : 'translateY(4px)',
      swing: s.tick ? 'rotate(5deg)' : 'rotate(-5deg)',
      peek: s.tick ? 'rotate(-4deg)' : 'rotate(3deg)',
      giftHop: s.tick ? 'translateY(-6px) rotate(-3deg)' : 'translateY(2px) rotate(3deg)', lidLift: s.tick ? 'translateY(-6px) rotate(-4deg)' : 'none',
      pulse: s.tick ? 'scale(1.05)' : 'scale(1)', glow: s.tick ? '12px' : '0px', beat: s.tick ? 'scale(1.2)' : 'scale(1)',
      toast: s.toast || '',
      lid: phase === 'closed' ? 'none' : 'translate(-30px, -120px) rotate(-28deg)',
      lidOpacity: phase === 'opened' ? '0' : '1',
      glowOpacity: phase === 'closed' ? '0.35' : '0.8',
      wiggle: phase === 'closed' ? (s.tick ? 'rotate(-4deg) scale(1.02)' : 'rotate(4deg)') : (phase === 'opening' ? 'scale(1.1)' : 'scale(.82) translateY(10px)'),
      closedTop: phase !== 'opened', opened: phase === 'opened',
      hintOpacity: phase === 'closed' ? '1' : '0',
      nameOpacity: s.shown ? '1' : '0',
      nameShift: s.shown ? 'none' : 'translateY(16px) scale(.92)',
      soundLabel: s.muted ? 'Sound off' : 'Sound on',
      soundOn: !s.muted, soundOff: !!s.muted,
      toggleSound: () => this.setState({ muted: !s.muted }),

      goPick: () => this.act('join', d.me ? { data: Object.assign({}, d, { me: Object.assign({}, d.me, { state: 'in' }) }) } : null),
      goOptout: () => this.act('leave', d.me ? { data: Object.assign({}, d, { me: Object.assign({}, d.me, { state: 'out' }) }) } : null),
      goReady: go('ready'), goReveal: go('reveal'),
      unwrap: () => {
        if (phase !== 'closed') return;
        this.setState({ phase: 'opening' });
        if (!s.muted) this.playSparkle();
        this.tt = setTimeout(() => this.setState({ phase: 'opened' }), 650);
        this.tt2 = setTimeout(() => this.setState({ shown: true }), 720);
        /* The name is out: the gift on the Games tab stops shaking. Next visit opens on the reveal. */
        this.api('POST', 'opened').catch(() => {});
      }
    };
  }
  playSparkle() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = this.ac || (this.ac = new AC());
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime + 0.05;
      const out = ac.createGain(); out.gain.value = 0.35; out.connect(ac.destination);
      // a short sparkle as the lid pops
      [1568, 1760, 2093, 2637].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), t = t0 + i * 0.05;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.55);
      });
    } catch (e) {}
  }
  flash(t) {
    this.setState({ toast: t });
    clearTimeout(this.ft);
    this.ft = setTimeout(() => this.setState({ toast: '' }), 2400);
  }
}
