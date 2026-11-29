# pharmacy-crm

Customer and refill reminder CRM for a pharmacy. Tracks who is on a regular medicine, when the next refill is due, and who has been contacted.

Node API with no dependencies, Turso (libSQL) database, plain HTML/CSS/JS front end built for phones first. Rebuilt from the first localStorage version.

## What it does

- Customers with a unique phone number and notes. A customer can be marked "do not remind", and then only in-person visits can be logged.
- Refill plans per customer: medicine, refill interval in days, next due date.
- Today page: late refills, due today, next 7 days, refilled this week, share of plans still active, and the refill queue sorted by how late each one is.
- Log a contact (call, WhatsApp, SMS, in person) with an outcome:
  - refilled: next due moves forward by the interval
  - no answer or reminded: stays in the queue
  - postponed: needs a date after today
  - stopped: needs a reason, the plan leaves the queue (it can be restarted)
- Contact history per customer, audit log, CSV export of customers, plans and contacts.
- Team page for the admin to add users and change roles.

It does not send messages. It tells the team who to contact and records what happened.

## Roles

| Role | Can do |
|------|--------|
| admin | everything, users, audit log |
| pharmacist | add and edit customers and plans, log contacts, export |
| viewer | read only, cannot export the contact log |

The first account created on a fresh database becomes admin.

## Run locally

```
node server.js          # SQLite file, http://localhost:3000
npm test                # 10 tests
```

## Deploy (free)

1. Create a Turso database, copy its URL and a read/write token.
2. Import the repo in Vercel. Set `TURSO_URL`, `TURSO_TOKEN`, `SESSION_SECRET`.
3. Open the site and create the admin account.

## Limits

- One pharmacy per database. No automatic sending of WhatsApp or SMS.
- Dates are UTC days. Sessions are signed tokens kept in the browser.
