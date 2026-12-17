# Module: setup

Status: **Done, awaiting approval** (2026-11-10).

Reference, read only: ERPNext `accounts/doctype/{account,cost_center,fiscal_year,sales_taxes_and_charges_template,item_tax_template}/`,
`stock/doctype/{item,item_price,price_list,warehouse}/`, `setup/doctype/{item_group,uom,company}/`,
`setup/setup_wizard/` (seed data), `accounts/services/taxes.py` (tax row rules).

## Scope

The company's profile and defaults, and the masters later modules link to: Account (chart of accounts), Cost Center,
Fiscal Year, Sales and Purchase Taxes and Charges Templates, Item Tax Template, UOM, Item Group, Warehouse, Price List,
Item, Item Price, Customer and Supplier. Currency is a fixed ISO list, not a table (see Deviations).

## Model

Every master is a company-owned table with `id`, `companyId`, `name`, `createdAt`, `updatedAt`, and a unique index on
`(companyId, name)`. Other rows link to a master by its id, with a foreign key (`ON DELETE RESTRICT`), so a master can
be renamed and a linked one cannot be deleted. Link fields are named `<field>Id` (`parentAccountId`, `itemGroupId`).
Child rows (tax rows, item UOMs) are child tables with `companyId`, `parentId` (`ON DELETE CASCADE`) and `idx`:
`sales_taxes_and_charges`, `purchase_taxes_and_charges`, `item_tax_template_details`, `item_uoms`. The name is
recomputed from its fields on every save, so editing them renames the row.

| Doctype                   | Table                                           | Name                          | Fields                                                                                                                                                                                                    |
| ------------------------- | ----------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account                   | `accounts`                                      | `[number - ]accountName`      | `accountName`, `accountNumber`, `parentAccountId`, `isGroup`, `rootType`, `reportType`, `accountType`, `currency`, `taxRate`, `frozen`, `disabled`                                                        |
| Cost Center               | `cost_centers`                                  | `costCenterName`              | `costCenterName`, `parentCostCenterId`, `isGroup`, `disabled`                                                                                                                                             |
| Fiscal Year               | `fiscal_years`                                  | the year label                | `startDate`, `endDate`, `isShortYear`, `disabled`                                                                                                                                                         |
| Sales / Purchase template | `sales_tax_templates`, `purchase_tax_templates` | `title`                       | `title`, `isDefault`, `disabled`, `taxes[]` (`chargeType`, `accountHeadId`, `rate`, `taxAmount`, `rowId`, `description`, `includedInPrintRate`, `costCenterId`; purchase adds `category`, `addDeductTax`) |
| Item Tax Template         | `item_tax_templates`                            | `title`                       | `title`, `disabled`, `taxes[]` (`taxTypeId`, `taxRate`)                                                                                                                                                   |
| UOM                       | `uoms`                                          | the UOM name                  | `mustBeWholeNumber`, `enabled`                                                                                                                                                                            |
| Item Group                | `item_groups`                                   | the group name                | `parentItemGroupId`, `isGroup`                                                                                                                                                                            |
| Warehouse                 | `warehouses`                                    | `warehouseName`               | `warehouseName`, `parentWarehouseId`, `isGroup`, `warehouseType` (`Transit`), `disabled`                                                                                                                  |
| Price List                | `price_lists`                                   | the list name                 | `currency`, `buying`, `selling`, `enabled`                                                                                                                                                                |
| Item                      | `items`                                         | the item code                 | `itemName`, `itemGroupId`, `stockUomId`, `isStockItem`, `isSalesItem`, `isPurchaseItem`, `description`, `defaultWarehouseId`, `itemTaxTemplateId`, `disabled`, `uoms[]` (`uomId`, `conversionFactor`)     |
| Item Price                | `item_prices`                                   | a generated id                | `itemId`, `priceListId`, `uomId`, `rate`. Unique `(companyId, itemId, priceListId, uomId)`                                                                                                                |
| Customer / Supplier       | `customers`, `suppliers`                        | the customer or supplier name | `customerName`/`supplierName`, `customerType`/`supplierType`, `defaultCurrency`, `defaultPriceListId`, `taxId`, `email`, `phone`, `disabled`                                                              |

`companies` gains `abbr` (initials of the company name, fixed after registration), `taxId`, `phone`, `email`,
`website`, `costCenterId`, `roundOffCostCenterId`, and twelve default account ids (bank, cash, receivable, payable, income,
expense, inventory, stock adjustment, stock received but not billed, round off, write off, exchange gain/loss).

`gl_entries` links `accountId` and `costCenterId`; `stock_ledger_entries` links `itemId` and `warehouseId`. Journal
and Stock Entry bodies send `accountId`, `costCenterId`, `itemId` and `warehouseId`.

## What registration seeds

In the registration transaction, as ERPNext's setup wizard does:

- The **standard chart of accounts** (ERPNext's "Standard" template): 5 roots and their tree. Root type and report type flow down from the root.
- The **country's taxes** from ERPNext's country tax data (165 countries): a `Tax` account under Duties and Taxes with
  the rate, a Sales and a Purchase template (`On Net Total` at that rate), and an Item Tax Template.
- **Cost centers**: `<Company>` (group) and `Main`.
- **Warehouses**: `All Warehouses` (group) with Stores, Work In Progress, Finished Goods and Goods In Transit
  (type Transit).
- **UOMs**: ERPNext's 239 units, with their whole-number flag.
- **Item groups**: All Item Groups (group) with Products, Raw Material, Services, Sub Assemblies and Consumable.
- **Price lists**: Standard Buying and Standard Selling, in the company currency.
- **Fiscal year**: the current calendar year.
- **Company defaults**: Main as cost center and round-off cost center; Cash, Debtors, Creditors, Sales, Cost of Goods
  Sold, Stock In Hand, Stock Adjustment, Stock Received But Not Billed, Round Off, Write Off and Exchange Gain/Loss.

## Validations

Generic (every master):

- The name is unique in the company. Names never change after creation (fields that make the name are fixed).
- Every link names a row of the target doctype in the same company.
- Tree masters (Account, Cost Center, Warehouse, Item Group): a new row needs a parent; the parent must be a group; a
  row cannot move under itself or a descendant; a group with children stays a group.
- A row that another master, a company default or a ledger row refers to cannot be deleted (400, naming what links it).
- An update is a patch over the saved row. Every create, update and delete writes an audit row.
- Master writes in one company are serialised (advisory lock), so link and uniqueness checks cannot race.

Per doctype, restated from ERPNext:

- **Account**: root type and report type come from the parent, and a parent must keep the same root type. Account
  numbers are unique. Roots cannot be edited. With GL entries: cannot change between group and ledger, cannot change
  currency, cannot be deleted.
- **Cost Center**: with GL entries: cannot change between group and ledger, cannot be deleted.
- **Fiscal Year**: start ≤ end; the end is one year after the start, less a day, unless it is a short year; years
  cannot overlap; dates are fixed once saved.
- **Taxes and Charges Templates**: account heads are ledger accounts. "On Previous Row Amount/Total" cannot be on row 1,
  needs a row id, and the row id must be below the current row. Other types cannot carry a row id. `Actual` clears the
  rate. Included-in-rate is refused for `Actual`, needs the referred rows included too, and is refused for
  `Valuation` (purchase). A disabled template cannot be the default. Saving a default clears the other default.
- **Item Tax Template**: each tax type is a ledger account of type Tax, Chargeable, Income Account, Expense Account
  or Expenses Included In Valuation, and appears once.
- **Warehouse**: with stock ledger entries: cannot change between group and ledger, cannot be deleted. A warehouse
  with stock cannot be disabled.
- **Price List**: must be for buying or selling.
- **Item**: item name defaults to the code. The stock UOM row is added at factor 1 if missing, and must be 1. UOMs
  appear once, with a factor above 0. The default warehouse is a ledger warehouse. With stock ledger entries: Maintain
  Stock and the stock UOM are fixed, and the item cannot be deleted. A standard rate on a new item creates its price in
  Standard Selling.
- **Item Price**: UOM defaults to the stock UOM and must be one of the item's UOMs. The price list must be enabled. One
  price per item, price list and UOM.
- **Company**: default accounts and cost centers are ledger rows of the company. The currency cannot change once GL
  entries exist. Name, abbreviation and country are fixed.

## Ledger checks on submit

`LedgerChecksService` runs inside the submit transaction, before any ledger row is written:

- The posting date is inside an enabled fiscal year.
- Journal Entry: the currency is the company currency; each account exists, is a ledger, and is neither disabled nor
  frozen; an income or expense line without a cost center takes the company default; a cost center must be an enabled
  ledger.
- Stock Entry: each item exists, is enabled and maintains stock; each warehouse exists, is a ledger and is enabled.

### Worked example

Company "Acme Corp". Journal entry dated in 2026, debit `Cash` 100, credit `Sales` 100.
Sales is an income account, so its row takes the default cost center:

| account | debit    | credit   | costCenter |
| ------- | -------- | -------- | ---------- |
| `Cash`  | 100.0000 | 0        | null       |
| `Sales` | 0        | 100.0000 | `Main`     |

## API

| Method | Path                        | Permission                   | Purpose                                  |
| ------ | --------------------------- | ---------------------------- | ---------------------------------------- |
| GET    | `/masters/:doctype`         | read on the doctype's module | All rows, with each link's name          |
| GET    | `/masters/:doctype/options` | any signed-in user           | Ids, names and filter flags, for pickers |
| GET    | `/masters/:doctype/:id`     | read                         | One row, with its child rows             |
| POST   | `/masters/:doctype`         | create                       | Create                                   |
| PUT    | `/masters/:doctype/:id`     | write                        | Update or rename (patch over saved row)  |
| DELETE | `/masters/:doctype/:id`     | delete                       | Delete, unless something links to it     |
| PUT    | `/company`                  | `setup` write                | Profile, currency and defaults           |

The module is the doctype's module in ERPNext: Account, Cost Center, Fiscal Year and tax templates → `accounts`;
Warehouse, Price List, Item and Item Price → `stock`; UOM and Item Group → `setup`; Customer → `selling`; Supplier →
`buying`. So a Stock User can create items and a Sales User customers, as in ERPNext.

## Screens (`morep-vue`)

- One generic list and form for every master (`src/pages/masters/`), driven by `src/modules/masters/definitions.ts`.
- Tree masters open as a tree (Chart of Accounts, Cost Center, Warehouse, Item Group) with a switch to the list view.
- Forms: ruled two-column sections, link pickers filtered as ERPNext filters them (parents are groups, postings use
  ledgers), child tables with Add Row, Delete for users with delete rights, and the audit history.
- Company: an editable form with Company Info, Accounts Settings and Cost Centers.
- Journal Entry and Stock Entry pick accounts, items and warehouses from the masters.
- Rail: Accounts (Chart of Accounts, Journal Entry, Cost Center, Fiscal Year, Taxes), Selling (Customer), Buying
  (Supplier), Stock (Item, Stock Entry, Warehouse, Item Group, UOM, Pricing).

## Acceptance scenarios

Status codes follow the API error standard (`CLAUDE.md`): a refused business rule is 400, a malformed request
(missing or ill-typed fields) is 422 with field errors, and every success is 200.

Each has a test in `test/setup.e2e-spec.ts` with the same number.

1. **Registration seeds.** A new Nigerian company has 5 root accounts, `Cash` (Cash, Asset, Balance Sheet) under
   Cash In Hand, `VAT` at 5 under Duties and Taxes, two cost centers, five warehouses, six item groups, two price
   lists, 239 UOMs, the current fiscal year, "Nigeria Tax" sales, purchase and item tax templates, and the
   company defaults set.
2. **New account.** "Petty Cash" numbered 1110 under Cash In Hand is named `1110 - Petty Cash`, Asset, Balance
   Sheet, NGN. Reusing number 1110 is refused (400); the same name again is refused (400).
3. **Parents.** No parent, a ledger parent, or a missing parent is refused (400), for accounts, warehouses and item
   groups.
4. **Protected accounts.** After posting to Cash and Sales: Cash cannot become a group (400), Sales cannot be deleted
   (400), Cash In Hand cannot become a ledger or be deleted (400), Round Off cannot be deleted (a company default,
   400). An unused account is deleted (200).
5. **Tree loops and roots.** Moving Current Assets under Cash In Hand is refused (400). Editing a root account is
   refused (400). Moving All Item Groups under Products is refused (400).
6. **Fiscal years.** 2027-01-01 to 2027-11-30 is refused (400). 2027-01-01 to 2027-12-31 is accepted. A short year
   is accepted. A year overlapping 2027 is refused (400).
7. **Journal entry checks.** An unknown account, a group account, a date outside every fiscal year, a non-company
   currency, and a frozen account are each refused (400). A valid entry posts Sales with cost center `Main` and
   Cash without one.
8. **Items.** An item with a Box row at 12 gets the Nos row at 1 first. Its standard rate 250.50 becomes a Standard
   Selling price in Nos. A non-1 stock factor, a duplicate UOM, a missing item group, and a group default warehouse
   are refused (400). After stock is received: changing the stock UOM or Maintain Stock is refused (400), renaming
   the item name is allowed, and delete is refused (400).
9. **Item prices.** A UOM the item lacks is refused (400). One price per item, list and UOM (400). A price list for
   neither side is refused (400). A disabled price list is refused (400).
10. **Stock entry checks.** An unknown item, a non-stock item, and a group warehouse are each refused (400).
11. **Warehouses.** "Shop" is named `Shop`. With stock, it cannot become a group, be disabled, or be deleted
    (400).
12. **Tax templates.** A previous-row charge on row 1, a row id not below the row, an inclusive Actual charge, a
    group account head, and a disabled default are refused (400). A second default clears the first. An inclusive
    Valuation purchase charge is refused (400). The VAT account cannot be deleted while a template uses it (400).
13. **Item tax templates.** A Cash account is refused, and the same account twice is refused (400).
14. **Company.** A group cash account or group cost center is refused (400). Tax ID and phone save. The currency can
    change before any GL entry, and not after (400).
15. **Permissions.** A Stock User creates items but not customers or accounts (403), and cannot edit the company
    (403). A Sales User creates customers but cannot delete them (403). Any user lists link options.
16. **Isolation.** Company B gets 404 for A's item and account (read, update, delete), cannot link A's item group
    (400), cannot post A's item into A's warehouse (400), and does not see A's item in its list.
17. **Audit.** A customer's create, update and delete are audited in order.
18. **Rename.** After a posting, "Cash" is renamed "Cash on Hand", then given number 1100: its id stays, the company
    default and the GL rows still point at it and show the new name. Renaming it to "Debtors" is refused (400). An
    item's code and the "Stores" warehouse are renamed, and stock still posts to them.

## Tests

- API: `test/setup.e2e-spec.ts` (17 scenarios). The isolation suite now covers all 14 setup tables.
- Web: `src/modules/masters/masters.spec.ts` (tree building, form bodies).
- Playwright: `e2e/setup.spec.ts` — the chart of accounts tree, adding an account, the company profile; an item with
  a second UOM and a selling rate, its item price, and a customer.

## Deviations

- **Names carry no company abbreviation.** ERPNext suffixes accounts, cost centers, warehouses and tax templates
  with " - ABBR" because its names are unique across companies. Here names are unique per company, so the suffix
  is dropped. `abbr` is still stored and shown.
- **Links are ids with foreign keys, not names.** ERPNext links by name and rewrites every link on a rename. Here a
  rename changes one row, and the database refuses to delete a linked row (the message names what links to it).
  The app still checks that a linked row belongs to the same company; the foreign key alone does not.
- **Renaming is editing.** ERPNext renames through a separate action. Here the name fields are ordinary form fields.
  A root account's name and number can change; its other fields cannot.
- **Drafts are not protected.** Document bodies are `jsonb`, so a master used only by a draft can be deleted; the
  draft then fails at submit. Posted ledger rows are protected by their foreign keys.
- **Standard chart for every country.** ERPNext offers country charts for some countries. Taxes come from ERPNext's
  country data, except Australia, France, Germany and Sweden, whose data is tied to their own charts (no taxes are
  seeded for them).
- **Calendar fiscal year at registration.** Add or edit fiscal years for other year starts.
- **Currency is the ISO list,** not an editable Currency table. Currency exchange rates are deferred to `selling`.
- **Deferred:** customer and supplier groups, territories, addresses and contacts; tax rules and tax categories; item
  variants, barcodes, batches and serials (in `stock`), and item defaults per company (one company per account).
