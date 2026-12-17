# Module: core and platform

Status: **Done.** Closed on 2026-11-10 at the user's request. Slices 1 and 2, the roles and permissions work, files, jobs, print and the desk screens are built. Carry-overs are listed under "Deviations and carry-overs".

Reference, read only: ERPNext `erpnext/accounts/doctype/gl_entry/`, `erpnext/model/naming.py`,
`erpnext/stock/doctype/stock_ledger_entry/`, `erpnext/controllers/`.

## Model

One shared Postgres database. Every company-owned row has `company_id uuid not null` with an index. There is no
`tenant_id` and no RLS. Isolation is enforced in the app layer (see Isolation).

| Table            | Scope   | Fields                                                                                                                                                                                      |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `companies`      | root    | `id`, `name` (unique), `country`, `currency`, `plan` (default `free`), `created_at`                                                                                                         |
| `users`          | company | `id`, `company_id`, `email` (lower-cased), `password_hash`, `role` (`admin`, `user`), `email_verified_at`, `created_at`. Unique `email` across the database, so login needs no company name |
| `refresh_tokens` | company | `id`, `company_id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`                                                                                                                     |
| `naming_series`  | company | `id`, `company_id`, `prefix`, `current_value`. Unique `(company_id, prefix)`                                                                                                                |
| `gl_entries`     | company | `id`, `company_id`, `voucher_type`, `voucher_no`, `account_code`, `posting_date`, `debit numeric(18,4)`, `credit numeric(18,4)`, `currency`, `is_reversal`, `created_at`                    |

Money is `numeric(18,4)` in Postgres and maps to `decimal.js` through a TypeORM column transformer.

## Validations

- Company name is required and unique. Country and currency are required (ISO codes).
- Email is required, trimmed and lower-cased. Unique across the database, since login takes only the email.
- Password is at least 8 characters, hashed with `crypto.scrypt` (Node stdlib), with a random salt per password.
- A GL entry has exactly one non-zero side: `debit > 0` xor `credit > 0`. Amounts are never negative.
- A voucher balances: sum of debit equals sum of credit. Otherwise the posting is rejected and nothing is written.
- `voucher_no` comes from naming series in the format `<PREFIX>-<YYYY>-<00001>`, which is ERPNext's default.

## State transitions

- User: created unverified. Verified by an email link. Login is refused until verified.
- GL voucher: posted, then cancelled. Cancelling posts reversing rows with `is_reversal = true`. Original rows are
  never changed.

## Ledger effects, worked example

Voucher `JE-2026-00001`, a 100.00 receipt into bank from sales:

| account_code | debit    | credit   |
| ------------ | -------- | -------- |
| `1000-BANK`  | 100.0000 | 0        |
| `4000-SALES` | 0        | 100.0000 |

Debit 100.0000 = credit 100.0000. Accepted.

Cancelling it posts:

| account_code | debit    | credit   | is_reversal |
| ------------ | -------- | -------- | ----------- |
| `1000-BANK`  | 0        | 100.0000 | true        |
| `4000-SALES` | 100.0000 | 0        | true        |

Both accounts return to a net balance of 0.

## Append-only ledger

`gl_entries` has a `BEFORE UPDATE OR DELETE` trigger that raises an exception. The trigger is enforced in the database,
so it also holds for any app bug.

## Isolation

- The company is resolved per request from the JWT (`companyId` claim) and stored in `nestjs-cls`.
- Repository helpers set `company_id` on insert and add `company_id = :current` to every read.
- A user can act only in their own company. There is no cross-company access in this module.

## Endpoints (slice 1)

| Method | Path                 | Auth          | Purpose                                                                          |
| ------ | -------------------- | ------------- | -------------------------------------------------------------------------------- |
| POST   | `/auth/register`     | none          | Create company, admin user and default naming series. Sends a verification email |
| POST   | `/auth/verify-email` | none          | Verify email with the token from the email                                       |
| POST   | `/auth/login`        | none          | Returns `accessToken` (JWT, 15 min) and `refreshToken` (30 days)                 |
| POST   | `/auth/refresh`      | refresh token | Rotates the refresh token and returns a new pair                                 |
| GET    | `/company`           | JWT           | The current company                                                              |

Verification email is sent through ZeptoMail (see `docs/PROGRESS.md`). Registration fails and rolls back if the email cannot be sent.

## Acceptance scenarios

1. **Register creates the company.** Given no company, when "Acme" registers with country `NG`, currency `NGN`,
   email `admin@acme.test`, then one company and one admin user exist, the user is unverified, and the admin role
   is set.
2. **Login refused until verified.** Given the unverified user, when they log in, then 403.
3. **Login after verification.** Given the verified user, when they log in with the right password, then an access
   and a refresh token are returned. With a wrong password, then 401.
4. **Refresh rotates.** Given a refresh token, when used once, then a new pair is returned, and the old refresh token
   is rejected with 401.
5. **Naming series is sequential per company.** Given two companies, when each posts three `JE` vouchers, then each
   gets `JE-2026-00001..00003` with no gaps or duplicates, even under concurrent posting.
6. **Balanced voucher posts.** Given the worked example, then both rows are stored with the exact amounts.
7. **Unbalanced voucher rejected.** Given debit 100 and credit 90, then the posting fails and no rows are written.
8. **Cancel posts reversing rows.** Given the posted voucher, when cancelled, then reversing rows exist and the
   original rows are unchanged.
9. **Append-only.** Given a posted GL row, when `UPDATE` or `DELETE` runs, then the database rejects it.
10. **Company isolation.** Given companies A and B, when A's token reads `GET /company` it returns A only, and a
    raw query under A's company filter returns no rows for B.

## Slice 2: stock ledger, document lifecycle, audit log

Tables (migration `1762000000000-CoreLedgerLifecycle.ts`): `stock_ledger_entries`, `documents`, `audit_logs`.
`stock_ledger_entries` and `audit_logs` are append-only (trigger). Quantities and rates use `numeric(18,4)`.

### Stock ledger (FIFO)

- A receipt (qty > 0) needs a rate. Its value is qty × rate, rounded to 4 decimal places. It adds a layer.
- An issue (qty < 0) takes qty from the oldest layers. Its value is the exact sum of the layers it took.
  The last piece of a layer takes its exact remainder, so rounding never leaves value behind.
- An issue beyond the balance is rejected. Negative stock is not allowed.
- Postings to one item in one warehouse are serialised with a Postgres advisory lock.
- Cancelling an issue restores it as a receipt at the value it consumed.
- Cancelling a receipt removes its own layer. This is refused if any of that receipt has been issued.
  ERPNext reposts in this case. We refuse, which is simpler and keeps balances exact.

### Document lifecycle

- `create` makes a draft named by the naming series, `<doctype>-<year>-00001`.
- `submit` runs the document's handler inside a row-locked transaction, then sets docstatus to 1.
- `cancel` runs the handler's reversal, then sets docstatus to 2. Only a submitted document can be cancelled.
- `amend` works only on a cancelled document. It creates a draft named `<name>-1`, `<name>-2`, and so on,
  with `amendedFrom` set.
- The document's name is its voucher number in the GL and stock ledgers.
- Every create, submit, cancel and amend writes an audit row in the same transaction.

### Acceptance scenarios (slice 2)

11. **FIFO.** Receipts 10 @ 5 and 10 @ 7, then an issue of 15. The issue is valued at 85.0000 (rate 5.6667).
    Balance is 5 units worth 35.0000.
12. **Over-issue rejected.** Balance 4, issue 5: rejected, and no row is written.
13. **Concurrent receipts.** Ten parallel receipts of 1 @ 2: balance 10 worth 20.0000.
14. **Stock ledger append-only.** UPDATE and DELETE are rejected.
15. **Submit and cancel.** Submit issues 4 of 10 @ 5; balance 6. Cancel restores balance 10 worth 50.0000.
    The audit trail is create, submit, cancel, with the actor recorded.
16. **Invalid transitions.** Cancelling a draft, submitting twice, and amending an uncancelled document are refused.
17. **Amend naming.** Amending a cancelled document gives `<name>-1`; a second amend gives `<name>-2`.
18. **Issue cancel restores value.** Receipt 10 @ 5, issue 3 (balance worth 35), cancel: balance 10 worth 50.0000.
19. **Receipt cancel refused after issue.** Receipt 10, issue 4 later, cancelling the receipt is refused.
20. **GL document.** A journal entry posts two GL rows on submit. Cancel nets both accounts to zero.
21. **Audit append-only.** UPDATE and DELETE on `audit_logs` are rejected.
22. **Company isolation (stock).** Stock in company A cannot be issued by company B.

## Tests

- e2e (`erp_test`, real Postgres): scenarios 1 to 22. Run with `pnpm test`. 23 tests pass, including the slice 1
  smoke test.
- Migrations run cleanly on an empty database, and `migration:generate` leaves nothing pending. Checked on a scratch
  database.

## Built since the last gap list

- **Roles and permissions.** Default roles per company, role management, user invites, role assignment, guard and decorator. Screens in `morep-vue` (Users and roles).
- **Document lifecycle over HTTP.** Save draft (`PUT`), submit, cancel, amend, and print (`GET .../pdf`). Journal Entry and Stock Entry have posting handlers and payload schemas.
- **Files.** Upload, list, signed URL, and delete, on Cloudinary. Public ids are prefixed with the company. Delete removes the row now and queues the Cloudinary delete as a job.
- **Jobs.** BullMQ on Redis, with retries. The worker restores the company before each job runs.
- **PDF and print.** `puppeteer-core` renders HTML to PDF with a Chromium binary set in `PDF_CHROME_PATH`.
- **Audit log read.** `GET /audit?entityType=&entityId=`, company-scoped, needs core read.
- **Reusable components.** Data table with search, checkbox group, permission matrix, link field, print preview, attachments panel, and audit history.

## Deviations and carry-overs

- **No row-level security.** The project chose company_id scoping without RLS. Isolation is enforced in the app
  layer. The raw-query test (`test/isolation.e2e-spec.ts`) checks every company-owned table: `companyId` is NOT NULL, an
  index leads with it, company B's activity lands only under B, and a raw query scoped to A returns none of B's rows.
  It cannot catch a future query that forgets the filter. Adding RLS as a backstop is proposed and awaiting the user
  (`docs/PLAN.md` Open questions, item 4).
- **Redis keys are per company.** Every job lives under `erp:company:<id>:jobs:*` (one queue per company, a worker
  per company with queued work). `test/jobs.e2e-spec.ts` checks the prefixes and that no job key sits outside one.
- **Carry-over: Cloudinary not verified live.** The keys in `.env` are blank. The client is tested with stubbed HTTP.
  Add the keys and upload one file to confirm, including the delivery-URL signature.
- **Carry-over: delivery URLs do not expire.** Short-lived URLs need Cloudinary auth tokens. Deleting a file revokes its URL.
- **Document handlers live in the documents module** (Journal Entry, Stock Entry) until `accounts` and `stock` own them.
- **puppeteer-core is pinned to 22** (CommonJS). Version 25 is ESM only.

## Gate status

- `pnpm check` passes in `morep-nest` and `morep-vue`.
- API: 67 tests in 13 suites pass, covering every scenario, roles, documents over HTTP (list, save, submit, cancel,
  amend, print), files, per-company jobs, audit, and company isolation through the API and raw queries.
- Web: 28 unit tests and 8 Playwright flows pass: register, verification, sign-in and sign-out, the desk redirect,
  inviting a user, creating a role, a user without setup access, and a journal entry from create to submit.
- Migrations: all 5 run on an empty database, and `migration:generate` reports no changes.

Status: **Done. Closed on 2026-11-10 at the user's request**, with the carry-overs above.
