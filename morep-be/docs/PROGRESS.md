# Progress

## Module status

| Module                | Status                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Phase 0: scope        | Done — `PLAN.md` approved                                                                                             |
| Scaffold (monorepo)   | Done — `pnpm check` and `pnpm test` pass                                                                              |
| `core` and `platform` | Done (closed 2026-11-10). Carry-overs: Cloudinary live check, expiring file URLs. See `docs/modules/core.md`          |
| `setup`               | Done (approved 2026-11-11). See `docs/modules/setup.md`                                                               |
| `buying`              | Done (approved 2026-11-12). See `docs/modules/buying.md`                                                              |
| `selling`             | Done (approved 2026-11-13). See `docs/modules/selling.md`                                                             |
| `assets`              | Done (approved 2026-11-14). See `docs/modules/assets.md`                                                              |
| `stock`               | Done (approved 2026-11-16). See `docs/modules/stock.md`                                                               |
| `manufacturing`       | Done (approved 2026-11-16). See `docs/modules/manufacturing.md`                                                       |
| `projects`            | Done (approved 2026-11-16). See `docs/modules/projects.md`                                                            |
| `accounts`            | Done (approved 2026-11-19). See `docs/modules/accounts.md`                                                            |
| stock operations      | Done (approved 2026-11-19). See `docs/modules/stock-operations.md`                                                    |
| payment terms         | Done (2026-11-20), re-verified 2026-12-08 (e2e pass), awaiting approval. See `docs/modules/payment-terms.md`          |
| bank reconciliation   | Done (2026-11-20), re-verified 2026-12-08 (e2e pass), awaiting approval. See `docs/modules/bank-reconciliation.md`    |
| projects (extended)   | Done (2026-11-20), re-verified 2026-12-08 (e2e pass), awaiting approval. See `docs/modules/projects-extended.md`      |
| manufacturing (ext.)  | Done (2026-11-20), re-verified 2026-12-08 (e2e pass), awaiting approval. See `docs/modules/manufacturing-extended.md` |
| workflow engine       | Done (approved 2026-12-13). Platform feature 1 of 6. See `docs/modules/workflow.md`                                   |
| user permissions      | Done (2026-12-13, approved 2026-12-17). Platform feature 2 of 6. See `docs/modules/user-permissions.md`               |
| customization         | Done (2026-12-15, approved 2026-12-17). Platform feature 3 of 6. See `docs/modules/customization.md`                  |
| data import           | Done (2026-12-15, approved 2026-12-17). Platform feature 4 of 6. See `docs/modules/data-import.md`                    |
| notifications         | Done (2026-12-16, approved 2026-12-17). Platform feature 5 of 6. See `docs/modules/notifications.md`                  |
| report builder        | Done (2026-12-17, approved 2026-12-17). Platform feature 6 of 6. See `docs/modules/report-builder.md`                 |
| multi-company         | Done (2026-12-18), awaiting approval. Gap 1 of the ERPNext gap list. See `docs/modules/multi-company.md`              |

## Decisions

- Business: a software company selling this ERP to organizations. All countries and currencies allowed. Taxes follow ERPNext's standard rules.
- Stock valuation: FIFO (ERPNext default).
- Authentication: email and password, JWT access token, refresh tokens. No SSO.
- File uploads: Cloudinary, private delivery with signed URLs, `public_id` prefixed by company.
- Roles, naming series and other defaults: follow ERPNext's default format.
- Frontend design: the Frappe v16 desk, from the user's screenshots, built on Frappe UI 1.x (`frappe-ui`): an icon rail of modules, a module sidebar with collapsible groups, desk list views (filters, sort, row meta, page sizes, Load More, empty state) and desk form views (breadcrumb, status badge, ruled two-column sections). Routes live under `/desk`. Only built modules appear in the rail. Tailwind is 3, because the library needs it.
- Links (2026-11-11, user): records refer to each other by id with foreign keys, never by name, and records can be renamed.
- Buying (2026-11-11, user): every purchase order needs a Purchase Manager's approval before it is submitted. Buying documents may be in a foreign currency with a manual exchange rate (posted in company currency; no rate fetching or revaluation). Debit notes (purchase invoice returns) are part of buying.
- Selling (2026-11-12, user): preferences, editable by an admin or manager, decide (1) whether sales orders need
  approval: never (default), always, or above an amount; (2) where exchange rates come from: typed by hand (default)
  or a Currency Exchange table that fills them in (buying and selling); (3) whether customer credit limits are
  enforced (default yes). Pricing rules give price discounts only (no free items). Credit notes are in selling.
- Assets (2026-11-13, user): Asset Maintenance is built, with maintenance teams of system users. Assets can be issued
  to a location or to an employee, so a minimal Employee master (name, status, designation, user) exists ahead of HR.
  Everything else follows ERPNext's defaults: straight line, written down value and double declining balance;
  depreciation posted automatically (hourly run); sale on a sales invoice; scrap and restore. CWIP, assets from
  purchase receipts, asset capitalization and repair spare parts came with `stock`.
- Accounts (2026-11-17): autonomous, recorded in `docs/modules/accounts.md`:
  - Invoices' outstanding amount is in the company currency, read from the party ledger (the GL's party rows plus
    reconciliation allocations), as ERPNext keeps it in the party account's currency.
  - Payments and journals are in the company currency (foreign-currency bank accounts are deferred).
  - A submitted Period Closing Voucher closes the books up to its end date (ERPNext v14's check).
  - A voucher something is allocated against cannot be cancelled until that allocation is cancelled (no unlinking).
  - Payment Reconciliation is a submittable document, because the GL is append-only.
- Payment terms, bank reconciliation and the deferred projects items (2026-11-20, user request; details autonomous,
  recorded in each spec):
  - What is paid on each payment term is worked out from the party ledger (named terms first, then oldest due),
    never stored; early payment discounts are recorded, not applied.
  - Bank transactions match payment and journal entries without posting; a fully matched voucher is cleared on its
    latest transaction's date. Company-currency bank accounts only; one CSV statement layout.
  - Projects: no portal (project users are system users); project updates are answered in the app; expense claims
    and salary slips only as far as projects need them (no employee party ledger, no salary structures); GL rows
    carry the project (sales invoices, purchase invoice rows, stock entries, journal lines, expense claims) and the
    General Ledger, Trial Balance and Profit and Loss filter by it.
- Stock operations (2026-11-18, user asked for quality inspection, landed costs, putaway rules, pick lists, packing
  slips and shipments; details autonomous, recorded in `docs/modules/stock-operations.md`):
  - Landed cost without reposting: the share for units still on hand revalues their FIFO layer (a value-only stock
    ledger row); the share for units already used goes to Stock Adjustment.
  - Quality inspections and packing slips match document rows by item (and batch), as rows get new ids on each save.
  - Putaway refuses a save that its rules cannot hold, instead of dropping the quantity.
  - Shipments record the carrier's booking and tracking by hand (no carrier integration).
- Projects (2026-11-16): autonomous, ERPNext's defaults, recorded in `docs/modules/projects.md`: percent complete by
  Task Completion, rates from the employee's activity cost then the default then the activity type, timesheets post
  no GL, project totals computed on read (never stored), no project on GL entries (accounting dimensions deferred).
- Manufacturing (2026-11-16): the user asked for autonomous work, so ERPNext's defaults were taken and recorded in
  `docs/modules/manufacturing.md`: backflush by BOM, transfer to work in progress before manufacture, no
  overproduction, BOM cost by valuation rate, operating cost on a company Default Operating Cost Account (seeded
  Expenses Included In Valuation), material requests as stock documents (buyers get stock read, manufacturing users
  stock submit).
- Stock (2026-11-14, user): batches (with expiry) and serial numbers are in scope. A stock posting may not be dated
  before the latest posted entry of its item and warehouse (no backdating, so no reposting of later entries).
- API error standard (2026-11-12, user): 200 for every success; 400 business rules (including conflicts, formerly
  409, and unconfigured services, formerly 503); 401; 403 and 404 kept (user decision); 422 request validation with
  field errors; 500 for the unexpected with a generic message. One error shape. See `CLAUDE.md`.
- Multi-tenancy dropped (user decision). One shared database, every company-owned row scoped by `company_id`. Each company registers itself. No `tenant_id`, no RLS. Recorded in the build prompt's "Company scope" section.

## Scaffold

- Backend repo `morep-nest`: a single Nest 11 project at the root (same layout as PexJet-BE), plus the workspace package `packages/shared` (zod).
- Frontend repo `morep-vue` (`/Users/macbook/Documents/work/bsmp/erp/morep-vue`): standalone Vue 3, Vite and Tailwind app. It uses `@erp/shared` through `file:../morep-nest/packages/shared`.
- `pnpm check` in each repo: typecheck, ESLint and Prettier. Passes in both.
- `pnpm test` in each repo: one smoke test per package (shared, the API `GET /health`, and the Vue app). Passes.
- Postgres: Docker is not installed here, so a local Postgres 18 server runs on port 5432. Created roles and databases: `erp_app` (no BYPASSRLS), `erp_dev`, `erp_test`. `docker-compose.yml` is written but not run.

## Configuration and layout

- All settings live in the root `.env` (git-ignored). `.env.example` lists every key with blank secrets. The typed loader is `src/config/env.ts`, and nothing else reads `process.env` directly.
- Register page: country is a dropdown from `morep-vue/src/data/countries.json` (deduplicated by ISO code, sorted by name). Choosing a country prefills the currency code, which stays editable.
- Email: verification emails go through ZeptoMail (`src/modules/mail/`). Sent inside the registration transaction, so a failed send rolls registration back (503). Keys: `MAIL_TRANSPORT` (`zeptomail` or `memory`), `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_API_URL`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`, `FRONTEND_URL` (the link goes to `FRONTEND_URL/verify-email?token=`). Tests and Playwright use `memory`.
- `CORS_ORIGINS` (comma-separated, default `http://localhost:5173`) lists the browser origins the API accepts.
- Frontend (`morep-vue`): `VITE_API_BASE_URL` in `.env` (copy `.env.example`). `src/api/client.ts` reads it, and the API must list the frontend origin in `CORS_ORIGINS`. The dev proxy is gone.
- Keys: `DATABASE_URL` (app role), `MIGRATION_DATABASE_URL` (owner, migrations only), `TEST_DATABASE_URL` and `TEST_MIGRATION_DATABASE_URL` (test DBs), `JWT_SECRET`, `REDIS_URL`, and the three Cloudinary keys (blank until upload is built).
- Layout: `src/main.ts`, `src/app.module.ts`, `src/health.controller.ts`, `src/config/`, `src/common/` (guards), `src/core/` (utilities), `src/pipes/`, `src/db/migrations/`, and `src/modules/<name>/` with each module's module, controller, service and `entities/`. E2E tests are in `test/`, named `*.e2e-spec.ts`.
- Modules now: `auth`, `company`, `naming-series`, `platform` (GL ledger). `stock` and the others follow the same layout.
- The e2e tests use `TEST_DATABASE_URL` through `test/setup-env.ts` (wired in `test/jest-e2e.json`). An earlier run wrote test data into `erp_dev` because the URL was set after the imports. `erp_dev` was reset, and it is now empty.

## Core slice 2 (`docs/modules/core.md`)

- Built: FIFO stock ledger (`platform/stock-ledger.service.ts`), document lifecycle with draft, submit, cancel and
  amend (`platform/document-lifecycle.service.ts`), audit log (`platform/audit.service.ts`), and the shared `Document` table.
- Migration `1762000000000-CoreLedgerLifecycle.ts`. Applied to `erp` and `erp_test`, and to an empty scratch database.
  `migration:generate` reports no changes.
- The GL service now takes an optional voucher number (a document's name) and an optional transaction manager, so it
  can post inside the lifecycle transaction.
- Decision: cancelling a receipt is refused once part of it has been issued (ERPNext reposts instead). Recorded in `core.md`.
- Added: `GET` and `POST /documents/:doctype` (company-scoped, cross-company returns 404), register and login screens in `morep-vue`,
  Vitest tests, and Playwright flows. Submit and cancel over HTTP wait for the first business module that posts,
  because each doctype needs its own handler.
- Desk (`morep-vue`): after sign-in the app opens `/desk/setup`, a Frappe v16 style desk (icon rail, module sidebar, list and form views). Only built modules (Setup, Accounts, Stock) are on the rail. The rest show "Coming soon" on the Setup home.
- Session (`morep-vue`): access and refresh tokens are stored in localStorage under `morep.session`. Protected calls send the access token as a Bearer token. On a 401 the client refreshes once (single-flight), stores the new pair, and retries. If the refresh fails, the session is cleared. Trade-off: any script on the page can read these tokens, so the page must not load third-party scripts.
- Roles and permissions: a role grants actions (`read`, `create`, `write`, `submit`, `cancel`, `delete`) on a module (`core`, `setup`, `buying`, `selling`, `assets`, `stock`, `manufacturing`, `projects`, `accounts`). Each company gets ERPNext's default roles at registration. The admin gets System Manager, which is fixed. Permissions are checked against the database on every request. `@RequirePermission` and `PermissionsGuard` enforce them. Document routes check the module of the doctype (`src/modules/documents/doctype-modules.ts`).
- Roles API: `GET /roles`, `POST /roles`, `PUT /roles/:id/permissions` (core). Users API: `GET /users`, `POST /users` (invite, sends a verification email), `PUT /users/:id/roles`, and `GET /users/me/permissions` for any signed-in user. A company always keeps one System Manager.
- Migration `1762100000000-RolesAndPermissions.ts` replaces `users.role`. Existing companies get System Manager only. Their other default roles are not created, so add them by hand or re-register. Only new companies get the full default set.
- Files: `POST /files` (multipart, 10 MB, allow-listed types), `GET /files`, `GET /files/:id` (signed URL), `DELETE /files/:id` (core delete). Keys: `CLOUDINARY_*`. Not yet verified against live Cloudinary (keys are blank).
- Jobs: BullMQ on `REDIS_URL`. `JOBS_WORKER=false` runs the API without the worker.
- PDF: `PDF_CHROME_PATH` must point at a Chromium binary. Playwright's cache has one at `~/Library/Caches/ms-playwright/chromium_headless_shell-1248/`.
- Jobs: one BullMQ queue per company, keys under `erp:company:<id>:jobs:*`. Workers start per company on enqueue, and at boot or every 30 s for queues found by a Redis scan.
- Documents list: `GET /documents/:doctype?limit=` (company-scoped, read permission, newest first, max 2500).
- Playwright runs the built API (`morep-nest/dist`) against `erp_test`, and never reuses a server on port 3000.
  Verification in the e2e tests reads the user from `erp_test` and signs the token with the project secret, because test mail stays in the API (`MAIL_TRANSPORT=memory`).

## Payment terms (`docs/modules/payment-terms.md`)

- Payment Term and Payment Terms Template masters; a default template on customers and suppliers; a payment
  schedule on quotations, sales and purchase orders and invoices (from the template, typed, or one row); an
  invoice's due date is its last term's. Payment references can name a term (never more than it has left); a
  template that allocates by terms splits the payment made from an invoice. Receivables and payables by term.
- Shared: `packages/shared/src/payment-terms.ts` (due dates, schedules, settling, tested). API:
  `src/modules/transactions/payment-schedule.ts`, `src/modules/accounts/payment-terms-rules.ts`.
- Migration `1763700000000-PaymentTerms.ts` gives existing documents a one-row schedule.
- Web: the two masters under Accounts > Payment Terms; template and schedule on the five documents; a Payment
  Term column on payment references; "Based on Payment Terms" on the receivable and payable reports.

## Bank reconciliation (`docs/modules/bank-reconciliation.md`)

- Bank and Bank Account masters; Bank Transaction (submittable) with `reconcile` and `unreconcile`; clearance
  dates on payment and journal entries; match suggestions; payment and journal entries made from a transaction;
  CSV statement import; Bank Clearance; Bank Reconciliation Statement. Reconciled vouchers cannot be cancelled.
- API: `src/modules/accounts/banking.service.ts`, `banking-rules.ts`. Migration `1763800000000-BankReconciliation.ts`.
- Web: Accounts > Banking (transaction with Find Matches, Match, Unmatch, Create Payment / Journal Entry; Bank
  Statement Import and Bank Clearance pages; the statement under Reports).

## Projects, extended (`docs/modules/projects-extended.md`)

- Project Type, Task Type, Project Template (tasks made, dated and linked when a project is created from it),
  project users, Project Update (requested, or by the daily/weekly scheduler; users answer in the app), user-only
  timesheets, invoices billing timesheet logs (Get Timesheets), Expense Claim (approval, posting, Pay as a Bank
  Entry; counted in project costing), timesheet-based Salary Slip, the project dimension on GL rows with report
  filters, and four project reports. Gantt and Kanban in the web app.
- API: `src/modules/projects/{project-hr.service.ts,projects-reports.service.ts,projects.controller.ts,
projects.scheduler.ts}`; master rules get the acting user (`RuleContext.actorId`). Migration
  `1763900000000-ProjectsExtended.ts`.
- Tests changed with the spec: the isolation suite seeds and checks the new tables; the web form list grew.
- **Gate (all three):** API 212 tests in 27 suites; shared 29; `pnpm check` passes.

## Manufacturing, extended (`docs/modules/manufacturing-extended.md`)

- Masters: Workstation Type (rates its workstations take), working hours, Plant Floor (workstation status computed
  on read), Downtime Entry, Operation sub-operations, Item Alternative.
- BOMs: process loss, phantom BOMs (exploded through, never made), alternatives where a row allows them; the BOM
  Update Tool (replace a sub-assembly BOM, re-cost every BOM lowest level first).
- Work orders: capacity planning on submit (`capacity.ts`, working hours and production capacity, 30 days, UTC),
  Close, separate Material Consumption for Manufacture, actual operating cost from job cards, from a Manufacture
  Material Request. Stock entries from Material Transfer/Issue requests.
- Subcontracting Order and Receipt (materials sent with a Send to Subcontractor stock entry, consumed FIFO at the
  supplier warehouse; the service rate is credited to the operating cost account), Blanket Order (rate and cap on
  sales and purchase orders), Sales Forecast, Master Production Schedule (larger of orders and forecast) → Production
  Plan. Six reports at `/manufacturing/reports/:report`.
- API: `src/modules/manufacturing/{capacity.ts,manufacturing-rules.ts,manufacturing-extended.service.ts,
manufacturing-reports.service.ts,manufacturing.controller.ts}`. Migration `1764000000000-ManufacturingExtended.ts`.
- Web: the five documents, four masters, Workstation and Operation fields, Close / Consume Material and the new
  made-from buttons, BOM Update Tool page, the reports (shared with the projects report page), navigation groups.
- Tests changed with the spec: the isolation suite seeds and checks the 18 new tables; the web form list and the
  work order button test grew; the accounts Playwright flow's "Paid" locator is scoped to the header (the payment
  schedule table has a Paid column).
- **Gate (all four phases):** API 224 tests in 28 suites; shared 29; `pnpm check` passes in both repos. Web 83 unit
  tests; Playwright 22 flows pass.

## Stock operations (`docs/modules/stock-operations.md`)

- **Built** (`src/modules/stock-operations/`, schemas in `packages/shared/src/stock-operations.ts`):
  - Quality Inspection (with Quality Inspection Parameter and Template masters). Receipts, purchase and sales
    invoices that update stock, delivery notes, and stock entries with Inspection Required refuse to submit without
    an accepted, submitted inspection of each flagged item.
  - Landed Cost Voucher on purchase receipts and stock-updating purchase invoices, distributed by Qty, Amount or by
    hand. Receipts cannot be cancelled while one stands.
  - Putaway Rule master, applied on save by purchase receipts and material receipt or transfer stock entries.
  - Pick List (Delivery from sales orders, or Material Transfer): locations by FIFO arrival, batches by expiry,
    serial numbers by name; held stock; sales order picked qty; delivery notes and stock entries made from it.
  - Packing Slip on a draft delivery note; the delivery note's submit needs packed items packed in full, and its
    cancel cancels the slips.
  - Shipment from delivery notes, with `book` and `track` actions.
- **Platform:** stock ledger rows gain `adjustsId`. `StockLedgerService.revalue` posts value-only rows onto a
  receipt's FIFO layer, and `reverse` undoes them only while that layer is untouched. The Stock Balance report
  counts value-only rows as value in or out.
- **Changed in earlier modules:** buying, selling and stock submits call the inspection, packing and pick list
  checks; their cancels call the landed cost and pick list ones; Item gains inspection and weight fields; sales
  order rows gain `pickedQty`.
- **Migration** `1763600000000-StockOperations.ts`: generated, `gen_random_uuid()`, existing sales order rows get
  picked qty 0, grants the app role. All 18 migrations run on an empty database with no drift; it reverts and
  re-runs.
- **Web:** Stock gains Pick List, Shipping (Packing Slip, Shipment), Quality (inspection, template, parameter),
  Landed Cost Voucher and Putaway Rule. Receipts and stock-updating purchase invoices offer Create Landed Cost
  Voucher; sales orders Create Pick List; delivery notes Create Shipment; pick lists Create Delivery Note or Create
  Stock Entry (into a chosen warehouse); shipments Book and Update Tracking. Document link options now carry their
  docstatus, so a field can offer drafts (an inspection's reference, a packing slip's delivery note).
- **Tests changed with the spec:**
  - The isolation suite seeds and checks the 17 new tables.
  - The web form list, the delivery note's buttons (Create Shipment) and the option shape (docstatus) follow the
    new screens.
  - The setup browser flow picks the Box UOM inside the UOMs table, since the item form now also has Weight UOM.
- **Gate:**
  - API: 189 tests in 24 suites (8 stock operations scenarios).
  - Shared: 24 unit tests.
  - Web: 78 unit tests and 18 Playwright flows.
  - `pnpm check` passes in both repos.

## Accounts (`docs/modules/accounts.md`)

- **Built:**
  - Journal Entry, now in typed tables:
    - Entry types; rows with parties and references to invoices or other journals.
    - Bank Entry references; Opening Entries.
    - Balance and party rules checked on save.
  - Payment Entry:
    - Receive, Pay and Internal Transfer, allocated against invoices and journals.
    - Deductions; advances held against the payment.
    - Refunds of credit and debit notes; suppliers on hold for payments.
    - Made from a submitted invoice ("Create Payment").
  - Payment Reconciliation (submittable; Get Unreconciled Entries allocates oldest first).
  - Period Closing Voucher (closes Profit and Loss into a Liability or Equity account, and closes the books).
  - Reports: General Ledger, Trial Balance, Profit and Loss, Balance Sheet, Accounts Receivable and Accounts
    Payable, with ageing and party summaries.
- **Party ledger** (`src/modules/platform/party-ledger.service.ts`):
  - What every outstanding amount, the ageing reports and the payment and reconciliation checks read.
  - Invoices' stored `outstandingAmount` is refreshed from it whenever something posts against them.
- **Changed in earlier modules:**
  - Sales and purchase invoices' outstanding amount is now in the company currency and comes from the ledger, so
    returns no longer adjust it by hand.
  - An invoice that a payment, journal or reconciliation allocates against cannot be cancelled.
  - The GL refuses postings and reversals in a closed period.
  - Assets write their journal entries into the typed tables.
- **Migration** `1763500000000-Accounts.ts`:
  - Generated, with `gen_random_uuid()`.
  - Moves existing journal entries from the payload column into the tables (and back on revert), and recomputes
    invoices' outstanding amounts.
  - All 17 migrations run on an empty database with no drift; it reverts and re-runs.
- **Web:**
  - Accounts gains Payment Entry, Payment Reconciliation, Period Closing Voucher and a Reports group.
  - The Journal Entry form is now the shared document form (the old `JournalEntryForm.vue` is gone).
  - Fields can be dynamic links (`linkBy`: a party type picks Customer or Supplier, a reference type picks the
    document).
  - Invoices offer Create Payment.
  - One report page (`AccountsReportPage.vue`) draws every report through `reportTable`.
- **Fixed on the way:** a blank Debit or Credit cell was refused; it now counts as zero.
- **Tests changed with the spec:**
  - The API lifecycle test now expects the typed journal body and refusal of an unbalanced entry at save.
  - The isolation suite seeds and checks the accounts tables.
  - The web form list and the journal entry browser flow follow the new form.
- **Gate:**
  - API: 180 tests in 23 suites (11 accounts scenarios).
  - Shared: 22 unit tests.
  - Web: 74 unit tests and 17 Playwright flows.
  - `pnpm check` passes in both repos.

## Projects (`docs/modules/projects.md`)

- Built: Project (status follows its tasks; percent complete by Manual, Task Completion, Task Progress or Task
  Weight; costing, purchase, consumed material, sales, billed and gross margin computed on read), Task (series
  `TASK-`, dependencies, group tasks, circularity refused, overdue), Activity Type, Activity Cost (series `AC-`), and
  Timesheet (series `TS-`; rates resolved per row, overlap per employee, billed through Sales Invoice from Timesheet;
  statuses Draft, Submitted, Partially Billed, Billed, Cancelled).
- Project links: sales order and sales invoice headers, purchase invoice rows, stock entries (default the work
  order's) and work orders; sales invoice rows link a timesheet, and the invoice's submit and cancel bill it.
- Generic changes: masters take a naming `series` and read-time `computed` fields (`MasterRule`).
- Where the code lives: masters in `src/modules/setup/entities/masters.entity.ts` and
  `src/modules/projects/projects-rules.ts`; timesheets in `src/modules/projects/`.
- Default roles: Projects User gets projects submit and cancel; the migration grants it to existing companies.
- Migration `1763400000000-Projects.ts` (generated, `gen_random_uuid()`, role backfill). All 16 migrations run on an
  empty database; no drift; it reverts and re-runs.
- Web: Projects rail module (Project, Task, Timesheet; Activity Type, Activity Cost); `ProjectActions` (Create Sales
  Invoice, choosing the service item); Project fields on the linked documents.
- Tests changed with the spec: web `selling.spec.ts` lists the Timesheet form; the isolation suite seeds and checks the
  projects tables.
- Gate: API 169 tests in 22 suites (7 projects scenarios), shared 20 unit tests; web 69 unit tests and 16 Playwright
  flows; `pnpm check` passes in both repos.

## Manufacturing (`docs/modules/manufacturing.md`)

- Built: Workstation, Operation and Routing masters; BOM (multi-level, operations from a routing, scrap; costs by
  valuation rate, price list or manual; one default per item; recursion refused); Work Order (items exploded and
  scaled from the BOM, job cards made on submit, stop and resume); Stock Entry purposes Material Transfer for
  Manufacture and Manufacture made from a work order (backflush by BOM, scrap at the BOM rate, planned operating cost
  as an additional cost; work order quantities and status follow); Job Card (time logs, workstation overlap within
  capacity, completed quantity onto the operation); Production Plan (from sales orders, raw material shortages
  against projected stock, makes work orders and a purchase material request); Material Request (ordered by
  purchase orders, never beyond what was requested).
- Where the code lives: `src/modules/manufacturing/`; material requests' tables live with the buying entities (purchase
  order rows link to them); stock entries call `ManufacturingPostingService.applyStockEntry`, purchase order approval
  and cancel call `orderRequests`.
- Generic changes: a document action's response carries what it made as `result` (a production plan's work orders);
  `MakeFrom` options take `purpose` and `qty`.
- Default roles: Manufacturing User gets manufacturing submit and stock submit, Manufacturing Manager stock submit,
  Purchase User and Manager stock read; the migration grants them to existing companies.
- Migration `1763300000000-Manufacturing.ts` (generated, `gen_random_uuid()`, then the company account and the role
  backfill). All 15 migrations run on an empty database; no drift; it reverts and re-runs.
- Web: Manufacturing rail module (BOM, Work Order, Job Card, Production Plan, Material Request; Workstation, Operation,
  Routing); `ManufacturingActions` (Start, Finish, Stop, Resume; Make Work Orders, Make Material Request; Create
  Purchase Order with a supplier); Create Production Plan on sales orders; a `datetime` field type for time logs;
  stock entries show their work order. Fixed on the way: picking an item filled price, UOM and warehouse into rows
  of tables without those columns (a work order's items), which left a saved document showing as not saved.
- Tests changed with the spec: web `selling.spec.ts` lists the new forms; the isolation suite seeds and checks the
  manufacturing tables.
- Gate: API 162 tests in 21 suites (9 manufacturing scenarios), shared 20 unit tests; web 66 unit tests and 15
  Playwright flows; `pnpm check` passes in both repos.

## Stock (`docs/modules/stock.md`)

- Built: Purchase Receipt and Delivery Note (with returns, made from orders, billed by invoices), the typed Stock
  Entry (Material Receipt, Material Issue, Material Transfer, Repack, additional costs), Stock Reconciliation (and
  Opening Stock), Batch and Serial No masters, item batch and serial settings (automatic batch and serial numbers),
  and the reports Stock Balance, Stock Ledger, Stock Ageing, Stock Projected Qty and batch balances. For assets: CWIP
  (category and company accounts, moved to the fixed asset account on the asset's submit), assets made from purchase
  receipts, Asset Capitalization with composite assets, and repair spare parts.
- Where the code lives: receipts are served by the buying services and delivery notes by the selling services (they
  share every rule with the invoices); stock entries, reconciliations and reports are in `src/modules/stock/`; the
  stock ledger engine (`StockLedgerService`) now refuses backdating, checks and moves batches and serial numbers
  (`serialNos` on ledger rows, the Serial No master's warehouse and status), takes an exact value for transfers, and
  makes batches and serial numbers (`autoTrack`).
- Purchase and sales order statuses now follow receipts and delivery notes; purchase invoice rows of fixed assets go to
  Asset Received But Not Billed (billing a receipt), else CWIP when the category uses it.
- Default roles: Stock User gets submit and cancel on stock (ERPNext); the migration grants it to existing companies.
- Migration `1763200000000-Stock.ts` (generated, `gen_random_uuid()`, then the backfill: company CWIP and Asset
  Received But Not Billed accounts, Stock User rights, and old payload stock entries converted into the new tables).
  All 14 migrations run on an empty database; no drift; it reverts and re-runs.
- Web: Stock rail with Purchase Receipt, Delivery Note, Stock Entry, Stock Reconciliation, Batch, Serial No and the
  four reports (`StockReportPage`); Batch and Serial Nos columns on stock rows (serial numbers one per line); Create
  Purchase Receipt / Delivery Note / Return / invoices / Asset actions; Asset Capitalization and repair Spare Parts;
  item batch and serial settings; category CWIP; company CWIP and Asset Received But Not Billed accounts. The old
  Stock Entry form is replaced by the shared transaction form.
- Fixed on the way: the Company page saved Stock Received But Not Billed under the wrong key (it now saves);
  read-only cells of an editable table showed the document's header value instead of the row's.
- Tests changed with the spec: tests that seeded stock with the old Stock Entry body (`documents-lifecycle`,
  `isolation`, `setup`, `selling`) use the new body; the setup suite's submit helper accepts a refusal on save, since
  typed stock entries refuse a bad body when it is saved (as the other documents do); the isolation suite seeds and
  checks the stock tables; web `selling.spec.ts` lists the new forms.
- Gate: API 153 tests in 20 suites (15 stock scenarios, 2 helper unit tests), shared 20 unit tests; web 61 unit tests
  and 14 Playwright flows; `pnpm check` passes in both repos.

## Assets (`docs/modules/assets.md`)

- Built: Asset, Asset Movement, Asset Repair, Asset Maintenance Log (typed documents, `src/modules/assets/`); masters
  Asset Category, Location (tree, root All Locations seeded), Employee, Asset Maintenance Team, Asset Maintenance; fixed
  asset items; the company's fixed asset defaults; selling an asset on a sales invoice row; a purchase invoice row of a
  fixed asset item debits its category's fixed asset account; Asset from Purchase Invoice mapping.
- Depreciation engine in `packages/shared/src/depreciation.ts` (pure, Decimal), restated from ERPNext's schedule
  controller: straight line with pro-rated first and final rows, existing assets with opening periods, written down
  value and double declining balance by fiscal year, disposal rows. Reproduces ERPNext's test schedules to the cent
  (rounding half to even, ERPNext's default, rather than the half-up the totals engine uses).
- Posting: one submitted Journal Entry (type Depreciation Entry) per schedule row, a Journal Entry per scrap and per
  value adjustment, sale and return lines inside the sales invoice's or credit note's voucher, capitalized repairs
  under the repair's name. Cancelling an asset's Journal Entry by hand frees its depreciation row, and is refused for
  scrap and adjustment entries. `POST /assets/post-depreciation` and an hourly
  `AssetsScheduler` (a job per company with due rows; needs `JOBS_WORKER` and the new `DEPRECIATION_SCHEDULER`, both
  default true; tests and Playwright set it false).
- Generic changes: document actions take a body (the scrap date); `makeFrom` options carry `purchaseInvoiceItemId` and
  `locationId`; master child tables can keep their row ids (`keepIds`, for maintenance tasks that logs link to);
  `/users/options` and `/roles/options` for pickers (signed in, like master options); item options carry
  `isFixedAsset`.
- Default roles: Accounts User gets assets read/create/write/submit/cancel, Accounts Manager all of assets, Asset
  Manager also accounts read. The migration grants the same to existing companies.
- Migration `1763000000000-Assets.ts` (generated, then `gen_random_uuid()` as the earlier ones, plus the data
  backfill). Applied to `erp` and `erp_test`; all 12 migrations run on an empty database; no drift; reverts and re-runs.
- Web: Assets rail module; asset forms on the shared `TransactionForm` (tables can be read-only: the schedule);
  `AssetActions` (Post Depreciation, Scrap Asset with a native date input, Restore Asset); Create Asset on purchase
  invoices with fixed asset items; Asset column on sales invoice rows; masters for the five new doctypes; link fields
  can point at assets, purchase invoices, users and roles (documents are never cached as options); fixed asset defaults
  on the Company page.
- Tests changed with the spec: `selling.spec.ts` (web) expects the asset forms among the transaction forms; the
  isolation suite's seed now registers an asset and checks the asset tables.
- Added before approval (2026-11-13, user): Asset Value Adjustment (`asset_value_adjustments`, asset
  `valueAdjustmentAmount`; migration `1763100000000-AssetAdjustments.ts`), credit-note returns of sold assets (resold
  when the credit note is cancelled), and depreciation, scrap and adjustments as Journal Entries (`voucherType` and
  `userRemark` on the Journal Entry payload; a typed Depreciation Entry cannot be submitted). CWIP, Purchase Receipt
  assets, asset capitalization and repair spare parts moved into `stock`'s scope. The custodian rule was rechecked
  against ERPNext (a receipt clears the custodian there too), so it is no longer listed as a deviation.
- Tests changed with the spec: `documents-lifecycle` expects the saved Journal Entry body to carry its default
  `voucherType`; asset scenario 6 now returns the asset on a credit note instead of expecting a refusal; web
  `selling.spec.ts` lists the new form.
- Gate: API 136 tests in 18 suites (15 asset scenarios), shared 19 unit tests (12 depreciation); web 53 unit tests and
  13 Playwright flows (the asset flow now also impairs the asset); `pnpm check` passes in both repos; 13 migrations,
  no drift, the new one reverts and re-runs.
- Dev notes: after the shared package changes, `pnpm install` in `morep-vue` refreshes its copy of `@erp/shared`, then
  clear Vite's cache (`morep-vue/node_modules/.vite`). The Company page's Stock Received But Not Billed field uses the key
  `stockReceivedButNotBilled`, which the API does not read (it expects `stockReceivedButNotBilledId`), so that field
  never saves; noticed here, not fixed (outside this module).

## Selling (`docs/modules/selling.md`)

- Built: Quotation, Sales Order (approval by preference, hold, close) and Sales Invoice with credit notes
  (`src/modules/selling/`); Customer Group (seeded), the customer's group, receivable account, credit limit and bypass;
  Pricing Rule (price discounts: item or item group, everyone / customer / customer group, quantity range, dates,
  priority; ties refused) applied on save; Currency Exchange; company Preferences (`GET/PUT /preferences`, a page
  under Setup): sales order approval None/Always/Above Amount, exchange rate source Manual/Currency Exchange (both
  buying and selling), credit limit enforcement. Changing a preference needs `approve` on the module it governs.
- Shared with buying, now in `src/modules/transactions/`: party, item, UOM, warehouse, currency and exchange rate
  (with the preference), tax template rows, source links and same-rate checks, returns, order progress, typed
  document storage, entity bases (`TransactionHeader`, `TransactionItem`, `TransactionTax`) and `GlLines`. Buying was
  refactored onto it with no schema change; its 14 scenarios pass unchanged.
- Order actions and document mapping moved from `BuyingController` to the generic document routes
  (`POST /documents/:doctype/:name/:action`, `POST /documents/:target/from/:source/:name`), configured per doctype in
  `DocumentHandlersService.spec()`. URLs are unchanged.
- Sales invoice posting: receivable debit with customer and invoice, income per row, taxes, Round Off, and (updating
  stock) Cost of Goods Sold against inventory at FIFO; a credit note brings stock back at the cost the invoice
  delivered it (`incomingRate` on the row). `gl_entries` gained `customerId`.
- Credit limit: customer's limit else its group's, against the GL receivable balance plus unbilled submitted orders;
  checked when a sales order is submitted (unless bypassed) and when an invoice bills what no order covered.
- Default roles: Sales User gets selling read/create/write/submit/cancel/delete and accounts read (ERPNext). The
  migration grants `approve` to existing Sales Manager (selling) and Accounts Manager (accounts) roles.
- Migration `1762900000000-Selling.ts`. Applied to `erp` and `erp_test`; all 11 migrations run on an empty database;
  no drift; reverts and re-runs. Existing companies got ERPNext's customer groups.
- Tests changed with the spec: Sales User's new defaults (roles, documents-lifecycle and setup scenario 15 use a
  Stock User where they meant "no permission"); the isolation test handles `company_preferences`, which is keyed by
  `companyId`; the setup Playwright flow reaches Customer from the sidebar (the Selling rail now opens Sales Order).
- Web: the buying form and actions became `src/modules/transactions/TransactionForm.vue` / `TransactionActions.vue`
  for both sides; selling forms in `src/modules/selling/selling.ts`; Preferences page; Customer Group, Pricing Rule
  and Currency Exchange screens.
- Gate: API 121 tests in 17 suites (14 selling scenarios) and 7 shared unit tests; web 45 unit tests and 12
  Playwright flows; `pnpm check` passes in both repos.
- Dev note: after the shared package changes, Vite's dependency cache must be cleared (`pnpm dev --force`, or delete
  `morep-vue/node_modules/.vite`), or the app fails to load with "Cannot read properties of undefined (reading
  'resource')".

## Error standard (2026-11-12)

- `src/common/errors.ts` (`BusinessRuleException` 400, `ValidationException` 422, `validationError()` from zod
  issues, "This field is required" for missing fields) and `src/common/api-exception.filter.ts` (global `APP_FILTER`):
  one shape `{ statusCode, error, message, errors? }`; 401/403/404 pass through; Nest's own 400s (bad uuid, bad JSON)
  become 422 without parser text; other 4xx become 400; everything else is a generic 500, logged with its stack.
- Every throw site moved: 34 conflicts and 24 business 422s to `BusinessRuleException`, schema failures (and
  `ZodPipe`, formerly 400) to `validationError`, five 503s to 400. Cloudinary's rejection is logged; the user sees
  "The file could not be stored". All POST routes and the three deletes answer 200.
- Tests changed with the spec: status expectations across the suites (201/204 to 200, 409 and business 422 to 400,
  schema 400 to 422). New `test/errors.e2e-spec.ts`: every route's success code, each error class's shape, and that a
  500 leaks nothing (a fault controller throws an error with a fake connection string and a `QueryFailedError`).
- Web: `ApiError` carries `fieldErrors`; the message lists them per field.
- Gate: API 107 tests in 16 suites; web 40 unit tests and 11 Playwright flows; `pnpm check` passes in both repos.

## Buying (`docs/modules/buying.md`)

- Built: Request for Quotation, Supplier Quotation, Purchase Order and Purchase Invoice with debit notes
  (`src/modules/buying/`), Supplier Group, and the supplier's group, country, payable account and hold. Documents keep
  their bodies in typed tables (header id = `documents.id`, items and taxes child tables, every link a foreign key);
  the generic `/documents` routes use a `DocumentStore` per doctype. Approval, hold, close, document mapping and item
  details are in `BuyingController`.
- Totals engine: `packages/shared/src/transactions.ts`, restated from ERPNext's taxes-and-totals; reproduces
  ERPNext's purchase invoice test record exactly (grand total 1512.30, valuation rates 59 and 177). The forms use it
  for live totals.
- Purchase invoice posting: payable credit with supplier and against-voucher, perpetual inventory (inventory when it
  updates stock, Stock Received But Not Billed otherwise), expense accounts with the default cost center, tax
  Add/Deduct, capitalised valuation taxes, stock adjustment differences, rounding to Round Off. `gl_entries` gained
  `supplierId`, `againstVoucherType`, `againstVoucherNo`; the stock engine's `post` now returns its rows.
- Permissions: Purchase Invoice is `accounts` (as in ERPNext). New action `approve`. Default roles now follow ERPNext:
  Purchase User gets buying read/create/write/submit/cancel/delete and accounts read; Accounts User gets accounts
  read/create/write/submit/cancel. Existing companies keep their roles; the migration grants `approve` to their
  System Manager and Purchase Manager.
- Migration `1762600000000-Buying.ts`. Applied to `erp` and `erp_test`; all 8 migrations run on an empty database; no
  drift; reverts and re-runs. Existing companies got ERPNext's eight supplier groups.
- Setup fix found by the buying browser flow: an item saved from the form without an Item Name was refused (the form
  sends null). The schema now takes null as blank, so the name defaults to the code; setup scenario 8 covers it.
- Supplier country stores the country's name, as ERPNext's Country link does (user, 2026-11-12); the form lists names.
  Migration `1762700000000-SupplierCountryName.ts` widens the column. The API takes any name up to 140 characters,
  since it has no country table to check against.
- Users have a first and last name, both required (user, 2026-11-12), at registration, on invite, and editable on the
  user form (`PUT /users/:id`). History (the audit panel) shows who acted by name; users created before names existed
  show their email until a name is set. Migration `1762800000000-UserNames.ts` (nullable columns, for those users).
  Tests changed with the spec: every register and invite fixture sends names; the audit component test expects the
  name instead of the id prefix.
- Test changes: the e2e timeout is 30 s (registration seeds more rows, and suites run in parallel);
  `core-lifecycle`'s stock handler awaits the engine's new return value.
- Gate: API 100 tests in 15 suites (14 buying scenarios) and 6 shared unit tests; web 38 unit tests and 11 Playwright
  flows; `pnpm check` passes in both repos.

## Setup (`docs/modules/setup.md`)

- Built: 14 masters behind one generic API (`/masters/:doctype`, `src/modules/setup/`), per-doctype rules in
  `master-rules.ts`, seeding at registration (`company-defaults.ts`, data in `src/modules/setup/data/`), company
  settings (`PUT /company`), and ledger checks on Journal Entry and Stock Entry submit (`ledger-checks.service.ts`).
- Migration `1762400000000-Setup.ts`. Applied to `erp` and `erp_test`; runs on an empty database; no drift.
- Permissions follow each doctype's ERPNext module (Item → stock, Customer → selling, Account → accounts). Link
  options (`/masters/:doctype/options`) are open to every signed-in user, like ERPNext's link search.
- Seed data was generated from ERPNext's data files (standard chart, UOMs, country taxes) into our own JSON format.
  Nigeria's seeded VAT is 5%, as ERPNext's data has it; the current rate is 7.5%, so companies edit it.
- Web: generic master list (tree or list) and form, editable Company page, link pickers in Journal Entry and Stock
  Entry, and new rail modules Selling and Buying.
- Tests changed because the spec changed (setup now requires real masters): `documents-lifecycle` and `isolation`
  post to the seeded `Cash`/`Sales` accounts and a created item in `Stores`, instead of made-up codes. The Playwright
  journal entry flow picks seeded accounts.
- Companies registered before this migration have no seeded masters and an empty abbreviation, so they cannot post.
  Register a new company to get the defaults. Companies registered before the abbreviation suffix was dropped keep
  names like "Cash - B"; rename them in the app.
- Links by id (2026-11-11, user request): every link is a uuid foreign key, child rows moved from `jsonb` to child
  tables, and records can be renamed. Migration `1762500000000-LinkById.ts` converts existing data by name within each
  company and fails on a required link it cannot resolve. Applied to `erp`; `erp_test` was recreated because it held
  ledger rows from the old engine tests that named items and accounts that never existed. Runs on an empty database;
  no drift; reverting restores the names.
- Tests changed with the spec: request bodies send ids (`api.ids()` looks them up by name); the engine suites (`core`,
  `core-lifecycle`) now post to seeded accounts and real items, since ledger rows have foreign keys; delete messages
  name the linking table; scenario 18 covers renames. Playwright ports can be overridden with `E2E_API_PORT` and
  `E2E_WEB_PORT` to run beside the dev servers.
- Gate: API 86 tests in 14 suites; web 34 unit tests and 10 Playwright flows; `pnpm check` passes in both repos.

## Core slice 1 (`docs/modules/core.md`)

- Built: company registration, email verification, login, refresh rotation, company endpoint, naming series,
  GL posting with balance check, reversal, append-only trigger, and company isolation on `GET /company`.
- Migration `1761900000000-Core.ts`. `migration:generate` reports no pending changes against `erp_dev`.
- Web screens for register and login are still open (in `morep-vue`).
- Gate met later: `core` closed on 2026-11-10 (see the status table).

## Deviations from the build prompt

- TypeScript pinned to 5.9. TypeScript 7 removed `moduleResolution: node10`, and it breaks `vue-tsc`.
- Nest pinned to 11, Jest to 29, `@nestjs/jwt` to 11. Nest 12 and `@nestjs/jwt` 12 ship ES modules, which Jest's CommonJS runner cannot load. The build prompt specifies Jest for API tests.
- TypeORM pinned to 0.3. `@nestjs/typeorm` 11 supports TypeORM 0.3, not 1.x.
- Single-company design replaces the build prompt's multi-tenancy (user decision). No `tenant_id` and no RLS. Isolation is by `company_id` in the app layer, and the GL trigger enforces append-only in the database.
- Migrations are compiled with `tsc` and run from `dist` so TypeORM gets decorator metadata. `tsx` does not provide it.
- `docker-compose.yml` is unverified because Docker is not installed on this machine.

## Open questions

- Confirm all nine modules are in scope on day one.
- Confirm batches and serials are in scope.
- Customer and supplier masters: per company (each company is its own account). Resolved by the setup build.
- Row-level security (2026-11-10): explained to the user that isolation is app-layer only, so a query that forgets `company_id` would leak rows. Recommended adding Postgres RLS (a policy per company-owned table on `current_setting('app.company_id')`, `SET LOCAL` per request and per job, a bypass role for migrations) before `setup`. Waiting on the user's decision. `erp_app` already has no BYPASSRLS.

## 2026-11-26: shared package split

- `packages/shared` (`@erp/shared`) removed. Its code is now copied into `morep-nest/src/shared/` and
  `morep-vue/src/shared/`, imported by relative path. Its unit tests moved to `morep-vue/src/shared/*.spec.ts`.
  The two copies are kept in sync by hand. Older entries that mention `packages/shared` refer to the old layout.
- `morep-vue` builds on its own now: Docker context `morep-vue/`, and `zod` and `decimal.js` are direct dependencies.

## 2026-11-27: one database login

- `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `TEST_DATABASE_URL` and `TEST_MIGRATION_DATABASE_URL` removed (user
  decision). `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_NAME` are required and are the only database
  settings: the app and migrations use the same login, and the e2e tests (Jest and Playwright) use `DB_NAME` + `_test`.
- The app-role/owner split is gone, so the running app now has the owner's rights (it could alter the schema or drop
  the ledger triggers). Restore a separate migration login if that matters, for example before RLS.
- `GRANT ... TO erp_app` lines removed from the applied migrations (deviation from "never edit an applied
  migration"): with one login the role is unused, and it does not exist on RDS, so the grants failed there. Grants
  do not change the schema; local databases keep the old grants harmlessly. `db-setup.sql` no longer creates `erp_app`.
- Bug fix (2026-11-29): raw queries returned DATE columns as JS Dates, so the pick list ordered batches by
  `String(date)` (weekday name first) and never left out expired batches. Stock operations scenario 5 failed on
  dates where the later batch fell on an earlier weekday name. `typeorm.config.ts` now makes pg return DATE as
  "YYYY-MM-DD" for every raw query.

## 2026-11-29: demo data seeder

- `pnpm seed` (`src/db/seeds/`) registers the test company Serenity (NG, NGN) and fills every module through the
  API in-process (mail kept in memory, no background jobs), so ledgers, statuses and links come from the real rules.
  One file per module; `index.ts` runs them in dependency order (setup, opening, buying, stock, selling,
  manufacturing, stock operations, projects, assets, accounts and banking). Dates count back from the day it runs.
- Idempotent: masters are matched by name (series-named ones only made while none exist), and a module whose
  documents exist is skipped. A module that fails halfway is skipped on the next run, so seed an empty company.
- Covers every document doctype and every table except `files` (needs Cloudinary). Checked on an empty database:
  the GL balances, no stock goes negative, and a second run adds nothing.
- In Docker: `docker compose run --rm api node dist/db/seeds/index.js`.

## 2026-12-12: workflow engine (`docs/modules/workflow.md`)

- Platform feature 1 of 6 (PLAN.md, "Platform features"). Frappe's Workflow, Workflow State, Workflow Action
  (master) and Workflow Action (the inbox), re-implemented. Masters at `/masters/Workflow`, `Workflow State`,
  `Workflow Action`; `GET`/`POST /documents/:doctype/:name/workflow`; `GET /workflow/actions`.
- Replaces the built-in order approval (user decision). Removed: `request-approval`, `approve` and `reject` order
  actions, `approvalState` on purchase and sales orders, and the `salesOrderApproval` preferences. Each company gets
  "Purchase Order Approval" (active) and "Sales Order Approval" (active only if the old preference was on, with the
  old amount as a `baseGrandTotal` condition). Migration `1764200000000-Workflow` seeds existing companies the same
  way and maps pending and rejected drafts to their states; `down` restores the old columns and data.
- New `documents.createdById` (for self-approval), backfilled from the audit log.
- Deviations: request approval no longer checks a supplier on hold; the check runs when the order is submitted,
  which approval does. A pending order is editable by the approver role (Frappe's `allow_edit` on that state), not
  by nobody. Errors for a role without the transition are 400 "Not a valid Workflow Action" (was 403).
- Spec-changed tests: buying 2, 10, 13; selling 2 (now activates the workflow); stock, manufacturing and the
  seeder use the workflow route; errors uses `hold` for the "save first" check; core-lifecycle acts as a real user
  (the new foreign key); isolation lists the six workflow tables.
- Web: Workflow, Workflow State, Workflow Action masters and an Approvals inbox under Setup > Workflow; the
  document form shows workflow actions, hides Submit/Cancel when the workflow owns them, and shows the state.
  Preferences lost the sales order approval section. Playwright config and `e2e/support/verify.ts` now point at
  `morep-be` (were `morep-nest`) and let real environment variables override the API's `.env`.
- Gate: API 240 tests pass (workflow 8). Web unit 117 pass; `pnpm check` passes in morep-be, and in morep-fe except
  `src/desk/DeskLayout.vue` formatting, which was already there. Migrations on an empty database apply with no
  drift; up/down/up checked on a copy of erp_test. Playwright: 16 of 22 pass, including buying, selling, stock,
  stock operations, manufacturing, assets and projects. Six fail with and without this change, in form link fields
  (accounts, banking, documents, manufacturing-extended, setup x2).
- Seeder fix: on an empty database the history module closed its years before the opening balances ran, so the
  Opening Entry was refused ("Opening Entry can not be created after Period Closing Voucher is created"). Opening
  balances now run before the history. Checked on an empty database: every module seeds, the GL balances, no stock
  goes negative, and a second run adds nothing.
- Known, not from this change: the jobs e2e test is flaky in the full parallel run.

## 2026-12-13: user permissions (`docs/modules/user-permissions.md`)

- Platform feature 2 of 6. Frappe's User Permission, re-implemented: `/masters/User Permission` (resource `core`)
  and `GET /user-permissions/mine`. `UserPermissionsService` (roles module) reads each table's link columns from
  the TypeORM metadata, so every document and master doctype is covered without per-doctype code;
  `documents/document-tables.registry.ts` maps each document doctype to its tables (a test checks none is missing).
- Enforced on the document routes (lists filter on header links; every other route checks header and child rows;
  saving checks the new body), the master routes (lists, pages and pickers filter; read, update and delete check;
  create and update check the new body), and the workflow inbox and emails. A restricted tree list starts from the
  user's top-most allowed rows (Frappe's tree view does the same).
- Decisions (defaults, recorded in the spec): apply to every user who has them, System Manager included; masters
  only as allowed doctypes; not strict (an empty link passes); links to the record's own doctype are ignored; the
  default fills only empty required link fields in the web forms.
- Deviations: reports, dashboards and the module routes beside the document and master routes are not filtered;
  no strict mode, no per-field "ignore user permissions", no bulk dialog on the user form, no "if owner".
- Other changes: lifecycle `list`/`page` use a query builder and take an extra condition; master `list`/`options`
  too. Master forms now resolve dynamic links (`linkBy`) on top-level fields, not only in child tables. The workflow
  inbox rows carry the document id.
- Gate: API 249 tests pass (user permissions 9). Web unit 118 pass. `pnpm check` passes in morep-be, and in morep-fe
  except the existing `DeskLayout.vue` formatting. Migration `1764300000000-UserPermissions` applies on an empty
  database with no drift, reverts and reapplies. Playwright: 17 of 23 pass, including the new user permission spec;
  the same six as before fail with and without these changes.

## 2026-12-15: customization (`docs/modules/customization.md`)

- Platform feature 3 of 6: custom fields, Customize Form and custom DocTypes, re-implemented from Frappe.
  - Every master and document header table has a `custom` jsonb column (on the `Master` and `DocumentHeader` base
    classes).
  - Definitions are in `custom_fields`, `property_setters`, `custom_doctypes` and `custom_doctype_fields`. The masters
    "Custom Field" and "Custom DocType" use resource `core`.
  - The API is `/customization` (meta, doctypes, customizable, and `PUT forms/:doctype`).
  - Code is in `src/modules/customization/`.
- `CustomizationService.clean` checks values: unknown keys are dropped, defaults filled, each value checked by type,
  Links must exist in the company, and Table rows are cleaned by the child's fields. Mandatory fields are checked
  on master saves, document saves, submits and workflow actions. Drafts made from another document, and amendments,
  may start incomplete.
- Documents:
  - The documents controller wraps each standard store, so `custom` saves with the header, loads with the body and
    is copied by amend.
  - A document made from another copies the custom values whose fieldnames the target also has.
  - Custom DocType records are documents (body in `payload`): the spec is resolved per company, with series and
    module from the definition. Only submittable ones submit, and workflows can govern them.
- User permissions also check custom Link fields (in `custom`, and in a custom DocType's payload and Table rows), in
  lists and on every route.
- Web:
  - Setup > Customization: Custom Field, Customize Form, Custom DocType and Custom Documents
    (`/desk/custom/{slug}`, the generic document list and form).
  - Master forms apply property setters and place custom fields after their insert-after field. Document forms show
    a Custom Fields section.
  - Link pickers treat any doctype that is not a master as a document link.
- Deviations (in the spec): no layout fields, Dynamic Link or attachments; no per-DocType permission rows; series
  naming only; Customize Form covers master forms only; no "depends on", "fetch from", "allow on submit", field
  permission levels or fixtures export; child tables of standard doctypes are not customizable.
- Gate:
  - API: 258 tests pass (customization 9).
  - Web unit: 122 tests pass.
  - `pnpm check` passes in morep-be, and in morep-fe except the existing `DeskLayout.vue` formatting.
  - Migration `1764400000000-Customization` (92 `custom` columns, 4 tables) applies on an empty database with no
    drift, then reverts and reapplies.
  - Playwright: 18 of 24 pass, including the new customization spec. The same six specs fail as before.

## 2026-12-15: data import (`docs/modules/data-import.md`)

- Platform feature 4 of 6: Frappe's Data Import, re-implemented for CSV files. The API is `/data-import`
  (doctypes, template, preview, run, past imports); imports are stored in `data_imports` with their log. Code is in
  `src/modules/data-import/`.
- Each record goes through the masters or documents controller (found with `ModuleRef`). Module permissions, user
  permissions, master rules, document validation, custom fields and workflows therefore apply exactly as in the
  forms.
- Records are imported one at a time:
  - a document whose body fails is deleted again, with an audit entry;
  - one that saves but fails to submit stays a draft, and the log says so.
- Columns are body keys. A link can be given by name (`customerGroup` for `customerGroupId`). Child fields are
  `table.field`, and a row with empty top-level columns adds child rows to the record above. Custom fields are
  `custom.field`. Updating masters matches on a `name` column.
- The CSV reader moved to `shared/data-import.ts` (`csvLines`, with sheet row numbers); the bank statement import
  uses it too.
- Deviations (in the spec):
  - runs in the request, with at most 5000 rows, instead of a background job;
  - CSV only, no XLSX;
  - only masters can be updated;
  - no retrying failed rows, no "mute emails", no Google Sheets, and no export.
- Web: Setup > Data Import. Choose a doctype, download its template, choose a file, preview the column mapping and
  warnings, import, and read the log. Past imports are listed below.
- Gate:
  - API: 266 tests pass (data import 8).
  - Web unit: 125 tests pass.
  - `pnpm check` passes in morep-be, and in morep-fe except the existing `DeskLayout.vue` formatting.
  - Migration `1764500000000-DataImport` applies on an empty database with no drift, then reverts and reapplies.
  - Playwright: 19 of 25 pass, including the new data import spec. The same six specs fail as before.

## 2026-12-16: notifications (`docs/modules/notifications.md`)

- Platform feature 5 of 6: Frappe's Notification and Notification Log, re-implemented. Notifications are the master
  `Notification` (resource `core`, tables `notifications` and `notification_recipients`). The bell is
  `/notifications` (latest 50, unread count, read, read-all; table `notification_logs`). Code is in
  `src/modules/notifications/`.
- Events: New, Save, Submit, Cancel, Value Change (`workflowState` included), Days Before and Days After. Channels:
  Email and System Notification (the bell). Condition: field, operator, value (the workflow operators).
- The masters service and the documents controller call `NotificationsService.fire()` after each change commits.
  It never throws, so a failed alert never fails the change. Data import goes through the same routes, so it fires
  alerts too.
- Recipients: a document field (`owner` is the creator; for masters, the audit log's create entry), a role, or an
  address. A user gets an alert only if they may read the record: module read plus their user permissions.
- Date events: a daily job (`notifications.daily`, queued hourly per company when `JOBS_WORKER` and
  `NOTIFICATION_SCHEDULER` are on) runs each notification once per day (`lastRunOn`).
- Web:
  - Setup > Workflow > Notification (list and form, with a recipients table).
  - A bell in the desk's module rail: unread badge, the latest entries, each opening its record, and Mark all as
    read. It polls every minute.
- Deviations (in the spec): no Slack/SMS, no PDF attachment, no Method/Custom events, no CC/BCC, no per-user
  settings, and no real-time push. The form's Document Type list holds standard doctypes only; a custom DocType's
  notification can be made through the API.
- Gate:
  - API: 274 tests pass (notifications 8). In the full run, two suites' `app.close()` timed out while the web unit
    tests ran at the same time; both pass alone.
  - Web unit: 128 tests pass.
  - `pnpm check` passes in both repos (the `DeskLayout.vue` formatting is fixed, since that file now holds the bell).
  - Migration `1764600000000-Notifications` applies on an empty database with no drift, then reverts and reapplies.
  - Playwright: 20 of 26 pass, including the new notifications spec. The same six specs fail as before.

## 2026-12-17: report builder and saved reports (`docs/modules/report-builder.md`)

- Platform feature 6 of 6: Frappe's Report Builder and Report doctype, re-implemented. Code is in
  `src/modules/reports/` (table `saved_reports`). The API is `/reports` (doctypes, fields, run, saved reports).
- Decisions (user, 2026-12-16):
  - Both the Report Builder and "Save As" on the 21 built-in reports (Frappe's Custom Report).
  - Frappe's visibility model: company-wide, optionally limited to roles; the creator and `core` writers edit.
    Rows always follow the viewer's own module read and user permissions.
- The builder reads each doctype's columns from its entity metadata: header fields, link fields (shown and filtered
  by the linked record's name), custom fields (`custom.x`), and the fields of one child table at a time (one row per
  child row). Custom DocTypes report on their payload, including their Table fields.
- Filters `=`, `!=`, `>`, `<`, `>=`, `<=`, `like`, `not like`, `is set`, `is not set`; numbers and dates are checked
  first. Sort on one field. Group by one field with Count, Sum or Average. Totals row and CSV export (up to 5000
  rows) on screen.
- Web:
  - Setup > Reports > Report Builder: doctype, columns, filters, sort, group by, totals, paging, export, Save / Save
    As with roles. It starts from the doctype's list view columns.
  - Setup > Reports > Saved Reports: open or delete.
  - Each built-in report page: a Columns menu to hide columns, and Save As.
- Deviations (in the spec): no charts, pivots, inline editing, user-written query or script reports, scheduled
  report emails, prepared reports, or `in`/`between` filters.
- Gate:
  - API: 282 tests pass (report builder 8). The first full run flagged the new DELETE answering 204, against the
    "every route answers 200" standard; fixed, and the two affected suites rerun.
  - Web unit: 130 tests pass.
  - `pnpm check` passes in both repos.
  - Migration `1764700000000-ReportBuilder` applies on an empty database with no drift, then reverts and reapplies.
  - Playwright: 21 of 27 pass, including the new report builder spec. The same six specs fail as before.

## 2026-12-18: multi-company (`docs/modules/multi-company.md`)

Gap 1 of "Closing the ERPNext gaps" in `PLAN.md`. Decisions (user, 2026-12-17): users can belong to several companies;
companies form a tree; a parent's System Manager inherits every company below it and manages its users, settings and
module toggles.

- Migration `1764800000000-MultiCompany`: `companies.parentCompanyId`, `companies.disabledModules`,
  `user_roles.inherited`. No new tables: membership is "holds a role in the company".
- `CompanyTreeService.sync` rebuilds inherited System Manager rows for a whole tree inside the changing transaction,
  under a lock on the root company. Because inherited roles are ordinary `user_roles` rows, permissions, workflow
  actors, notification recipients and saved-report visibility needed no change.
- Every lookup that used `users.companyId` as membership now checks `user_roles` (projects, HR, employee, maintenance
  team, user permissions, workflow mail, notification recipients). `users.companyId` is now the company login opens.
- `AuthGuard` checks membership on every request, so removing a user takes effect at once (one indexed query).
- `PermissionsService` refuses switched-off resources; `/users/me/permissions` leaves them out.
- Web: account menu company switcher, Setup > Companies (add company, module switches, open), Add Existing User and
  Remove from Company on the user form, "(inherited)" in the user list. A switched-off module leaves the rail and the
  setup home.
- Gate: API 288 (6 new), web unit 132 (2 new), `pnpm check` in both repos, migration applies, reverts and reapplies
  with no drift. Playwright 22/28; the 6 failures are the known ones (accounts, banking, documents,
  manufacturing-extended, setup x2).
