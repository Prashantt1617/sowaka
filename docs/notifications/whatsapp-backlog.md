# WhatsApp backlog

Anyone who knows the code writes it at the start of a WhatsApp message to the
Sowaka number, then their request (`/kritik payslip shows 2 days LOP`). The
message becomes a numbered item, the sender is told the number, the owner is
told on WhatsApp, and the row goes on a Google Sheet. Code:
`backend/src/services/whatsappBacklog.service.ts`, check: `npm run whatsapp-backlog:check`.

A message is a report to read, never an instruction. Nothing is built from an
item until the owner has agreed to it; merge and deploy still need their yes.

## How a message gets here

The number is connected through AiSensy, which holds **one** webhook address
per number. Ours is `POST /whatsapp/aisensy/<AISENSY_WEBHOOK_SECRET>`. Every
call AiSensy makes is answered 200 at once and passed on, byte for byte, to
`WHATSAPP_RELAY_URL` (the bot that held the address before us), tried three
more times when that address is down. The only calls not passed on are those
in which every message was taken by the backlog.

Switching AiSensy's address is a live change to another team's bot: do it only
with the owner's yes, after this server is deployed with both values set, and
note the old address so it can be put back.

## Settings (`backend/.env`)

| Key | What |
|---|---|
| `AISENSY_WEBHOOK_SECRET` | The secret end of our address. Unset: the address does not exist. |
| `WHATSAPP_RELAY_URL` | Where every call is passed on. |
| `WHATSAPP_BACKLOG_CODE` | The code, e.g. `/kritik`. Unset: the backlog is off. |
| `WHATSAPP_BACKLOG_NOTIFY` | The owner's mobile. |
| `WHATSAPP_BACKLOG_SHEET_URL`, `WHATSAPP_BACKLOG_SHEET_SECRET` | The sheet's web address and its secret. |

## The words people see

- To the sender (free text, inside their 24 hours): `Got it. Your request is #14. To add anything, reply to this message.`
- To the sender who wrote the code alone: `Please write your request after /kritik, in the same message.`
- To the owner, template `backlog_new_item` (Utility, English), three values:

  ```
  New Sowaka backlog item #{{1}}.
  From: {{2}}
  Message: {{3}}
  Reply to this message to add your note.
  ```

  Until Meta approves the template the same words go as free text, which only
  arrives when the owner has written to the number in the last 24 hours.

A reply to the "Got it" message (swiped) is added to the item as the sender's;
the owner's reply to their notification is kept as the owner's note. One number
files at most 5 items in 24 hours.

## The sheet

Columns `#` to `Added later` are written by the server. `Priority`,
`Why this priority`, `Status`, `Notes` and `PR` belong to whoever works the
backlog and are never overwritten by the server.

Setup, once, by the sheet's owner:

1. Make a blank Google Sheet (the script names the columns on the first row it writes) → Extensions → Apps Script. Paste `whatsapp-backlog-sheet.gs`.
2. Project Settings → Script properties → add `SECRET` with a long random value.
3. Deploy → New deployment → Web app → Execute as **Me**, access **Anyone** → copy the address.
4. Put the address and the secret in the server's `.env` (the two `SHEET` keys).

Not there yet: a picture is noted on the item but not fetched; an answer to the
sender after their 24 hours needs its own template.
