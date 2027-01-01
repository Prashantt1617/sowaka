# App releases ledger

Every app build that left this Mac, newest first. `tool/release_preflight.sh` reads this table
before any new build. The next build must contain the commit of the newest **live** row, so no
build can again be made from an older base. (1.4.1 (82) was built on 1.4.0 (70) and dropped 28 app
changes that 77 had shipped.)

Status words:
- `live`: on sale in the stores, so people have it.
- `pulled`: was in the stores, then halted or replaced.
- `testflight`: sent to testers only.
- `built`: made, not sent anywhere yet.
- `superseded`: never released, replaced by a later build.

App Store closes a version once one of its builds is approved: the next upload needs a higher
version (1.4.1 → 1.4.2), not only a higher build number.

After every build, add its row: `tool/release_preflight.sh --record built`. When a build goes on
sale, change its word to `live`.

| version | build | commit | branch | status | notes |
|---|---|---|---|---|---|
| 1.4.9 | 123 | 2acbf498 | release-1.4.9-123 | built | IPA ~/Downloads/Sowaka-1.4.9-123.ipa, opened in Transporter; AAB ~/Downloads/Sowaka-1.4.9-123.aab (new upload key). 122's code + main 9d181d84: one's own profile keeps every tab; what a person sees on other people's profiles (hidden, team only, named colleagues) comes from the server (#699; needs that backend, live 1 Jan 2027). Replaces 122. |
| 1.4.9 | 122 | a14e6316 | release-1.4.9-122 | superseded | IPA ~/Downloads/Sowaka-1.4.9-122.ipa, opened in Transporter; AAB ~/Downloads/Sowaka-1.4.9-122.aab (new upload key). 121's code + main 50a8bf31: profile tabs hidden per person, from the server (#698; needs that backend, live 1 Jan 2027). Replaced by 123 the same evening: 122 also hid tabs on the person's own profile and reads a field the server no longer sends. |
| 1.4.8 | 121 | 40b89324 | release-1.4.8-121 | built | IPA ~/Downloads/Sowaka-1.4.8-121.ipa, opened in Transporter; AAB ~/Downloads/Sowaka-1.4.8-121.aab (24 Dec, same commit, signed with the new upload key). 120's code + main f0446e35: opening Suwi is felt all the way in, eight beats over the opening in place of one medium tap (#632). App only. |
| 1.4.8 | 120 | ce188def | release-1.4.8-120 | built | IPA only (AAB after the IPA is approved); ~/Downloads/Sowaka-1.4.8-120.ipa, opened in Transporter. 119's code + main 572889b6: Suwi mascot with "Chat with Suwi" under it, a haptic on tap and 1.35x motion (#628); Purshotam's own logo in the header at 150 wide (#629). App only, no backend change. |
| 1.4.8 | 119 | 45b25b1b | release-1.4.8-119 | built | IPA only (AAB after the IPA is approved). 118's code + Grow from a server-held page (PR #626, shell v2) + Suwi chat in the app (PR #627). Page not uploaded, switches off: Grow shows native until the page is enabled. |
| 1.4.7 | 118 | f49acf82 | release-1.4.7-118 | built | 117's code as 1.4.7: App Store refused 117 (train 1.4.6 closed, a 1.4.6 build was approved). 116 + main f1285b1a: Grow team questions, Give/Goals screens to the design, softer dial sound on the wheel (#623, #625; needs backend 7dbe1362+), Purshotam logo; IPA ~/Downloads/Sowaka-1.4.7-118.ipa; AAB not built yet (waits for the IPA's approval) |
| 1.4.6 | 117 | 1b9c42e7 | release-1.4.6-117 | superseded | App Store refused (1.4.6 train closed), rebuilt as 1.4.7 (118); Android 117 AAB/APK were built but never handed over |
| 1.4.6 | 116 | 3718a04e | release-1.4.6-116 | built | 115 + main e3356108 (Grow › Received, #604) + grow-received 0cf85d70 (Give, Goals, manager view of a person, reviewer picker, real faces in Grow; PR #605): Give/Goals need that backend deployed and features.feedback360; IPA ~/Downloads/Sowaka-1.4.6-116.ipa; APK ~/Downloads/Sowaka-1.4.6-116.apk (signed with the new upload key, 22 Dec) |
| 1.4.6 | 115 | b84a0682 | release-1.4.6-115 | superseded | 114 + main ad713cd3: bills page text, note not prefilled ("Add a note"), no bill count, last company's payslip with "This is my first company", plain pending rows with HR's note on open, Full Day blocked under the shift's full-day hours (#600; backend deployed); IPA ~/Downloads/Sowaka-1.4.6-115.ipa; AAB ~/Downloads/Sowaka-1.4.6-115.aab signed with a NEW upload key (made 21 Dec, SHA-256 DE:79:09:3E…CC:81) — Play accepts it only after the upload key reset is approved |
| 1.4.6 | 114 | 7639faa7 | release-1.4.6-114 | superseded | 113 + main 7b0aa465: bills page before upload, bills by week as a table with per-week projects, bill photo opens on tap, leave from calendar returns to calendar, profile details behind a chevron (#599; backend + dashboard deployed); IPA ~/Downloads/Sowaka-1.4.6-114.ipa; NO AAB: upload keystore lost |
| 1.4.6 | 113 | 038c6e96 | release-1.4.6-113 | superseded | 112 + main a4f4cdf3: approved details read as Work detail rows, approved files in a Documentation tab (#597, app only); IPA ~/Downloads/Sowaka-1.4.6-113.ipa; NO AAB: upload keystore lost |
| 1.4.6 | 112 | b6013fc5 | release-1.4.6-112 | superseded | 111 + main 21be7de0: Upload / Fill in buttons in the app's font (#594); documents and details need backend df36a849+ (features.employeeDetails, ON for halcyon); IPA ~/Downloads/Sowaka-1.4.6-112.ipa; NO AAB: upload keystore lost |
| 1.4.6 | 111 | 353c5ac3 | release-1.4.6-111 | superseded | 110 + employee-details 8d683e01: documents and details under My Profile › Work detail (#593; needs that backend, features.employeeDetails); IPA ~/Downloads/Sowaka-1.4.6-111.ipa; NO AAB: upload keystore lost |
| 1.4.6 | 110 | 6978acf5 | release-1.4.6-110 | superseded | 109 + main dff84ae3: up to 50 bills, grouped by type, each claim capped by its type, sent together (#588; needs backend dff84ae3+); IPA ~/Downloads/Sowaka-1.4.6-110.ipa; NO AAB: upload keystore lost (see PR #589) |
| 1.4.6 | 109 | a24a1045 | release-1.4.6-109 | superseded | 108 + main f4147620: correction times show from the start, hours pick Full/Half Day (#587, app only); IPA/AAB ~/Downloads/Sowaka-1.4.6-109.* |
| 1.4.6 | 108 | fccbc5e1 | release-1.4.6-108 | superseded | 107 + main ad7020cb: bills upload once (kept at read, sent as refs), Other-type bills leave the type to the person (#586; refs need backend ad7020cb+); IPA/AAB ~/Downloads/Sowaka-1.4.6-108.* |
| 1.4.6 | 107 | 9e7a7332 | release-1.4.6-107 | superseded | 106 + main 92285489: each bill its own row (date, shop, amount), date span, bill photos 1600 px q80 (#585; rows need backend 92285489+); IPA/AAB ~/Downloads/Sowaka-1.4.6-107.* |
| 1.4.6 | 106 | 717c6111 | release-1.4.6-106 | superseded | 105 + main 34f2e463: bills first, the claim form fills itself (#583, features.billAutofill; needs backend 34f2e463+); no 'Recorded as' line on a correction, no claim-window line under Date; IPA/AAB ~/Downloads/Sowaka-1.4.6-106.* |
| 1.4.6 | 105 | 2838805f | release-1.4.6-105 | superseded | 104's code as 1.4.6: App Store refused 104 (train 1.4.5 closed, a 1.4.5 build was approved); IPA/AAB ~/Downloads/Sowaka-1.4.6-105.* |
| 1.4.5 | 104 | 6dd7d34a | release-1.4.5-104 | superseded | App Store refused (1.4.5 train closed), rebuilt as 1.4.6 (105). 103 + receipts grid without the safe-area gap (#582); IPA/AAB ~/Downloads/Sowaka-1.4.5-104.* |
| 1.4.5 | 103 | 807c1bf7 | release-1.4.5-103 | superseded | 102 + main: times on a correction back behind features.correctionTimes (#577; needs backend 88950c17+), the punch card on the server's day, claim projects (#530, #532 server); supersedes 102; IPA ~/Downloads/Sowaka-1.4.5-103.ipa, AAB ~/Downloads/Sowaka-1.4.5-103.aab |
| 1.4.5 | 102 | c125a8fc | release-1.4.5-102 | superseded | 101 + main: the punch card's day is the server's day (05:30–05:30 IST), so a shift past midnight can be punched out (#569/#570); claim projects + several receipts (#530), overtime comp-off/OT pay/both (#535), leave credit rules app part; IPA ~/Downloads/Sowaka-1.4.5-102.ipa, AAB ~/Downloads/Sowaka-1.4.5-102.aab |
| 1.4.5 | 101 | b7fc4c1c | release-1.4.5-101 | built | 100 + Maxima: MAXIMA logo (splash, home header) in place of Prime Garments, and its own phone icon (white MAXIMA on black, AppIconMaxima / LauncherMaxima); IPA ~/Downloads/Sowaka-1.4.5-101.ipa, AAB ~/Downloads/Sowaka-1.4.5-101.aab |
| 1.4.5 | 100 | abb809ee | release-1.4.5-100 | built | 99 + main + sign in with an email or a mobile number (code screen says where the code went); a mobile number needs backend e9d4d227+ and the company's WhatsApp sign-in switch; IPA ~/Downloads/Sowaka-1.4.5-100.ipa, AAB ~/Downloads/Sowaka-1.4.5-100.aab |
| 1.4.5 | 99 | 0d363041 | release-1.4.5-99 | built | 98 + the tour reports each run (#489); needs backend 8fda407f+ (live 7 Dec); IPA ~/Downloads/Sowaka-1.4.5-99.ipa, AAB ~/Downloads/Sowaka-1.4.5-99.aab |
| 1.4.4 | 98 | 0e9be75e | release-1.4.4-98 | live | on both stores since 2–3 Dec 2026 |
| 1.4.4 | 97 | 3473009a | release-1.4.4-97 | built | |
| 1.4.4 | 96 | b3d29a24 | release-1.4.4-96 | built | |
| 1.4.4 | 95 | 34728baa | release-1.4.4-95 | built | |
| 1.4.4 | 94 | 0d7cf3fd | release-1.4.4-94 | built | |
| 1.4.4 | 93 | e8ad3d5c | release-1.4.4-93 | built | |
| 1.4.4 | 92 | 25e1e9e0 | release-1.4.4-92 | built | |
| 1.4.4 | 91 | 533ff601 | release-1.4.4-91 | built | |
| 1.4.3 | 90 | c90a2b99 | releases-90 | built | |
| 1.4.3 | 89 | 1d29b2e0 | main | built | |
| 1.4.3 | 88 | a43c0199 | release-1.4.3-88 | built | onboarding final designs (#270, #271); needs backend 55c7f933+; APK ~/Downloads/Sowaka-1.4.3-88.apk, IPA ~/Downloads/Sowaka-1.4.3-88.ipa (87 was built off-ledger) |
| 1.4.3 | 86 | eca2a909 | app-lc-all | built | 85 + the 20 Nov lifecycle lanes (J1–J3, T1–T2, portal in the app, manager recommendation); needs the backend from PR #258; APK ~/Downloads/Sowaka-1.4.3-86.apk |
| 1.4.3 | 85 | 38503e47 | release-1.4.3-85 | built | 84 + all of main (lifecycle app screens, photos, Working from home), payroll lock and Sowaka default logo behind company switches; APK ~/Downloads/Sowaka-1.4.3-85.apk, archive in Organizer |
| 1.4.2 | 84 | be00af6b | release-1.4.2-84 | testflight | 83's code (77 + notifications + punch-out fix) as 1.4.2; AAB ~/Downloads/Sowaka-1.4.2-84.aab, archive in Organizer |
| 1.4.1 | 83 | 8e759007 | release-1.4.1-83 | superseded | 77 + notifications + punch-out fix; App Store refused it (1.4.1 already approved as 82, train closed), rebuilt as 1.4.2 (84) |
| 1.4.1 | 82 | 1ada1e14 | release-1.4.1-notif | pulled | WRONG BASE: 1.4.0 (70) + notifications; dropped 28 app changes from 77 |
| 1.4.1 | 81 | 7aa42bd0 | | superseded | lifecycle screens, paint-first cache |
| 1.4.1 | 80 | e9d6bf89 | | superseded | Teams tab New joiners |
| 1.4.0 | 77 | 264017c0 | build-77 | live | missed punches, tax cards, overtime preference, leave cancellation, polls without text, camera/gallery |
| 1.4.0 | 76 | 6ac3575f | | superseded | own contest photo |
| 1.4.0 | 75 | f0a567f3 | | superseded | contest entry profile photos |
| 1.4.0 | 74 | 7f1a0686 | | superseded | entrant profile photos |
| 1.4.0 | 73 | 514eff83 | | superseded | overtime compensation, Form 16 switch |
| 1.4.0 | 72 | 9d1e9aa4 | | superseded | Games logo top right, contest card |
| 1.4.0 | 71 | 04aa510b | | superseded | payroll v2, EPF + Earnings |
| 1.4.0 | 70 | 3cb56c5e | | superseded | |
