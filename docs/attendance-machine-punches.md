# Attendance machine punches

How swipes from a company's attendance machine (eSSL and the like) become a
day's punch in and punch out. Code: `backend/src/services/device-punch.service.ts`;
check: `npm run device-punch:check`; sender: `deploy/essl-sync/`.

## The rule

People swipe at the door every time they walk in or out, and the machine does
not say which way they were going. So no single swipe is an exit.

1. **The day's window.** A swipe belongs to the app's day: the UTC date, which
   in India runs **05:30 to 05:30**. A night shift's exit after midnight stays on
   the day the shift began.
2. **Punch in** is the first punch of the window.
3. **Punch out** is the **last** punch of the window. Not the second swipe, and
   not the latest one so far: it is set only once the window has closed.
4. **While the window is open** the person reads as in. Every swipe is kept on
   the day's record (`machinePunches`) and the record carries
   `machineOutPending`.
5. **When the window closes** the last punch becomes the punch out, if it is at
   least two minutes after the punch in (two reads of one finger are one
   arrival). `settleMachineDays` does this every five minutes on the clock, so
   it does not wait for the machine to send anything. Swipes that arrive for a
   day already closed are settled as they are written.
6. **The app on the same day.** The record is shared. An app punch-in is an
   arrival and is never taken as an exit, even when a door swipe came before it.
   An app punch-out is one more punch of the window: it stands unless a later
   swipe exists.
7. An approved correction or an HR mark still outranks the punches, as on any
   other day.

## What this means on the dashboard

- A card-only person shows a punch in and no punch out during the day. Their
  punch out appears after 05:30 the next morning, or as soon after that as the
  machine's swipes reach Sowaka.
- Sowaka can only know what the machine's computer has sent. The eSSL software
  pulls swipes off the machines on its own schedule, so an evening exit usually
  arrives with the next morning's batch.
- Days imported before 16 Dec 2026 hold only their first and last swipe; the
  swipes in between were not kept then.
