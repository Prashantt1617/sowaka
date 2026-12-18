# Secret Santa

A company's Secret Santa, run from the dashboard and played in the app. Behind
`companies.features.secretSanta`; first on for Sowaka Test (16 Dec 2026).

Design: canvas "Secret Santa in the Connect app"
(claude.ai/artifact/JP2xvDYYZopYDU9H9jheCf): the app flow (`Main.dc.html`) and
the Games tab poster (`GamesPoster.dc.html`).

## What people see

**HR, on the dashboard** (Engagement › Games): a Secret Santa card pinned above
the games. Its page sets the budget, when the wishlist closes and the gift day;
shows who joined, who said no and who has not answered; emails the invite
(a button, with the mail shown first); and draws names early if HR wants.
Who gifts whom is hidden until HR presses Show matches, which is logged.
HR can **Remove** someone from the People list (before names are drawn; the
confirm opens under their row): they are not drawn, not invited, and see no
Secret Santa in the app. Their login stays (`users.secretSantaRemoved`). They
are listed under Removed with **Add back**; adding them again from a sheet also
brings them back.

**Everyone, in the app** (Games tab): a poster at the top that always shows the
next step, and the page behind it:

| Step | Poster | Page |
|---|---|---|
| Wishlist open, not answered | Open to join · Join in | Invite: budget, dates, Count me in / Not this year |
| Joined | Wishlist open · timer · Add wishes | Heart gifts, add own ideas and a note; saved as it changes |
| Wishlist closed | Names drawn · Unwrap (the gift shakes) | Time's up → gift box → who they gift, with that person's wishes and note |
| Gift day | Gift day · See their wishes | The same reveal |
| Day after gift day | gone | still opens for whoever has it open |

Someone who said "Not this year" can join until the wishlist closes. After
that, people who did not join see no poster.

## Rules

- One event a company at a time (`santa_events`, the current one has `active: true`).
  One row a person once they answer (`santa_members`).
- Gifts: the 13 in `secret-santa-rules.ts`, each with a usual price. A budget
  shows the ones at or under it, plus the person's own ideas (up to 10).
- Names are drawn when the wishlist closes, on the first read after that time
  (the page, the Games tab or the dashboard): there is no job to miss.
- The draw is one ring: nobody gets themselves, no two people get each other,
  and people of one team are kept apart where numbers allow.
- **Groups** (an office, a department): each person may carry one
  (`users.secretSantaGroup`), from the sheet's optional Group column or typed
  in the Group cell on HR's list. Names are then drawn in one ring a group.
  A group with fewer than 3 who joined, and anyone with no group, are drawn
  together; if even that is too few, with the largest group. The list shows
  the rings. Groups can change only before names are drawn.
- Fewer than 3 people at closing time: no draw (`status: 'short'`). HR sets a
  later closing time and it opens again.
- After the draw only the gift day can change.
- Existing companies use their own people. Adding people from a sheet (name,
  work email, optional phone; each becomes an account) is a second switch,
  `features.secretSantaPeople`, for a company that came for Secret Santa alone.

## Code

| Part | Where |
|---|---|
| Rules (gifts, wishlist, draw, poster step) | `backend/src/services/secret-santa-rules.ts` |
| Event, people, invite, HR actions | `backend/src/services/secret-santa.service.ts` |
| Routes: `/santa/api/*` (page, by ticket), `/admin/engagement/games/santa/*` (HR) | `backend/src/routes/secret-santa.routes.ts` |
| Poster data in `GET /games/home` (`santa`) | `backend/src/services/games-home.service.ts` |
| Dashboard card and page | `hr-admin-web/src/dashboard/views/engagement/games/SecretSanta.tsx` |
| The app page's source and builder | `games-web/secret-santa/` → `backend/game-pages/secret-santa.html` |
| The poster in the Games tab page | `games-web/secret-santa/poster.js` → `backend/app-pages/games-home.html` |
| Check (scratch database) | `npm run santa:check` in `backend/` |

The app page is the design's own markup on a small runtime; `build.js` lists
every edit made to it. It talks to `/santa/api` with the ticket the page is
served with, after the same one-time reload the live games use (the app loads a
game page under a policy that allows no connection).

Not shipped from the design: its 30-second song on the reveal (the owner's own
track; its use in other companies' apps is not confirmed). The sparkle sound is.

## Going live for a company

Each step is a production change and needs a yes.

1. The page, once (and again when it changes; back up the live one first):
   `game-catalog.ts upsert game-pages/secret-santa.html --key secret-santa --name "Secret Santa" --background "#ffffff" --accent "#B23500"`
2. The Games tab page with the poster, once: export the live `games-home`, run
   `node games-web/secret-santa/poster.js <export> <out>` if it has no poster
   yet, and upsert the result.
3. The company: `secret-santa.ts on <org>` (add `--people` for a Secret
   Santa-only company). `secret-santa.ts status` lists what is missing.

### A company that comes for Secret Santa alone

We create the company and its HR login; HR does the rest (budget and dates, the
sheet of people). One command, on the server:

    secret-santa.ts company <id> "<Name>" --admin-name "<name>" --admin-email <email> [--admin-phone "<phone>"] [--note "<text>"]

It makes the company (Sowaka's branding, the usual four app tabs, every game
plus Secret Santa, `features.secretSanta` + `secretSantaPeople`), its own
default shift template (copied from `sowakahq`), one dashboard admin, and
switches the Games tab page on for it. The feed starts empty.

- **Email**: the company is made with `emailAllowed: true` on its own record,
  which counts like being on the server's `EMAIL_ORGS` (services/email-orgs.ts,
  read once a minute), so no restart is needed. Sign-in is by emailed code; no
  fixed code.
- **People**: each person HR adds from the sheet is emailed at once how to get
  the app and join (`welcomeEmail`: with the budget and dates when they are
  set). Send invites stays, for a reminder to whoever has not answered.
- **The record**: every such company carries `trial` (who asked, when).
  `secret-santa.ts companies` lists them all, to end their access from later.
