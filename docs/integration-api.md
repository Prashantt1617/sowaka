# Integration API

Read-only APIs a company's own server calls with a key. Code: `backend/src/services/integration.service.ts`,
`backend/src/routes/integration.routes.ts`. Check: `npm run integration:check`.

## Keys

- One key reaches one company and only the APIs named in its scopes. It can change nothing.
- The key is shown once, when it is made. Only its SHA-256 is stored (`integration_keys`), so a lost key is replaced, not recovered.
- Made on the server, by Sowaka:

  ```
  npm run integration-key -- add <org> "<label>" employees:read
  npm run integration-key -- list [org]
  npm run integration-key -- revoke <first 12 characters of the hash>
  ```

- Giving a company a key hands its people's names and emails to whoever holds it: a product decision, like a feature switch. Ask first.
- A device key (`swk_dev_…`, attendance machines) is a different thing and reads nothing here.

## Calling

- The key goes in a header: `Authorization: Bearer <key>` or `x-api-key: <key>`. A key in the address is not read.
- At most 30 calls a minute per key; past that `429` with `Retry-After` (seconds).
- Answers are never cached (`Cache-Control: no-store`).

| Status | Meaning |
|---|---|
| 200 | The data |
| 401 | Key missing, not valid, or revoked |
| 403 | The key does not hold this API's scope |
| 429 | Too many calls this minute |

Errors are `{ "success": false, "message": "…", "requestId": "…" }`.

## GET /integrations/v1/employees

Scope `employees:read`. Everyone of the company, people who have left included, in employee-ID order. The whole list comes in one answer; there are no pages or filters.

```json
{
  "success": true,
  "company": "acme",
  "generatedAt": "2026-12-30T16:39:29.291Z",
  "count": 2,
  "employees": [
    {
      "employeeId": "AC014",
      "name": "Neha Kapoor",
      "workEmail": "neha.kapoor@example.com",
      "department": "Design",
      "designation": "Design Lead",
      "managerEmployeeId": "AC001",
      "status": "active",
      "joiningDate": "2021-07-12",
      "leavingDate": null
    },
    {
      "employeeId": "AC131",
      "name": "Simran Gill",
      "workEmail": "simran.gill@example.com",
      "department": "Engineering",
      "designation": "Software Engineer",
      "managerEmployeeId": "AC001",
      "status": "left",
      "joiningDate": "2022-09-19",
      "leavingDate": "2026-10-31"
    }
  ]
}
```

Every row carries all nine fields; one that is not on record is `null`.

| Field | What it is |
|---|---|
| `employeeId` | The company's employee ID, the one attendance is kept under. Never given to a second person. |
| `name` | Full name |
| `workEmail` | The email they sign in with, in small letters |
| `department`, `designation` | As on the dashboard's Employees page |
| `managerEmployeeId` | Their manager's `employeeId`; `null` with no manager. A manager who has left is still named. |
| `status` | `active` or `left`. Someone on notice is `active` until the day after their last working day. |
| `joiningDate` | `YYYY-MM-DD` |
| `leavingDate` | `YYYY-MM-DD`, the last working day; `null` for everyone who has not left |

Rules worth knowing before changing this:

- **The fields are named one by one** in `integrationEmployees`. Nothing of pay, bank, ID proofs, phone, date of birth or documents is read from the database for this API, and the check fails if a tenth field appears.
- **Who is listed:** the people on the dashboard's Employees page plus those who have left. Not listed: support logins (`hiddenFromDirectory`), counsellors, a contractor's workers (`vendor`), and anyone with no employee ID.
- **A last working day is not sent ahead of time.** While someone is on notice `leavingDate` stays `null`, so a resignation HR has recorded is not shown to another system before the person has gone.
- **The employee ID is the key on the other side.** Sowaka never changes one by itself and never gives one to a second person, but HR can still retype one on a profile. If that must be impossible for a company with a key, lock the field for it; that is not built.
- A later API for the same caller (work logs, attendance) gets its own scope on the same key and sends this same `employeeId`.
