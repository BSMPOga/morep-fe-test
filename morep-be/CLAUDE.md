# CLAUDE.md

Guidance for working in this repo. Read `docs/PLAN.md` and `docs/PROGRESS.md` first. They say what is built and what comes next.

## What this is

ERP backend (Nest.js 11, TypeORM 0.3, PostgreSQL). It is the API for a multi-company SaaS. Each company registers
itself and sees only its own data. Business rules follow ERPNext. The frontend is a separate repo at
`/Users/macbook/Documents/work/bsmp/erp/morep-vue` (Vue 3 + Vite). It keeps its own copy of the zod schemas in `src/shared/`; change both copies together.

## Commands

```bash
pnpm install
pnpm build                  # nest build into dist/
pnpm start:dev              # nest start --watch
pnpm check                  # tsc, eslint, prettier --check
pnpm test                   # e2e tests against erp_test (test/jest-e2e.json)
pnpm migration:run          # runs migrations with the DB_* login
pnpm migration:revert
pnpm seed                   # test company Serenity with data in every module (src/db/seeds, safe to rerun)
scripts/db-setup.sh <superuser>   # creates erp and erp_test, runs migrations on both
```

Check for schema drift with `typeorm migration:generate` against a migrated database. It must report no changes.

## Layout

```
src/main.ts, src/app.module.ts, src/health.controller.ts
src/config/        env.ts (typed settings from the root .env), typeorm.config.ts
src/common/        auth.guard.ts
src/core/          money.ts (numeric(18,4) transformer, rounding), password.ts (scrypt)
src/pipes/         zod-validation.pipe.ts
src/db/migrations/ TypeORM migrations, timestamp-named, never edited once applied
src/modules/       auth, company, naming-series, platform (ledgers, lifecycle, audit)
test/              *.e2e-spec.ts, jest-e2e.json, setup-env.ts
```

Each business module follows one pattern: `<name>.module.ts`, controller, service, and `entities/`. Shared engines
(GL ledger, stock ledger, document lifecycle, audit log) live in `platform`. Business modules import `PlatformModule`.

## Rules

- **Money and quantities are never JS numbers.** Use `Decimal` with `moneyColumn` (numeric(18,4)). Round only where a
  rule says to, with `roundMoney`.
- **Ledgers are append-only.** `gl_entries`, `stock_ledger_entries` and `audit_logs` have a trigger that rejects UPDATE
  and DELETE. Cancelling posts reversing rows.
- **Every company-owned row has `company_id`**, with an index. Filter every query by it. There is no tenant and no RLS yet (RLS is proposed, see `docs/PLAN.md` Open questions).
- **`synchronize: false`.** Schema changes go through migrations. Never edit an applied migration.
- **Multi-row postings** (submit, cancel, every ledger post) run in one transaction. Pass the `EntityManager` down so the
  ledger posts join the caller's transaction.
- **Settings come from `src/config/env.ts`.** Nothing else reads `process.env`. Secrets live in `.env`, which is git-ignored.
- **Tests run against `DB_NAME` + `_test`** (e.g. `erp_test`) through `test/setup-env.ts`. They never touch `DB_NAME` itself. Tests use fresh company names and
  item codes, so they need no cleanup.
- **Records link by id, with a foreign key.** A link column is `<field>Id` (uuid, `ON DELETE RESTRICT`), never a
  name, so any record can be renamed and a linked one cannot be deleted. Child tables (rows inside a form) are their
  own tables with `companyId`, `parentId` (`ON DELETE CASCADE`) and `idx`, never `jsonb`. API bodies send ids; master
  responses add each link's current name beside its id (`itemGroupId` and `itemGroup`). Setup masters live behind
  `/masters/:doctype/:id`. Add a doctype by adding its schema to `src/shared/setup.ts`, its entity, and its
  rule in `src/modules/setup/master-rules.ts`; links, children, trees, renames and delete messages come from
  `MastersService`. Documents that post call `LedgerChecksService` in their
  submit handler before writing ledger rows.
- **Transaction documents keep their body in typed tables.** A doctype's row in `documents` (name, docstatus,
  amendment) shares its id with a typed header table, plus child tables for items and taxes. The doctype gives the
  generic routes a `DocumentStore` (save, load, copy) and a handler through `DocumentHandlersService.spec()`; the
  body still travels as `payload`. Totals come from `computeTotals` in `src/shared/transactions.ts`, which
  the forms use too. Checks, storage, entity bases and `GlLines` shared by buying and selling live in
  `src/modules/transactions/`; each side passes its `TradeSide`. Order actions and "make from" mappings are declared
  in the doctype's spec (`actions`, `makeFrom`) and served by the generic document routes. See `src/modules/buying/`
  and `src/modules/selling/` (Journal Entry and Stock Entry still use the old `payload` column).
- **Assets** (`src/modules/assets/`): the depreciation schedule comes from `depreciationSchedule` in
  `src/shared/depreciation.ts` (pure, tested against ERPNext's numbers). Posted schedule rows keep their GL
  voucher and never change; `AssetsDocumentsService.reschedule` works out the rest again after any change in value or
  life. Sales invoices sell assets through `AssetsPostingService.sell`/`unsell`, and credit notes return them
  through `regain`/`resell`. Depreciation, scrap and value adjustments post submitted Journal Entries
  (`AssetsPostingService.journal`); a Journal Entry cancelled by hand goes through `journalCancelled`. Depreciation is posted hourly by
  `AssetsScheduler` (`DEPRECIATION_SCHEDULER`, off in tests).
- **Stock**: Purchase Receipt lives in the buying services and Delivery Note in the selling services (they share the
  invoices' rules; their permission resource is `stock`); Stock Entry, Stock Reconciliation and the reports are in
  `src/modules/stock/`. Every stock posting goes through `StockLedgerService.post`, which refuses backdating, checks
  and moves batches and serial numbers, and values FIFO; inward rows call `autoTrack` first so items that number
  their own batches or serials get them. A document whose GL nets to nothing (a transfer) skips `gl.post`.
- **Manufacturing** (`src/modules/manufacturing/`): BOM costs and explosion (`ManufacturingDocumentsService.explode`),
  work orders, job cards, production plans and material requests. Work order stock entries are ordinary Stock Entries
  (`workOrderId`, purposes Material Transfer for Manufacture and Manufacture); their submit and cancel call
  `ManufacturingPostingService.applyStockEntry`. Purchase order approval and cancel call `orderRequests`.
  Work order submit plans operation times (`capacity.ts`). Subcontracting, blanket orders, forecasts and the master
  production schedule are in `ManufacturingExtendedService`; sales and purchase orders call `orderBlanket` on
  submit/approve and cancel. A Manufacture entry's cost line described `CONSUMED_MATERIAL` carries the value of
  separate consumption entries.
- **Projects**: Project, Task, Activity Type and Activity Cost are masters (`src/modules/projects/projects-rules.ts`);
  project totals are computed on read by `costing()` (`MasterRule.computed`), never stored. Timesheets are documents
  (`ProjectsService`); they post no GL. Sales invoice submit and cancel call `ProjectsService.bill`.
- **Accounts** (`src/modules/accounts/`): Journal Entry, Payment Entry, Payment Reconciliation, Period Closing
  Voucher and the financial reports.
  - The **party ledger** (`PartyLedgerService`, `PARTY_LEDGER`) is the GL's customer and supplier rows (each against
    a voucher, or its own) plus the allocations of submitted reconciliations.
  - Outstanding amounts come only from the party ledger. After posting against an invoice, call
    `PartyLedgerService.refresh`; to stop a cancel that would orphan an allocation, call `assertNotAllocated`.
  - `GlLedgerService.post` and `reverse` refuse dates in a period closed by a Period Closing Voucher.
  - Payments and journals use company-currency accounts only.
- **Stock operations** (`src/modules/stock-operations/`): quality inspections, landed cost vouchers, pick lists,
  packing slips and shipments (documents), putaway rules and inspection templates (masters,
  `stock-operations-rules.ts`). Buying, selling and stock call `QualityService.assertInspected`,
  `PackingService.assertPacked`/`cancelSlips`, `PickListService.applyMoved` and `LandedCostService.assertNotLanded`
  from their submit and cancel; `applyPutaway` reworks receipt rows on save. A landed cost posts value-only stock
  ledger rows (`adjustsId`) through `StockLedgerService.revalue`.
- **Company preferences** (`/preferences`, `PreferencesService.get`) hold choices the user made per company (order
  approval, exchange rate source, credit limits). Read them where the rule applies; a missing row means defaults.
- **One error standard** (`src/common/errors.ts`, applied by `ApiExceptionFilter` for the whole app). Every
  success is 200 (a POST route needs `@HttpCode(200)`; `test/errors.e2e-spec.ts` fails otherwise). Errors share
  `{ statusCode, error, message, errors? }`: 400 for a refused business rule (`throw new BusinessRuleException(msg)`,
  a message the user can act on), 401 unauthenticated, 403 no permission, 404 not found (including another company's
  record), 422 for request validation (`throw validationError(zod issues)`, one `{ field, message }` per field), 500
  for anything unexpected (generic message; the filter logs the details). Never put technical details (SQL, vendor
  responses, stack traces) in a message; log them instead.
- **Fix the code, not the test.** Change a test only when the spec was wrong, and say so in `docs/PROGRESS.md`.

## Pinned versions (do not upgrade without reason)

- Nest 11, `@nestjs/jwt` 11, `@nestjs/typeorm` 11, TypeORM 0.3, Jest 29. Nest 12 and `@nestjs/jwt` 12 ship ES modules,
  which Jest's CommonJS runner cannot load.
- TypeScript 5.9. TypeScript 7 breaks `moduleResolution: node10` and `vue-tsc`.

## Where things are

- Spec for each module: `docs/modules/<module>.md`. Acceptance scenarios are numbered there, and each has a test.
- Decisions: `docs/PROGRESS.md` (Decisions and Deviations sections).
- Frontend (`morep-vue`, at `/Users/macbook/Documents/work/bsmp/erp/morep-vue`): `src/modules/<name>/` holds the screens per
  business module, `src/components/` the shared form, list, and filter components, `src/api/` the API client, and `e2e/`
  the Playwright tests.
- Reference only, never copied: ERPNext source in `/Users/macbook/Documents/work/bsmp/erpnext`.
