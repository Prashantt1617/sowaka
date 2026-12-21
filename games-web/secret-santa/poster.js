/* Puts Secret Santa's poster at the top of the Games tab's page (app_pages `games-home`).
     node games-web/secret-santa/poster.js [in.html] [out.html]
   With no arguments it edits backend/app-pages/games-home.html in place. Run it on the LIVE page's
   export before an upload when that differs from the repo file. Running it on a page that already has
   the poster changes nothing; each edit must find its place exactly once, or it stops.

   The poster is the canvas's "Games tab · entry poster" (src/GamesPoster.dc.html), drawn the way this
   page draws everything else (strings, its own fonts and helpers): one card that always shows the
   person's next step, from `santa` in GET /games/home. No `santa`, no poster. */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const IN = path.resolve(process.argv[2] || path.join(HERE, '..', '..', 'backend', 'app-pages', 'games-home.html'));
const OUT = path.resolve(process.argv[3] || IN);
const MARK = 'SECRET SANTA POSTER';

let html = fs.readFileSync(IN, 'utf8');
if (html.includes(MARK) && html.includes('ss-when')) {
  console.log('the poster (with its date) is already in ' + path.basename(IN) + '; nothing changed');
  process.exit(0);
}

// "Secret Santa" in the design's italic: only those letters of Playfair Display (SIL Open Font License).
const TITLE_FONT = fs.readFileSync(path.join(HERE, 'fonts', 'playfair-display-italic-700-title.woff2')).toString('base64');

const CSS = `/* ${MARK} (games-web/secret-santa/poster.js) */
@font-face{font-family:'Playfair Display';font-style:italic;font-weight:700;font-display:block;src:url(data:font/woff2;base64,${TITLE_FONT}) format('woff2')}
.ss-wrap{padding:16px 16px 4px}
.ss{position:relative;overflow:hidden;display:block;width:100%;height:196px;border:2.5px solid #1A1424;box-shadow:0 4px 0 #1A1424;border-radius:18px;text-align:left;font-family:var(--fig);color:#FFF1D6}
.ss>svg{pointer-events:none}
.ss-in{position:relative;padding:16px;height:100%;display:flex;flex-direction:column;align-items:flex-start}
.ss-chip{display:inline-flex;align-items:center;gap:6px;font-size:11px;line-height:16px;font-weight:600;background:rgba(255,241,214,.16);padding:2px 10px;border-radius:9999px}
.ss-dot{width:6px;height:6px;border-radius:9999px;animation:ss-blink 1.4s ease-in-out infinite}
.ss-chips{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.ss-when{display:inline-flex;align-items:center;gap:5px;font-size:11px;line-height:16px;font-weight:600;background:rgba(0,0,0,.22);padding:2px 10px;border-radius:9999px;white-space:nowrap}
.ss-t{margin-top:8px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:700;font-size:30px;line-height:34px;color:#FFF8EC;text-shadow:0 0 18px rgba(255,214,150,.55)}
.ss-sub{margin-top:4px;font-size:13px;line-height:18px;opacity:.92;max-width:200px}
.ss-timer{margin-top:8px;display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:16px;background:rgba(0,0,0,.22);padding:4px 10px;border-radius:9999px;white-space:nowrap}
.ss-timer b{font-variant-numeric:tabular-nums;font-weight:700}
.ss-row{display:inline-flex;align-items:center;gap:10px}
.ss-cta{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:9999px;background:#FFD43F;color:#1A1424;box-shadow:0 3px 0 #1A1424;border:2px solid #1A1424;white-space:nowrap;font-size:15px;line-height:18px;font-weight:600}
.ss-ppl{display:inline-flex;align-items:center}
.ss-ppl .face{width:24px;height:24px;font-size:9px;font-weight:700;color:#1A1424}
.ss-ppl .face+.face{margin-left:-8px}
.ss-more{margin-left:6px;font-size:11px;line-height:16px;font-weight:600}
@keyframes ss-blink{0%,100%{opacity:1}50%{opacity:.3}}
`;

const JS = `  // ------------------------------------------------------------------ ${MARK}
  // The poster at the top of the tab while the company's Secret Santa runs (games-web/secret-santa/poster.js).
  // It shows the person's next step: Join in, Add wishes, Unwrap, then See their wishes on gift day.
  function parseSanta(r) {
    if (!r || typeof r !== 'object') return null;
    var phase = str(r.phase);
    if (phase !== 'join' && phase !== 'wishlist' && phase !== 'drawn' && phase !== 'giftday') return null;
    return { phase: phase, opened: r.opened === true, closesAt: time(r.closesAt), giftDay: str(r.giftDay), joined: int(r.joined), faces: faces(r.faces) };
  }
  /** "1d 23h 04m 12s" until the wishlist locks. When it has, the home is asked again once, for the next poster. */
  function santaLeft(at, now) {
    var left = at == null ? 0 : at - now;
    if (left <= 0) {
      if (!S.santaAsked) { S.santaAsked = true; setTimeout(function () { refresh(); }, 2500); }
      return 'a moment';
    }
    var s = Math.floor(left / 1000);
    return Math.floor(s / 86400) + 'd ' + (Math.floor(s / 3600) % 24) + 'h ' + two(Math.floor(s / 60) % 60) + 'm ' + two(s % 60) + 's';
  }
  function santaDay(day) {
    var m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(day || '');
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  }
  var SANTA_RED = 'radial-gradient(120% 90% at 30% 0%, #d9502c 0%, #B23500 50%, #7a1d08 100%)';
  var SANTA_PINE = 'radial-gradient(120% 90% at 30% 0%, #2f7a52 0%, #1E4D3A 55%, #123326 100%)';
  var SANTA_GOLD_GIFT = { box: '#E8B04B', lid: '#F2C46A', ribbon: '#C9361A', dark: '#9e2610' };
  var SANTA_RED_GIFT = { box: '#C9361A', lid: '#E0482A', ribbon: '#F2C14E', dark: '#D9A233' };
  function santaSnow() {
    // The same drift every time: a fixed seed, so the card does not jump between renders.
    var seed = 7, out = '';
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var i = 0; i < 26; i++) {
      var sway = (rnd() * 8 - 4).toFixed(1);
      out += '<circle cx="' + (rnd() * 90).toFixed(1) + '" cy="-4" r="' + (0.5 + rnd() * 0.8).toFixed(2) + '" fill="#FFF8EC" opacity="' + (0.48 + rnd() * 0.42).toFixed(2) + '">' +
        '<animateTransform attributeName="transform" type="translate" values="0 0;' + sway + ' 70;' + (-sway).toFixed(1) + ' 140" dur="' + (5 + rnd() * 5).toFixed(1) + 's" begin="-' + (rnd() * 8).toFixed(1) + 's" repeatCount="indefinite"/></circle>';
    }
    return '<svg viewBox="0 0 100 60" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%">' + out + '</svg>';
  }
  function santaSpark(size, left, top, dur, begin) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true" style="position:absolute;left:' + left + ';top:' + top + '"><path d="M12 0 L13.4 10.6 L24 12 L13.4 13.4 L12 24 L10.6 13.4 L0 12 L10.6 10.6Z" fill="#FFF1D6"><animate attributeName="opacity" values="1;.15;1" dur="' + dur + '" begin="' + begin + '" repeatCount="indefinite"/></path></svg>';
  }
  function santaGift(c, shake) {
    var whole = shake
      ? '<animateTransform attributeName="transform" type="rotate" values="0 50 92;-7 50 92;6 50 92;-4 50 92;0 50 92;0 50 92" keyTimes="0;.1;.2;.3;.4;1" dur="1.8s" repeatCount="indefinite"/>'
      : '<animateTransform attributeName="transform" type="translate" values="0 0;0 -4;0 0" dur="2.4s" repeatCount="indefinite"/>';
    var lid = shake ? '<animateTransform attributeName="transform" type="translate" values="0 0;0 0;0 -5;0 0;0 0" keyTimes="0;.15;.25;.35;1" dur="1.8s" repeatCount="indefinite"/>' : '';
    return '<div style="position:absolute;right:22px;bottom:16px"><svg width="118" height="118" viewBox="0 0 100 100" aria-hidden="true" style="overflow:visible"><ellipse cx="50" cy="95" rx="34" ry="4" fill="#000" opacity=".18"/><g>' + whole +
      '<rect x="18" y="46" width="64" height="46" rx="6" fill="' + c.box + '"/><rect x="18" y="46" width="64" height="10" fill="#000" opacity=".08"/><rect x="45" y="46" width="10" height="46" fill="' + c.ribbon + '"/><g>' + lid +
      '<rect x="12" y="34" width="76" height="16" rx="5" fill="' + c.lid + '"/><rect x="45" y="34" width="10" height="16" fill="' + c.ribbon + '"/>' +
      '<path d="M50 34 C38 16 22 22 30 32 C34 36 44 35 50 34Z" fill="' + c.ribbon + '"/><path d="M50 34 C62 16 78 22 70 32 C66 36 56 35 50 34Z" fill="' + c.ribbon + '"/><circle cx="50" cy="33" r="4.5" fill="' + c.dark + '"/></g></g></svg></div>';
  }
  /** The gift day, beside the stage: "Wed, 23 Dec", or "Today, 23 Dec" on the day. */
  function santaWhen(p) {
    var day = santaDay(p.giftDay);
    if (!day) return '';
    var text = p.phase === 'giftday' ? 'Today, ' + day.slice(5) : day;
    return '<span class="ss-when"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>' + esc(text) + '</span>';
  }
  function santaPoster(p) {
    if (!p || !gameFor('secret-santa')) return '';
    var v = {
      join: { bg: SANTA_RED, chip: 'Open to join', dot: '#7ee2a0', sub: 'Swap gifts with your team this Christmas', cta: 'Join in', ring: '#B23500', gift: SANTA_GOLD_GIFT },
      wishlist: { bg: SANTA_PINE, chip: 'Wishlist open', dot: '#F2C14E', sub: 'Heart the gifts you\\u2019d love', cta: 'Add wishes', gift: SANTA_RED_GIFT, timer: true },
      drawn: p.opened
        ? { bg: SANTA_RED, chip: 'Names drawn', dot: '#7ee2a0', sub: 'Gift day is ' + santaDay(p.giftDay), cta: 'See their wishes', gift: SANTA_GOLD_GIFT }
        : { bg: SANTA_RED, chip: 'Names drawn', dot: '#7ee2a0', sub: 'Your secret match is inside', cta: 'Unwrap', gift: SANTA_GOLD_GIFT, shake: true },
      giftday: { bg: SANTA_PINE, chip: 'Gift day', dot: '#F2C14E', sub: 'Today\\u2019s the day! Hand over your gift', cta: 'See their wishes', gift: SANTA_RED_GIFT }
    }[p.phase];
    var people = '';
    if (p.phase === 'join' && p.joined > 0) {
      var shown = p.faces.slice(0, 3), more = p.joined - shown.length;
      people = '<span class="ss-ppl">' + shown.map(function (f) {
        return '<span class="face" style="border:2px solid ' + v.ring + ';background:' + colorFor(f.name) + '">' + esc(initialOf(f.name, f.initials)) + img(f.photoUrl) + '</span>';
      }).join('') + (shown.length === 0 ? '<span class="ss-more" style="margin-left:0">' + plural(p.joined, 'colleague is', 'colleagues are') + ' in</span>' : more > 0 ? '<span class="ss-more">+' + more + '</span>' : '') + '</span>';
    }
    return '<div class="ss-wrap"><button type="button" class="ss" data-act="santa" style="background:' + v.bg + '" aria-label="Secret Santa, ' + esc(v.chip.toLowerCase()) + '. ' + esc(v.cta) + '">' +
      santaSnow() + santaSpark(14, '90%', '10%', '2.2s', '0s') + santaSpark(10, '60%', '14%', '1.8s', '0.6s') + santaSpark(12, '94%', '62%', '2.6s', '1.1s') +
      '<svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;right:-10px;bottom:-2px;width:220px;height:44px"><path d="M0 40 C40 10 90 4 130 12 C165 18 185 10 200 6 L200 40Z" fill="#FFF8EC" opacity=".95"/></svg>' +
      santaGift(v.gift, v.shake) +
      '<span class="ss-in"><span class="ss-chips"><span class="ss-chip"><span class="ss-dot" style="background:' + v.dot + '"></span>' + esc(v.chip) + '</span>' + santaWhen(p) + '</span>' +
      '<span class="ss-t">Secret Santa</span><span class="ss-sub">' + esc(v.sub) + '</span>' +
      (v.timer ? '<span class="ss-timer"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>Locks in <b data-clock="santa" data-at="' + (p.closesAt == null ? '' : p.closesAt) + '">' + esc(santaLeft(p.closesAt, Date.now())) + '</b></span>' : '') +
      '<span style="flex:1"></span><span class="ss-row"><span class="ss-cta">' + esc(v.cta) +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>' + people + '</span></span>' +
      '</button></div>';
  }

`;

if (html.includes(MARK)) {
  // The poster from before the gift day was shown on it (16 Dec): the date chip added in place.
  const FN = JS.slice(JS.indexOf('  /** The gift day, beside the stage'), JS.indexOf('  function santaPoster(p) {'));
  const UPGRADE = [
    ['the date chip\'s styles', '.ss-dot{width:6px;height:6px;border-radius:9999px;animation:ss-blink 1.4s ease-in-out infinite}\n',
      '.ss-dot{width:6px;height:6px;border-radius:9999px;animation:ss-blink 1.4s ease-in-out infinite}\n' + CSS.slice(CSS.indexOf('.ss-chips{'), CSS.indexOf('.ss-t{'))],
    ['the date chip\'s code', '  function santaPoster(p) {\n', FN + '  function santaPoster(p) {\n'],
    ['the date beside the stage',
      `'<span class="ss-in"><span class="ss-chip"><span class="ss-dot" style="background:' + v.dot + '"></span>' + esc(v.chip) + '</span>' +`,
      `'<span class="ss-in"><span class="ss-chips"><span class="ss-chip"><span class="ss-dot" style="background:' + v.dot + '"></span>' + esc(v.chip) + '</span>' + santaWhen(p) + '</span>' +`],
  ];
  for (const [what, from, to] of UPGRADE) {
    const n = html.split(from).length - 1;
    if (n !== 1) throw new Error(`${path.basename(IN)}: "${what}" found its place ${n} times, expected 1`);
    html = html.replace(from, () => to);
  }
  fs.writeFileSync(OUT, html);
  console.log(`${path.relative(process.cwd(), OUT)}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB, the poster now shows the gift day`);
  process.exit(0);
}

/* ---- the edits: [what, find, replacement] ---- */
const EDITS = [
  ['the styles', '.live-h{padding:4px 16px 12px;display:flex}', CSS + '.live-h{padding:4px 16px 12px;display:flex}'],
  ['reading `santa` from the home', '      mehfil: parseMehfil(json.mehfil),\n', '      mehfil: parseMehfil(json.mehfil),\n      santa: parseSanta(json.santa),\n'],
  ['the timer\'s words', "      case 'relay': return phase === 'live'", "      case 'santa': return santaLeft(at, now);\n      case 'relay': return phase === 'live'"],
  ['the poster\'s code', '  function renderGames() {\n', JS + '  function renderGames() {\n'],
  ['the poster first on the tab', "    var h = '';\n    // No score banner", "    var h = santaPoster(home.santa);\n    // No score banner"],
  ['the tap', "      case 'play': openGame(el.getAttribute('data-key')); break;", "      case 'santa': openGame('secret-santa'); break;\n      case 'play': openGame(el.getAttribute('data-key')); break;"],
];
for (const [what, from, to] of EDITS) {
  const n = html.split(from).length - 1;
  if (n !== 1) throw new Error(`${path.basename(IN)}: "${what}" found its place ${n} times, expected 1`);
  html = html.replace(from, () => to);
}
fs.writeFileSync(OUT, html);
console.log(`${path.relative(process.cwd(), OUT)}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB, with the poster`);
