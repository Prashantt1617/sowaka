/* Builds Secret Santa's page for the app from the design canvas's own file.
     node games-web/secret-santa/build.js   ->   backend/game-pages/secret-santa.html

   src/Main.dc.html is the canvas artboard "Play the full flow" (claude.ai/artifact/JP2xvDYYZopYDU9H9jheCf),
   saved as it is. Its markup is kept; the changes that put real data where the prototype had mock data are
   listed in EDITS, and each must match exactly as many times as it says, so a newer export that moved the
   text fails here instead of shipping half-edited. Its script is replaced by logic.js (same names, real
   server). runtime.js draws the markup ({{holes}}, <sc-for>, <sc-if>) on Preact.

   For a newer design: read the canvas file again, replace src/Main.dc.html, run this, run the check
   (backend: npm run santa:check), then upload with game-catalog.ts upsert (see docs/secret-santa.md). */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const OUT = path.join(HERE, '..', '..', 'backend', 'game-pages', 'secret-santa.html');

/* ---- the canvas's uploads: the ones the page shows, by the name the script knows them by ---- */
const ART = {
  food: '0471faa7e1323ac693715bc874f98113.svg',
  house: '5d6ab2d769175b35d79535f3fea08876.svg',
  keyboard: '63e693c31326b17c68c6dbff27e12971.svg',
  travel: '1f7cce3ee14510683acc7a9b7986af44.svg',
  heart: '5c2cf48484c83cf258e1a0e7f0fa2c65.svg',
  suitcase: '456b25629a5f17aacea38c2fd83064ac.svg',
  lock: '9445822e4592a31204661dc5e2021f7e.svg',
  headphones: '0f9ba78644b68c08a548021f647e07f6.svg',
  computer: '2100f618512434d04d87f7213eb7abcc.svg',
  dumbbell: '7e330bd83d566ccb94227a27a8e0e67c.svg',
  palette: '226192d906984e346dad81fdfec7c264.svg',
  gamepad: 'b23ecdcb4d5b64eab9baea029cda6874.svg',
  voucher: '87e6de710791c31a5a49d3814fa67a8e.svg',
  gift: '7dffffe773da58dba931a156332a3d7d.webp',
  clock: 'd5fc0af24bcd03316e01b99d923ba430.webp',
  giftday: '512a58cc516a4ad2e20308b9c31cdec3.webp',
  budget: '952be6acfa9110aa6ce3172c1d20e396.webp',
  bubble2: 'aeed8c0b26ee5c0d8f796a9ce864c3de.webp',
  bubble3: '7e21f14e2b1698747db45456191b8de9.webp',
};
/* Uploads the prototype used for its mock people and its song: not shipped (real faces come from the
   server; the song is the owner's own track and is left out until its use here is confirmed). */
const NOT_SHIPPED = ['e87647520c36ab5e5400ffdb8ba1e5b3', '6ed51e68972d75db0f0cc7c6ab58250c', '20539f16c7e58c7acdad42528697be2f', '9533f740b6d097c54a20ba9c04e0f8ae', '5ea3c1b3875293729a8fd5cce287973c'];

const MIME = { '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const dataUri = (file) => `data:${MIME[path.extname(file)]};base64,${fs.readFileSync(file).toString('base64')}`;

/** One face in the "N colleagues are in" row: their photo, or their initial in the same circle. */
const faceRow = (ring) => {
  const circle = `width: 28px; height: 28px; border-radius: 9999px; border: 2px solid ${ring}; box-sizing: border-box; background: #e8f2f8; margin-left: {{f.ml}}`;
  return '<div style="display: flex"><sc-for list="{{faces}}" as="f">' +
    `<sc-if value="{{f.photo}}"><img src="{{f.photo}}" alt="" width="28" height="28" style="display: block; object-fit: cover; ${circle}"></sc-if>` +
    `<sc-if value="{{f.noPhoto}}"><span aria-hidden="true" style="display: grid; place-items: center; font-size: 11px; font-weight: 700; color: #4a4e5a; ${circle}">{{f.initial}}</span></sc-if>` +
    '</sc-for>' +
    `<sc-if value="{{moreFaces}}"><span style="width: 28px; height: 28px; border-radius: 9999px; background: #F2C56A; color: #7a1d08; border: 2px solid ${ring}; box-sizing: border-box; display: grid; place-items: center; font-size: 10px; font-weight: 700; margin-left: {{moreMargin}}">{{moreFaces}}</span></sc-if></div>`;
};
/** The colleague they gift: their photo, or their initial in the same gold ring. */
const matchFace = (size, style) =>
  `<sc-if value="{{match.photo}}"><img src="{{match.photo}}" alt="" width="${size}" height="${size}" style="${style}"></sc-if>` +
  `<sc-if value="{{match.noPhoto}}"><span aria-hidden="true" style="${style}; display: grid; place-items: center; font: 700 ${Math.round(size * 0.4)}px/1 Sora, system-ui, sans-serif; color: #7a1d08; background: #FFF1D6">{{match.initial}}</span></sc-if>`;

/* ---- the edits: [what, find, replacement, times it must match (1 when left out)] ---- */
const EDITS = [
  ['the page fills the phone instead of the canvas frame',
    '<div style="width: 393px; height: 852px; box-sizing: border-box; display: flex;',
    '<div style="width: 100%; height: 100vh; height: 100dvh; box-sizing: border-box; display: flex;'],

  ['header: the app has its own bar with the back arrow and the name, so only the status stays, on a thin strip',
    /<header style="height: 64px;[\s\S]*?(<span style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;[\s\S]*?\{\{pill\.text\}\}<\/span>)\n<\/header>/,
    (_, pill) => '<sc-if value="{{pill}}"><header style="height: 40px; flex: none; display: flex; align-items: center; justify-content: flex-end; padding: 0 16px; background: #ffffff; border-bottom: 1px solid #e2e3e8; box-sizing: border-box">' + pill + '</header></sc-if>'],

  ['while the page loads, and when it cannot',
    '<!-- ============ INVITE ============ -->',
    '<sc-if value="{{isLoading}}">\n' +
    '<main style="flex: 1; display: grid; place-items: center"><div role="status" aria-label="Loading" style="width: 28px; height: 28px; border-radius: 9999px; border: 3px solid #e2e3e8; border-top-color: #B23500; animation: ss-spin .8s linear infinite"></div></main>\n' +
    '</sc-if>\n' +
    '<sc-if value="{{isError}}">\n' +
    '<main style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center">\n' +
    '<h1 style="margin: 0; font-size: 22px; line-height: 28px; font-weight: 600">Secret Santa couldn\'t load</h1>\n' +
    '<p style="margin: 0; font-size: 14px; line-height: 20px; color: #4a4e5a">{{errorText}}</p>\n' +
    '<sc-if value="{{canRetry}}"><button onClick="{{retry}}" style="margin-top: 8px; height: 48px; padding: 0 24px; border: 0; border-radius: 12px; background: {{accent}}; color: #ffffff; font: 600 15px/20px Sora, system-ui, sans-serif; cursor: pointer">Try again</button></sc-if>\n' +
    '</main>\n' +
    '</sc-if>\n\n' +
    '<!-- ============ INVITE ============ -->'],

  ['invite: the day it started', '</span>15 Dec<span', '</span>{{startShort}}<span'],
  ['invite: the gift day on the line', '</span>23 Dec<span', '</span>{{giftShort}}<span'],
  ['invite: the budget', 'Up to ₹1,000</div>', 'Up to {{budgetText}}</div>'],
  ['invite: when the wishlist closes', 'font-weight: 600">Thu, 17 Dec, 4:00 PM</span>', 'font-weight: 600">{{closesText}}</span>'],
  ['invite: the gift day', 'font-weight: 600">Wed, 23 Dec</span>', 'font-weight: 600">{{giftDayText}}</span>'],

  ['not joining: who is in shows only when somebody is',
    /<div style="margin-top: 20px; display: flex; align-items: center; gap: 8px">\n[\s\S]*?38 colleagues are in<\/span>\n<\/div>/,
    (row) => '<sc-if value="{{hasCrowd}}">' + row + '</sc-if>'],
  ['who is in: real faces (or initials), and how many more',
    /<div style="display: flex"><img src="\/_blob\/e87647520c36ab5e5400ffdb8ba1e5b3"[^>]*?border: 2px solid (#[0-9a-fA-F]{6})[\s\S]*?>\+35<\/span><\/div>/g,
    (_, ring) => faceRow(ring), 2],
  ['who is in: the count', /38 colleagues are in/g, '{{crowdText}}', 2],

  ['wishlist: when it locks', 'Thursday, 17 December, 4:00 PM', '{{closesLong}}'],
  ['wishlist: the gift day under the timer', 'Secret Santa day: <b style="font-weight: 700">Wed, 23 Dec</b>', 'Secret Santa day: <b style="font-weight: 700">{{giftDayText}}</b>'],
  ['wishlist: the prototype\'s "end the timer" button is not part of the app',
    /<button onClick="\{\{goClosed\}\}"[^>]*>Prototype only: end the timer<\/button>\n/, ''],

  ['gift box: the colleague\'s face',
    /<img src="\/_blob\/9533f740b6d097c54a20ba9c04e0f8ae" alt="Priya Kulkarni" width="72" height="72" style="([^"]*)">/,
    (_, style) => matchFace(72, style)],
  ['reveal: the colleague\'s face',
    /<img src="\/_blob\/9533f740b6d097c54a20ba9c04e0f8ae" alt="Priya Kulkarni" width="88" height="88" style="([^"]*)">/,
    (_, style) => matchFace(88, style)],
  ['their name', />Priya Kulkarni<\/h1>/g, '>{{match.name}}</h1>', 2],
  ['their team', />Product design team<\/p>/g, '>{{match.team}}</p>', 2],
  ['gift box: the button names them', 'See what Priya would love', 'See what {{match.first}} would love'],

  ['reveal: the gift day', 'font-weight: 700">Wed, 23 Dec</div>', 'font-weight: 700">{{giftDayText}}</div>'],
  ['reveal: days to go',
    'font-weight: 700">7</div><div style="font-size: 11px; line-height: 16px; opacity: .85">days to go</div>',
    'font-weight: 700">{{daysNum}}</div><div style="font-size: 11px; line-height: 16px; opacity: .85">{{daysLabel}}</div>'],
  ['reveal: their wishes, or a card saying they left none',
    /<section>\n<h2 style="margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; text-align: center">Priya's wishes<\/h2>\n(<p [^>]*>Swipe to see every wish<\/p>)\n([\s\S]*?)<\/section>/,
    (_, swipe, rest) =>
      '<sc-if value="{{hasTheirWishes}}">\n<section>\n<h2 style="margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; text-align: center">{{match.first}}\'s wishes</h2>\n' +
      '<sc-if value="{{manyWishes}}">' + swipe + '</sc-if>\n' + rest + '</section>\n</sc-if>\n' +
      '<sc-if value="{{noTheirWishes}}">\n' +
      '<section style="background: #ffffff; border: 1px solid #e2e3e8; border-radius: 16px; padding: 20px 16px 16px; text-align: center">\n' +
      '<p style="margin: 0; font-family: \'Playfair Display\', Georgia, serif; font-style: italic; font-weight: 700; font-size: 22px; line-height: 28px; color: #B23500">No wishlist? Surprise them!</p>\n' +
      '<p style="margin: 4px 0 0; font-size: 14px; line-height: 20px; color: #4a4e5a">{{match.first}} didn\'t add wishes. Pick something up to {{budgetText}}.</p>\n' +
      '</section>\n</sc-if>'],
  ['reveal: their note, when they wrote one',
    /<section style="position: relative; background: #FFF8E8;[\s\S]*?<\/section>/,
    (note) => '<sc-if value="{{match.note}}">\n' + note + '\n</sc-if>'],
  ['reveal: the note\'s words', '“I love green tea. No chocolates, please!”', '“{{match.note}}”'],
  ['reveal: the note is signed', 'text-align: right">Priya</p>', 'text-align: right">{{match.first}}</p>'],

  ['not joining: the heading (reworded once joining has closed)', ">You're sitting this one out</h1>", '>{{out.title}}</h1>'],
  ['not joining: the lines under it', ">No problem. Change your mind?<br>Santa's sleigh still has room.</p>", '>{{out.line1}}<br>{{out.line2}}</p>'],
  ['not joining: the button, while joining is open',
    /<button onClick="\{\{goPick\}\}" style="position: relative; margin-top: 28px;[\s\S]*?Join Secret Santa<\/button>/,
    (button) => '<sc-if value="{{out.canJoin}}">' + button + '</sc-if>'],
  ['not joining: when joining closes', '>Joining closes Thu, 17 Dec, 4:00 PM</p>', '>{{out.foot}}</p>'],
];

function load() {
  let src = fs.readFileSync(path.join(HERE, 'src', 'Main.dc.html'), 'utf8');
  for (const [what, from, to, times = 1] of EDITS) {
    const n = from instanceof RegExp ? (src.match(new RegExp(from.source, 'g')) || []).length : src.split(from).length - 1;
    if (n !== times) throw new Error(`edit "${what}" matched ${n} times, expected ${times}`);
    src = from instanceof RegExp ? src.replace(from, to) : src.replace(from, () => to);
  }
  const between = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i + a.length); if (i < 0 || j < 0) throw new Error('missing ' + a); return src.slice(i + a.length, j); };
  let markup = between('</helmet>', '</x-dc>').trim();
  // The pictures: each upload once, in the script; the markup names it.
  for (const [name, file] of Object.entries(ART)) {
    const id = file.replace(/\.\w+$/, '');
    markup = markup.split(`src="/_blob/${id}"`).join(`src="{{art.${name}}}"`);
  }
  const stray = markup.match(/\/_blob\/[0-9a-f]{32}/);
  if (stray) throw new Error('an upload in the design has no file here: ' + stray[0]);
  const original = fs.readFileSync(path.join(HERE, 'src', 'Main.dc.html'), 'utf8');
  for (const id of original.match(/\/_blob\/[0-9a-f]{32}/g).map((u) => u.slice(7))) {
    if (!Object.values(ART).some((file) => file.startsWith(id)) && !NOT_SHIPPED.includes(id)) throw new Error('the design uses an upload this build does not know: ' + id);
  }
  return markup;
}

const markup = load();
const logic = fs.readFileSync(path.join(HERE, 'logic.js'), 'utf8').trim();
const preact = fs.readFileSync(path.join(HERE, 'vendor', 'preact.min.js'), 'utf8').trim();
const runtime = fs.readFileSync(path.join(HERE, 'runtime.js'), 'utf8').trim();
for (const [name, text] of [['logic.js', logic], ['runtime.js', runtime], ['preact', preact]]) {
  if (/<\/script/i.test(text)) throw new Error(name + ' holds a closing script tag');
}
// Every {{hole}} the markup reads must be a name the script returns (loop variables aside).
const loopVars = new Set([...markup.matchAll(/<sc-for [^>]*as="(\w+)"/g)].map((m) => m[1]));
for (const [, hole] of markup.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
  const root = hole.split('.')[0];
  if (root === 'true' || root === 'false' || loopVars.has(root)) continue;
  if (!new RegExp(`\\b${root}\\b\\s*[:,]|\\b${root}\\s*\\}`).test(logic)) throw new Error(`the markup reads {{${hole}}}, which logic.js does not return`);
}

const art = Object.fromEntries(Object.entries(ART).map(([name, file]) => [name, dataUri(path.join(HERE, 'assets', file))]));
const font = (file) => dataUri(path.join(HERE, 'fonts', file));

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<title>Secret Santa</title>
<!-- Built by games-web/secret-santa/build.js from the design canvas's Main.dc.html. Edit there, not here. -->
<!--SANTA-TICKET-->
<style>
/* Sora and Playfair Display (SIL Open Font License), Latin, inline: no network, no swap. */
@font-face{font-family:'Sora';font-style:normal;font-weight:400 800;font-display:block;src:url(${font('sora-variable-latin.woff2')}) format('woff2')}
@font-face{font-family:'Playfair Display';font-style:italic;font-weight:700;font-display:block;src:url(${font('playfair-display-italic-700-latin.woff2')}) format('woff2')}
html,body{margin:0;height:100%;background:#f7f7f9;overscroll-behavior:none;-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%}
button{-webkit-appearance:none;appearance:none}
main::-webkit-scrollbar,div::-webkit-scrollbar{display:none}
@keyframes ss-spin{to{transform:rotate(360deg)}}
</style>
</head>
<body>
<div id="root"></div>
<template id="dc-template">
${markup}
</template>
<script>${preact}</script>
<script>${runtime}</script>
<script>window.__SANTA_ART=${JSON.stringify(art)};</script>
<script>
${logic}
dcMount(Component);
</script>
</body>
</html>
`;
fs.writeFileSync(OUT, html);
console.log(`${path.relative(process.cwd(), OUT)}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
