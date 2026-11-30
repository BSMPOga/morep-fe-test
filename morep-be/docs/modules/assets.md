# Assets

Asset categories, assets bought on purchase invoices (or entered as existing assets), depreciation schedules (straight
line, written down value, double declining balance) posted to the GL, movements between locations and employees,
repairs (capitalized or not), value adjustments (revaluation and impairment), scrapping and restoring, selling an asset
on a sales invoice and taking it back on a credit note, and maintenance plans run by teams of users. Depreciation,
scrapping and value adjustments post submitted Journal Entries, as in ERPNext.

Reference: `erpnext/assets/doctype/{asset,asset_category,asset_depreciation_schedule,asset_movement,asset_repair,
asset_maintenance,asset_maintenance_log,asset_maintenance_team,asset_value_adjustment,location}`,
`accounts/doctype/journal_entry/services/asset_service.py`, `accounts/doctype/sales_invoice/services/fixed_assets.py`
(sale and return), `asset/depreciation.py` (posting, scrap,
restore, disposal GL), `asset_depreciation_schedule/{deppreciation_schedule_controller,depreciation_methods}.py`,
`asset_repair/services/gl_composer.py`, `stock/doctype/item/item.py` (fixed asset items), and the schedules asserted in
`asset/test_asset.py`.

User decisions (2026-11-12): Asset Maintenance is built, with maintenance teams of system users (ERPNext uses users
too; HR stays deferred). Assets can be issued to a location or to an employee, so a minimal Employee master is added.
(2026-11-13): value adjustments, credit-note returns of sold assets and depreciation as Journal Entries are added
before approval; CWIP, Purchase Receipt assets, asset capitalization and repair spare parts move to `stock`.

## Model

Documents keep their bodies in typed tables, as in buying and selling: a row in `documents` plus a header with the same
id, child tables, and every link a foreign key.

| Doctype                | Header table              | Children                       | Series          |
| ---------------------- | ------------------------- | ------------------------------ | --------------- |
| Asset                  | `assets`                  | `asset_depreciation_schedules` | `ACC-ASS-YYYY-` |
| Asset Movement         | `asset_movements`         | `asset_movement_items`         | `ACC-ASM-YYYY-` |
| Asset Repair           | `asset_repairs`           | `asset_repair_invoices`        | `ACC-ASR-YYYY-` |
| Asset Maintenance Log  | `asset_maintenance_logs`  | none                           | `ACC-AML-YYYY-` |
| Asset Value Adjustment | `asset_value_adjustments` | none                           | `ACC-AVA-YYYY-` |

- **Asset:** `itemId` (a fixed asset item), `assetName` (blank: the item's name), `assetCategoryId` (blank: the item's),
  `locationId`, `custodianId` (an employee; set by movements), `costCenterId`, `purchaseDate`, `availableForUseDate`,
  `isExistingAsset`, `purchaseInvoiceId` and `purchaseInvoiceItemId`, `netPurchaseAmount`, `additionalAssetCost`
  (capitalized repairs), `valueAdjustmentAmount` (submitted value adjustments), `openingAccumulatedDepreciation`, `openingNumberOfBookedDepreciations`,
  `calculateDepreciation`, `depreciationMethod`, `totalNumberOfDepreciations`, `frequencyOfDepreciation` (months),
  `depreciationStartDate` (blank: the last day of the available-for-use month), `expectedValueAfterUsefulLife`,
  `rateOfDepreciation`, `increaseInAssetLife` (months, from repairs), `valueAfterDepreciation`, `maintenanceRequired`,
  `disposalDate`, `scrapVoucherNo`.
- **Schedule row:** `scheduleDate`, `depreciationAmount`, `accumulatedDepreciationAmount`, `voucherNo` (the Journal
  Entry that posted it; null until posted).
- **Asset Movement:** `purpose` (Issue, Receipt, Transfer, Transfer and Issue), `transactionDate`; rows `assetId`,
  `sourceLocationId`, `targetLocationId`, `fromEmployeeId`, `toEmployeeId`.
- **Asset Repair:** `assetId`, `failureDate`, `repairStatus` (Pending, Completed), `completionDate`, `description`,
  `actionsPerformed`, `costCenterId`, `capitalizeRepairCost`, `increaseInAssetLife`, `repairCost` (sum of rows); rows
  `purchaseInvoiceId`, `expenseAccountId`, `repairCost`.
- **Asset Maintenance Log:** `assetMaintenanceId`, `taskId`, `assetId`, `dueDate`, `completionDate`,
  `maintenanceStatus` (Planned, Overdue, Completed, Cancelled), `periodicity`, `actionsPerformed`.
- **Asset Value Adjustment:** `assetId`, `date`, `currentAssetValue` (worked out), `newAssetValue`,
  `differenceAmount` (new less current), `differenceAccountId`, `costCenterId`, `journalEntry` (made on submit).
- **Journal Entry** (payload document) gains `voucherType` (Journal Entry, Depreciation Entry) and `userRemark`.

Masters (`/masters/:doctype`):

- **Asset Category** (`assets`): `fixedAssetAccountId` (type Fixed Asset), `accumulatedDepreciationAccountId` (type
  Accumulated Depreciation) and `depreciationExpenseAccountId` (type Depreciation), blank meaning the company's;
  `nonDepreciableCategory`; default `depreciationMethod`, `totalNumberOfDepreciations`, `frequencyOfDepreciation`.
- **Location** (`assets`): a tree under the seeded root All Locations.
- **Employee** (`setup`): `firstName`, `lastName`, `status` (Active, Inactive, Left), `designation`, `userId` (one
  employee per user). Named by full name, unique in the company.
- **Asset Maintenance Team** (`assets`): `maintenanceManagerId` (a user on the team) and members (`userId`, `roleId`).
- **Asset Maintenance** (`assets`): one per submitted asset (named after it), `assetMaintenanceTeamId`, and tasks
  (`maintenanceTask`, `maintenanceType`, `maintenanceStatus`, `startDate`, `endDate`, `periodicity`, `assignToId`,
  `nextDueDate`, `lastCompletionDate`, `certificateRequired`, `description`). Task rows keep their ids across saves,
  since logs link to them.

Also: **Item** gains `isFixedAsset` and `assetCategoryId`; **Company** gains `accumulatedDepreciationAccountId`,
`depreciationExpenseAccountId`, `disposalAccountId` (Gain/Loss on Asset Disposal) and `depreciationCostCenterId`,
seeded at registration from the standard chart (and backfilled for existing companies); **Sales Invoice rows** gain
`assetId`.

## Rules

- **Fixed asset item:** non-stock, with an asset category; cannot become a fixed asset item once it has stock ledger
  entries, nor stop being one while assets of it exist.
- **Asset category accounts** must be enabled ledgers of the right type; they cannot change while an undisposed
  submitted asset uses the category.
- **Asset:** the item is an enabled, non-stock fixed asset item; location and cost center exist (the cost center a
  ledger; without one the company needs a depreciation cost center); net purchase amount above zero; available-for-use
  not before purchase (new assets). With depreciation: not a non-depreciable category; depreciation accounts found;
  method, total and frequency (from the asset or its category) above zero; expected value below the net amount; start
  not before purchase or available-for-use; Written Down Value needs a rate or an expected value. An existing asset may
  carry opening accumulated depreciation (with its number of booked periods, fewer than the total), and cannot link a
  purchase invoice.
- **Bought on a purchase invoice:** the invoice is submitted, the row is of the asset's item, no more assets than units
  bought (cancelled assets do not count), and the net amount equals one unit's base net rate. A purchase invoice row of
  a fixed asset item debits its category's fixed asset account.
- **Schedule** (`packages/shared/src/depreciation.ts`, restated from ERPNext's schedule controller):
  - Straight Line: (value now − expected value) ÷ (months left ÷ frequency).
  - Written Down Value: value left × rate × frequency ÷ 12, the amount set at the start of each fiscal year (the
    company's years, extended by whole years outside them). Without a rate entered: rate = 100 × (1 − (expected ÷
    value)^(1 ÷ years left)), two places. Double Declining Balance: rate = 200 ÷ years.
  - A first period shorter than the frequency is pro-rated by days, and the rest becomes one more, final row on the
    available-for-use date plus the asset's life.
  - The last row lands on the expected value. Amounts are rounded to two places, half to even (ERPNext's default).
  - Posted rows never change; the rest are worked out again whenever the value or life changes (repairs, value
    adjustments, disposal, restore, return).
- **Asset Journal Entries:** depreciation, scrapping and value adjustments each make a submitted Journal Entry
  (`Journal Entry-YYYY-#####`, the same series as typed ones; dated on the posting date's year) whose lines go to the
  GL. Undoing them from the asset (restore, cancel, return, cancelling the adjustment) cancels the entry. Cancelling
  one by hand: a Depreciation Entry gives its row back to the schedule (posted again on the next run) unless the asset
  is disposed of; a scrap entry is refused ("Please restore the Asset"); an adjustment's entry is refused while the
  adjustment is submitted. A Depreciation Entry typed in (or amended) cannot be submitted.
- **Depreciation posting:** rows due on or before a date, one Depreciation Entry each: debit the depreciation expense account, credit accumulated depreciation, both with the asset's
  cost center (else the company's depreciation cost center) and against the asset. The date must be in a fiscal year.
  The hourly run (and `POST /assets/post-depreciation`) posts per asset in its own transaction, reports failures and
  goes on, and skips assets Out of Order or In Maintenance (as ERPNext's run does); the asset's Post Depreciation
  action posts its rows due today.
- **Scrap** (a date, today when none): the asset is submitted and not sold or scrapped; no future date, not before
  purchase, not before the last posted depreciation. Depreciation up to the date is posted (a pro-rated row on the
  date), then the scrap Journal Entry.
- **Restore:** cancels the scrap Journal Entry and the depreciation posted on the scrap date (unless that was a regular
  schedule date in the past), and the schedule runs on.
- **Sale:** a sales invoice row with an asset sells it: quantity 1, the asset's item, the asset submitted and not
  disposed of, the date not before available-for-use or the last posted depreciation. On submit, depreciation up to the
  invoice date is posted and the invoice's own voucher carries the disposal lines instead of an income line.
  Cancelling the invoice restores the asset as Restore does.
- **Return (credit note):** a credit note made from the invoice carries the asset on its row; the row must be against
  the row that sold it, quantity -1, the asset still sold, and the credit note not dated before the sale. A credit
  note row with an asset and no invoice to return against is refused. On submit the credit note's voucher posts the
  disposal lines the other way (against what it refunds), then the asset comes back as on a cancelled sale. The
  invoice cannot be cancelled while the credit note stands. Cancelling the credit note sells the asset again on the
  invoice's date; refused when depreciation was posted after that date.
- **Value adjustment:** the asset is submitted and not disposed of; the date not before purchase or the last posted
  depreciation; the new value differs from the current one and, when the asset depreciates, is not below the expected
  value after useful life; the difference account a ledger of the company. On submit the difference is worked out
  again from the asset's value then, a Journal Entry posts it (fixed asset account Dr / difference account Cr for a
  rise, the other way for a fall, with the adjustment's cost center, else the asset's, else the company's depreciation
  cost center, against the asset), the asset's value and value adjustment change by it, and the unposted rows are
  worked out again. Cancelling (refused once the asset is disposed of) cancels the entry and undoes the change.
- **Movement:** each asset submitted and not sold or scrapped, once per movement. Transfer: the source is the asset's
  location (filled in when blank) and differs from the target. Receipt: a target location. Issue: an employee to issue
  to; a from-employee must be the custodian. Not dated before the asset's last submitted movement. Submit and cancel
  set each asset's location (latest movement that places it) and custodian (latest movement about custody; a receipt
  from an employee with no new one clears it). Submitting an asset makes its Receipt movement at its location.
- **Repair:** the asset is submitted and not disposed of; completion needs a completion date not before the failure
  date; only a Completed repair submits. Rows take an expense account of a non-stock row of a submitted purchase
  invoice, never more than that invoice booked to the account less what other submitted repairs took. A capitalized
  repair (not on a fully depreciated asset) moves its cost from those expense accounts to the fixed asset account,
  adds it to the asset's cost and value, adds its months to the asset's life, and reschedules; cancelling undoes it.
  A pending draft repair makes the asset Out of Order.
- **Maintenance:** team members are unique users of the company, and a member with open tasks cannot leave. A plan is
  for a submitted asset; each active task is assigned to a team member, its next due date is one period after the start
  (or the last completion), and it keeps one open log. A log submits only as Completed (with a completion date, not in
  the future) or Cancelled: completing moves the task's next due date on from the completion date and opens the next
  log; cancelling cancels the task. Cancelling the log that last completed a task puts the due date back. An asset with
  maintenance required and a log due today or earlier is In Maintenance.
- **Cancel an asset:** refused when sold, scrapped, out of order or in maintenance. Its movements are cancelled and its
  posted depreciation reversed. An amendment starts again from cost, with no posted rows.

## States

- Asset: Draft; Submitted; Partially Depreciated; Fully Depreciated; Out of Order; In Maintenance; Sold; Scrapped;
  Cancelled.
- Asset Movement and Asset Value Adjustment: Draft, Submitted, Cancelled. Asset Repair: Pending (draft), Completed, Cancelled. Asset Maintenance
  Log: Planned, Overdue (due date passed), Completed, Cancelled.

Mapping: Purchase Invoice → Asset (`POST /documents/Asset/from/Purchase Invoice/:name`, optional
`purchaseInvoiceItemId` and `locationId`; default location: the company's first non-group location). Sales Invoice →
Sales Invoice (credit note) carries each row's asset.

## Ledger effects

| Event                       | Debit                                         | Credit                                 |
| --------------------------- | --------------------------------------------- | -------------------------------------- |
| Purchase invoice row        | category fixed asset account                  | Creditors                              |
| Depreciation row            | depreciation expense                          | accumulated depreciation               |
| Scrap                       | accumulated depreciation; loss                | fixed asset account (cost)             |
| Sale (in the invoice)       | Debtors; accumulated depreciation             | fixed asset account; gain (or Dr loss) |
| Return (in the credit note) | fixed asset account; gain undone (or Cr loss) | Debtors; accumulated depreciation      |
| Capitalized repair          | fixed asset account                           | the invoices' expense accounts         |
| Value adjustment (fall)     | difference account                            | fixed asset account                    |
| Value adjustment (rise)     | fixed asset account                           | difference account                     |
| Cancel / restore / unsell   | reversing rows of the vouchers                |                                        |

Worked example (scenarios 4 to 6): a laptop of 12,000, straight line over 12 months from 1 January, 1,000 a month.
Posting to 31 March books three vouchers of Depreciation Dr 1,000 / Accumulated Depreciation Cr 1,000 (cost center
Main); value 9,000.

- Scrapped on 15 April: a row for 1,000 × 15/30 = 500 is posted (value 8,500), then Office Equipment Cr 12,000,
  Accumulated Depreciation Dr 3,500, Gain/Loss on Asset Disposal Dr 8,500.
- Sold on 15 April for 10,000 instead: the invoice posts Debtors Dr 10,000, Accumulated Depreciation Dr 3,500, Office
  Equipment Cr 12,000, Gain/Loss on Asset Disposal Cr 1,500. Returned on a credit note on 10 May: Office Equipment Dr
  12,000, Gain/Loss Dr 1,500, Accumulated Depreciation Cr 3,500, Debtors Cr 10,000; April's 500 is cancelled and the
  value is 9,000 again.
- Adjusted on 1 July (after six postings, value 6,000) to 3,000: Depreciation Dr 3,000 (the difference account
  chosen) / Office Equipment Cr 3,000; the last six rows become 500 each.

## API

The document routes for the five doctypes (permission resource `assets`), plus the Asset's actions `depreciate`,
`scrap` (body `{ date }`) and `restore` (each needs `assets` submit), and:

| Method | Path                               | Permission                                            |
| ------ | ---------------------------------- | ----------------------------------------------------- |
| POST   | `/assets/post-depreciation`        | `assets` submit; body `{ date }` (today when none)    |
| GET    | `/assets/options`                  | signed in; the company's assets for pickers           |
| GET    | `/users/options`, `/roles/options` | signed in; ids and names for maintenance team pickers |

Default roles (ERPNext): Accounts User gets assets read/create/write/submit/cancel; Accounts Manager all of assets;
Asset Manager all of assets and accounts read. Existing companies get these grants from the migration.

The hourly run (`AssetsScheduler`) needs `JOBS_WORKER=true` and `DEPRECIATION_SCHEDULER=true` (both default); each
company with a due row gets a job on its own queue. Tests turn the scheduler off and post explicitly.

## Screens

An Assets module in the rail: Asset, Asset Movement, Asset Repair, Asset Value Adjustment, Maintenance (Asset Maintenance, Asset Maintenance
Log, Asset Maintenance Team), Asset Category, Location, Employee (also under Setup). The asset form shows the
depreciation schedule read-only, with Post Depreciation, Scrap Asset (with a date) and Restore Asset. A submitted
purchase invoice with a fixed asset item offers Create Asset. Sales invoice rows have an Asset column. A Journal Entry
made by an asset shows its type and remark. The Company page
has the fixed asset defaults.

## Acceptance scenarios

Each has a test in `test/assets.e2e-spec.ts` (same numbers); the schedule cases also have unit tests in
`packages/shared/src/depreciation.test.ts` with ERPNext's expected values.

1. **Seeds and masters.** Registration sets the company's Accumulated Depreciation, Depreciation, Gain/Loss on Asset
   Disposal and depreciation cost center (Main). A category with a Cash fixed asset account, a fixed asset item that
   keeps stock, and one without a category are refused.
2. **Purchase to asset.** A purchase invoice for 2 laptops at 50,000 posts Office Equipment Dr 100,000 / Creditors Cr
   100,000. An asset made from it costs 50,000, links the invoice and takes its category's depreciation; submitting it
   posts nothing. A wrong amount, a third asset, and an asset on a draft invoice are refused.
3. **Schedules match ERPNext.** 100,000 straight line over 3 years from 30 January 2030 with 10,000 left: 27,616.44,
   30,000, 30,000, 2,383.56 (on 30 January 2033). Written down value from 6 June 2030 to 12,500: rate 50%, 28,630.14,
   35,684.93, 17,842.46, 5,342.47. An existing asset of 60,000 with 24,000 booked over 2 of 5 years: 12,000 a year
   from 31 March 2023.
4. **Posting.** The worked example's vouchers, each a submitted Depreciation Entry; value 9,000, Partially Depreciated;
   running again posts nothing.
5. **Scrap and restore.** A future date and a date before the last posting are refused; scrapping on 15 April posts the
   500 row and the disposal voucher above; restoring reverses both, the schedule runs on from 30 April, and the fixed
   asset and accumulated depreciation balances return. The scrap Journal Entry cannot be cancelled by hand, and is
   cancelled by the restore.
6. **Sale and return.** Quantity 2 and another item's row are refused; the invoice posts the sale lines above and the
   asset is Sold; cancelling the asset is refused. A credit note made from the invoice carries the asset; quantity -2
   and a date before the sale are refused; submitting it posts the return lines above, the asset is back at 9,000 and
   every balance returns; the invoice cannot then be cancelled. Cancelling the credit note sells it again; cancelling
   the invoice brings it back.
7. **Movements.** A transfer to the same location or from the wrong one is refused; transfer to Branch, issue to an
   employee, receive back at Head Office (custodian cleared); an earlier date is refused; cancelling the receipt puts
   the asset back at Branch with the employee.
8. **Repair.** A pending repair makes the asset Out of Order and cannot submit; an expense account not on the invoice
   is refused; a completed, capitalized repair of 2,400 posts Office Equipment Dr / Office Maintenance Expenses Cr,
   raises cost and value to 14,400 and the schedule to 1,200 a month; a second repair against the used-up invoice is
   refused; cancelling puts everything back.
9. **Maintenance.** A non-member assignee is refused; a monthly task started 40 days ago is Overdue with an open log,
   and the asset is In Maintenance; completing and submitting the log moves the task on, opens the next log (Planned)
   and the asset is Submitted again.
10. **Cancel and amend.** Cancelling an asset with two posted rows reverses them and cancels its receipt movement; the
    amendment starts from 12,000 with nothing posted.
11. **Validations.** A stock item, available-for-use before purchase, an expected value equal to the cost, a start date
    before available-for-use, written down value without a rate or expected value, a non-depreciable category, opening
    depreciation without booked periods (400), a malformed amount (422).
12. **Permissions.** A Stock User cannot create assets or post depreciation (403); an Accounts User can, and can pick
    users and roles without core rights.
13. **Isolation.** Company B gets 404 for A's asset and its scrap action, cannot use A's category, location or asset,
    does not see A's asset in its options, and its depreciation run posts none of A's rows. The isolation suite covers
    the new tables.
14. **Value adjustment.** After six postings (value 6,000), a date before the last posting and the same value are
    refused; adjusting to 3,000 posts the entry above, value 3,000, cost 9,000, and the last six rows 500 each; its
    Journal Entry cannot be cancelled by hand; cancelling the adjustment puts value, cost, schedule and balances back.
15. **Journal Entries by hand.** Cancelling February's Depreciation Entry frees its row (value 11,000) and the next run
    posts it again; its amendment, a Depreciation Entry, cannot be submitted.

## Deviations

- **One schedule per asset, in the asset.** ERPNext keeps Asset Depreciation Schedule documents per finance book and
  cancels and re-creates them on each change; here the schedule is the asset's child table, posted rows are kept and
  the rest are worked out again. No finance books.
- **Reversals keep the original date,** as everywhere in this system: cancelling a Journal Entry an asset made reverses
  its GL rows on the entry's date (ERPNext's immutable ledger posts them today). To revisit with period closing.
- **No manual Depreciation Entries.** ERPNext links a typed Depreciation Entry to a matching schedule row (and uses
  them for assets without calculated depreciation); here only assets make them.
- **Value adjustments have no salvage-value share:** ERPNext moves the expected value by the category's salvage
  percentage; here the expected value stays, and the new value may not go below it.
- **CWIP, receipts, capitalization and spare parts** were added with `stock`; see `docs/modules/stock.md`.
- **Employee is minimal** (name, status, designation, user); HR stays deferred.
- **Maintenance tasks have no ToDo assignments or emails;** the log list shows what is due.
- **Not built (deferred):** splitting and grouped assets (asset quantity), finance books, daily pro-rata and
  shift-based depreciation, manual depreciation, Asset Activity, insurance fields, and the regional (India)
  depreciation rules.
