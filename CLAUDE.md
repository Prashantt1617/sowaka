# Sowaka — notes for agents working in this repo

Sowaka is a multi-company HRMS: attendance, shifts, leave, payroll, lifecycle
(onboarding/exits), feed, games and the Suwi assistant. Every record belongs to
an org (`org` field); several real companies run on the same production database.

## Layout

| Path | What | Run / check |
|---|---|---|
| `backend/` | Node + Express + TypeScript API, MongoDB, socket.io | `npm run dev` (:4000), `npm run build`, `npm run <area>:check` |
| `hr-admin-web/` | HR dashboard (Vite + React 19) | `npm run dev` (:5173), type-check with `npx tsc -b` (`tsc -p .` checks nothing) |
| `mobile-app/` | Flutter app (iOS + Android) | `flutter test`, `flutter analyze`; release ledger `RELEASES.md` |
| `preboarding-web/` | Candidate pre-boarding portal (Vite) | own `package.json` |
| `games-web/` | Sources for web games (`src.html` → `build.py`) | pages served from `backend/game-pages/` via the game catalog |
| `grow-web/` | Source of the app's Grow tab as a web page (`node grow-web/build.mjs` → `backend/app-pages/grow-home.html`) | test bench `node grow-web/dev/serve.mjs`; uploaded with `app-pages.ts`, key `grow-home` |
| `deploy/bluegreen/` | Zero-downtime backend deploy (`bluegreen.sh`) | runs on the server only |
| `docs/` | Architecture and feature specs (payroll, lifecycle, notifications…) | read the relevant one before changing an area |

Root `npm install` covers the `backend` and `hr-admin-web` workspaces. Never run
`npm install -w backend` alone: it prunes the dashboard's React.

## The database is shared, so be careful

- **Local dev can reach real data.** Your local `backend/.env` may point at a
  live cluster. Anything you seed, migrate or delete may hit real companies.
- **Test only in the `sowaka` org** (the dummy company). If a test writes into
  any other org, find and delete that data.
- **Checks run on scratch databases.** Most `*:check` scripts set their own
  `MONGODB_DB=<x>_scratch` plus `NOTIFY_ORGS=nobody-scratch EMAIL_ORGS=nobody-scratch AWS_S3_BUCKET=`.
  Copy that pattern for any new check. Prefer a local throwaway `mongod`
  (`--dbpath <tmp> --port 27133`). The dev Atlas cluster has hit its collection
  limit. Payroll checks need a replica set (`--replSet rs0` + `rs.initiate()`)
  because they use transactions.
- **Delivery allowlists:** `EMAIL_ORGS` gates every outbound email, sign-in OTPs
  included. Unset means `sowaka` only, so every other org silently can't log in.
  `NOTIFY_ORGS` gates push and means *unrestricted* when unset. Both are
  documented in `backend/.env.example`.
- Never put real people's salaries or personal details in commits, PR
  descriptions, docs or anything shared. Anonymise them (Employee A/B).

## Architecture rules that are easy to break

**One source of truth, held in the DB**
- Payroll rules, rates, deadlines and statutory limits come from the DB and are
  edited on the dashboard. Don't add `DEFAULT_*`/`FALLBACK_*` constants in code.
  When something isn't configured, show "not set up" instead of quietly using a default.
- Shift policy lives only on **shift templates** (`shift_templates.policy`). Each
  org has exactly one `isDefault: true` template. Never read `shift_policies` for
  grading. A new rule goes into the template policy and `DEFAULT_ORG_SHIFT_POLICY`,
  is merged in `policyForUser` / `getOrgShiftPolicy`, and its DTO is mirrored in
  `hr-admin-web/src/services/hrms.ts`.
- How attendance docks pay belongs on **paid days templates** (`paid_days_templates`,
  one Default per org), not on salary templates.
- After any template change, call `onShiftSetupChanged`, which clears the report caches.

**Attendance**
- Day marks (Present / Half Day / Absent) are computed at read time from punches
  (`markForDay`). `attendance_records` holds punches only. The one exception is
  HR overrides in `attendance_overrides`, which outrank everything.
- Shift assignments are effective-dated (`shift_assignments`). A new assignment
  starts **tomorrow**. Editing a template in place still re-grades history (known gap).
- Loss of pay = absent days + ½ for each half day. Base days = the number of days in that month.

**Company feature switches**
- New features go behind `companies.features.<name>`. The server answers 403 and
  the dashboard hides the UI when the switch is off. Turning a switch on for a
  company is a product decision, not a code change. Ask first.

**Dashboard UI**
- Build new pages from the dashboard's own kit (`hr-admin-web/src/dashboard/ui.tsx`,
  `ds.ts`, `views/look.ts`) and theme variables, so dark mode works. Do this even
  when a design mock looks different.

**Suwi (assistant, `backend/src/suwi/`)**
- Speed comes first. Don't add a model call on the common path, keep prompt text
  short, and keep new tools out of the router catalogue unless they're needed.
  Before deploying, compare `suwi_audit` timings per path before and after the change.
- The one exception is the **first read** (`SUWI_FIRST_READ_ORGS`, owner's decision of
  16 Dec 2026): where it is on, a model reads every message before any shortcut answers,
  and the full loop works from the feature guides in `backend/src/suwi/guides/` (one file
  per feature). A new dashboard API, page, app screen or tool must belong to a guide:
  `npm run suwi-guides:check` fails otherwise. Don't add word lists that decide a
  request's path; fix the guide or the first read's rules instead.

## Shipping

- **Ask before merging or deploying** unless the person you work with has said
  otherwise for that kind of change. Payroll changes, app-store builds, data
  deletes and other companies' data or switches always need an explicit yes.
  Opening a PR or pushing a branch is fine.
- **Backend deploys are blue/green**, run on the server:
  `sudo -u ubuntu git pull --ff-only origin main && bash deploy/bluegreen/bluegreen.sh deploy`.
  Pull first. Run the script in the foreground (warm-up takes ~5 min; a
  backgrounded run gets killed). Use `status`, `switch <port>` and `rollback`
  for recovery. Never `pm2 stop` a colour by hand. pm2 runs as `ubuntu`.
- **Dashboard build for prod:** set `VITE_API_BASE_URL` to the production API
  (the local `.env` says `localhost:4000`). Before uploading, grep `dist/`: it
  must contain no `localhost:4000`. Sync to S3 **without `--delete`**, because
  tabs opened before the deploy still lazy-load the old chunks.
- **App builds:** always run `mobile-app/tool/release_preflight.sh <ref>` first.
  The newest `live` row in `RELEASES.md` is the base, never a branch name or a
  guess. Record the build afterwards. A new store upload needs a version above
  any version a store has already approved. A release build from a worktree
  needs `android/key.properties` and the keystore symlinked from the main
  checkout; otherwise it silently falls back to debug signing.
- **Game and app pages** (`game-catalog` / `app-pages` upserts) go live
  immediately and run on the server. Back up the live page first. For an
  existing game, start from the live catalog HTML, which can differ from the
  repo file.
- Compress images, GIFs and video before uploading anything users download.

## Working on this machine (8 GB RAM)

- Run heavy jobs (builds, big checks) one at a time.
- Quit headless browsers in a `finally` block, and stop dev servers and local
  `mongod`s when you're done.
- After any Gradle build, run `cd mobile-app/android && ./gradlew --stop` (the daemon holds ~6 GB).
- The backend's `tsx watch` dies on a git branch switch. Restart it by hand.
