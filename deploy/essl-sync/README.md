# eSSL punch sync

Gets a company's attendance-machine punches into Sowaka without giving that
company's computer any database login of ours.

- `sowaka-punch-sync.ps1` runs on the computer that holds the eSSL
  eTimeTrackLite database (SQL Server). Every run reads the punches it has not
  sent yet from the monthly `DeviceLogs_<month>_<year>` tables and posts them to
  `POST /attendance/punch/device` with the company's device key.
- `install.ps1` puts it in `%LOCALAPPDATA%\SowakaPunchSync` and schedules it
  every 15 minutes. Windows PowerShell 5.1 is enough; nothing else is installed.
- The server side is `backend/src/services/device-punch.service.ts`. A key is
  made with `npm run device-key -- add <org> "<label>" +05:30` (on the server)
  and can only add punches for that company. `npm run device-key -- list` shows
  each key's last call and the machine IDs that matched nobody.

The machine's user ID must be the person's Sowaka employee ID. Punches under
any other ID are ignored and listed as unknown. A day is its first swipe
(arrival) and its last (exit); the machine's own in/out flag is not used. A swipe
after midnight belongs to the day the shift began (the app's day: in India it
runs 05:30 to 05:30), so night shifts read correctly.

On that computer, `sync.log` has one line per run that sent something (and one
a day otherwise); `state.json` is what has been sent. Deleting `state.json`
sends everything again, which changes nothing in Sowaka.
