# Payroll blockers on WhatsApp

HR gets a WhatsApp message saying what stops the month's payroll run from being submitted.
Counts only: names, amounts and bank details stay on the dashboard, one tap away.

Server: `backend/src/services/payrollWhatsapp.service.ts` (sending, settings, the 10:00 IST job),
`backend/src/services/payrollBlockers.service.ts` (the blockers, shared with Suwi).
Dashboard: Payroll Runs page, card "Payroll blockers on WhatsApp" (`views/PayrollWhatsapp.tsx`).
Check: `npm run payroll-whatsapp:check` (header of `scripts/payroll-whatsapp-check.ts`).

## Switches

| Where | What | Off / absent |
|---|---|---|
| `companies.features.payrollWhatsapp` | the card, the Send button and the morning job | nothing shown or sent |
| `companies.features.whatsapp` + server `WHATSAPP_ORGS` | WhatsApp may reach the company | sends are logged as skipped |
| `companies.payrollBlockerAlerts.daysBeforePayDay` (1–15) | the morning message window | no morning message (button still works) |
| `companies.paySchedule.payDay` | pay day | "Pay day: not set up"; no morning message |
| `users.payrollBlockersOnWhatsapp` | this person gets them (set from the card) | not sent to them |

Only people with payroll access (Payroll Runs or Salary details) get them, whatever they set.
Switching it on from the card is the person's WhatsApp agreement (`whatsappOptIn.source: 'dashboard'`).

## The template to submit in AiSensy

- Name: `payroll_blockers`
- Category: **Utility**
- Language: English (`en`)
- Body:

```
*Payroll for {{1}} can't be submitted yet*
{{2}}

No bank account: {{3}}
No PAN: {{4}}
PF deducted but no UAN: {{5}}
Active salary but no payslip: {{6}}
Other: {{7}}

Pay day: {{8}}. Fix these on the dashboard, recalculate the run, then submit.
```

- Sample values: `December 2026`, `Prime Garments Pvt Ltd`, `3 people`, `2 people`, `1 person`, `none`,
  `income tax rates not set up for FY 2026-27`, `31 Dec 2026`
- Button: **Visit website**, text `Open payroll run`, URL type **Dynamic**,
  URL `https://go.getsowaka.com/payroll/{{1}}`, sample `maxima/2026-12`

The button's address forwards to `https://<company>.getsowaka.com/dashboard#payruns/month=<month>`
(`hr-admin-web/src/routes/AppRoutes.tsx`, `PayrollHop`).

Changing the words means a new template and a new approval; the values above must stay in this order
(`messageOf` in the service).

## When it is sent

- **Send button** (Payroll Runs card): the earliest run not yet approved or paid, now. A second press within
  10 minutes does not message the same person again.
- **Morning**: 10:00 IST, from `daysBeforePayDay` days before the run's pay day until pay day, once a day,
  while the run has blockers.
- Nothing is sent when nothing blocks the run. A pay period still running is not counted (nobody can fix it).

Each message is a paid WhatsApp utility message.
