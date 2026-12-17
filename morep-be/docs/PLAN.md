# Plan

Status: **approved.** Built in module order. See `PROGRESS.md` for what is done.

## Business

A software company that sells this ERP to organizations. Each organization registers its own company and uses only its own data.

- One company = one registered account. One shared database, with every company-owned row scoped by `company_id`.
- All countries and currencies are allowed.
- Taxes follow ERPNext's standard tax rules per country (tax templates, tax rules).

## Decisions (from the Phase 0 answers)

| Topic                            | Decision                                                                                         | Source                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Stock valuation                  | FIFO                                                                                             | ERPNext default (setup wizard sets `valuation_method = "FIFO"`) |
| Tax treatment                    | Standard ERPNext tax rules                                                                       | User                                                            |
| Authentication                   | Email + password, JWT access token, refresh tokens                                               | User                                                            |
| SSO                              | Not needed now                                                                                   | User                                                            |
| File uploads                     | Cloudinary; private (`authenticated`) delivery with signed URLs; `public_id` prefixed by company | User                                                            |
| Roles and permissions            | ERPNext default roles, seeded per company                                                        | ERPNext default                                                 |
| Naming series and other defaults | Follow ERPNext default format                                                                    | User                                                            |
| Companies                        | Each company registers itself                                                                    | User                                                            |
| Batches and serials              | In scope, per ERPNext default                                                                    | Assumed, see Open questions                                     |
| Day-one processes                | All nine modules in the module order below                                                       | Assumed, see Open questions                                     |

## Scope and module order

Built in this order. Each module's dependencies are built before it. The gate in the build prompt applies to each module.

| #   | Module                | Depends on | Main DocTypes (ERPNext reference)                                                                                                                                                                                                                       |
| --- | --------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `core` and `platform` | nothing    | Company, user, role, naming series, audit log; GL Entry, Stock Ledger Entry (engines)                                                                                                                                                                   |
| 2   | `setup`               | 1          | Company, Fiscal Year, Currency, UOM, Account (chart), Cost Center, Item Tax Template, Sales/Purchase Taxes and Charges Template, Item, Item Group, Warehouse, Customer, Supplier, Price List                                                            |
| 3   | `buying`              | 2          | Supplier Quotation, Purchase Order, Purchase Invoice, Request for Quotation                                                                                                                                                                             |
| 4   | `selling`             | 2          | Quotation, Sales Order, Sales Invoice, Pricing Rule                                                                                                                                                                                                     |
| 5   | `assets`              | 2, 3       | Asset Category, Asset, Asset Depreciation Schedule, Asset Movement, Asset Repair, Asset Value Adjustment, Asset Maintenance (with Team and Log), Location, Employee (minimal)                                                                           |
| 6   | `stock`               | 2, 3, 4    | Purchase Receipt, Delivery Note, Stock Entry, Stock Reconciliation, Batch, Serial No, Stock Balance and Ledger reports, Bin; for assets: Capital Work in Progress, assets from Purchase Receipts, Asset Capitalization, spare parts consumed by repairs |
| 7   | `manufacturing`       | 2, 3, 6    | Workstation, Operation, Routing, BOM, Work Order, Job Card, Production Plan, Material Request                                                                                                                                                           |
| 8   | `projects`            | 2, 7, 6    | Project, Task, Task Depends On, Timesheet, Activity Type, Activity Cost                                                                                                                                                                                 |
| 9   | `accounts` (complete) | 3, 4, 5    | Payment Entry, Journal Entry, Payment Reconciliation, Period Closing Voucher, GL / Trial Balance / P&L / Balance Sheet / Receivable / Payable reports                                                                                                   |

Cross-module links are built in the later module that owns the target (for example, Purchase Receipt links are added in `stock`, not `buying`). This keeps every module buildable without the ones after it.

## Fields

Each module's Study step (in the build prompt's per-module loop) takes the ERPNext JSON fields for its DocTypes, trims them to what is in scope, and writes the result to `docs/modules/<module>.md`. The per-DocType field lists are therefore not fixed here.

## Deferred

Not built unless the user asks. Each item is an ERPNext area outside the nine modules above.

- HR and payroll (Employee, Attendance, Salary, Leave, and similar)
- CRM (Lead, Opportunity, Campaign)
- Point of sale (POS Invoice, POS Profile, POS Closing)
- Subscriptions, loyalty programs, and dunning
- Bank feeds (Plaid and similar); bank reconciliation itself is built (`docs/modules/bank-reconciliation.md`)
- Budgets, shareholders, and multi-level accounting dimensions beyond cost centers
- Maintenance schedules (subcontracting is built in manufacturing; quality inspection in stock operations)
- Website, portal, SMS, and email digest
- Billing and subscription plans for the SaaS itself
- A user in more than one company
- Multi-tenancy (one database per tenant). RLS as a company backstop is a separate open question (item 4).
- SSO
- Multi-currency exchange-rate revaluation (basic exchange rates only, unless the user asks)
- Assets: splitting and grouped assets, finance books, daily pro-rata and shift-based depreciation, manual depreciation, Asset Activity, maintenance ToDo assignments and emails, and reversals dated on the cancel date (with period closing).
- Manufacturing: built (`docs/modules/manufacturing-extended.md`); still deferred: the items listed under its Deviations.
- Accounts: foreign-currency bank and party accounts, exchange gain or loss on payments and revaluation, payment requests and orders, advances against orders and pulled into invoices, Mode of Payment, dunning, invoice discounting, deferred revenue and expense, budgets, accounting dimensions, cash flow and other reports, the opening invoice tool, taxes on payments (TDS), multi-currency journals, unlinking payments on cancel, Accounting Periods and freeze dates.
- Projects: built (`docs/modules/projects-extended.md`); still deferred: a customer portal, ToDo assignments, payroll beyond timesheet-based slips, dimensions other than project.
- Stock: rejected quantities, stock reservation, inventory dimensions, item variants and reorder levels, stock entry types, subcontracting and in-transit transfers, closing receipts and delivery notes by hand, per-warehouse accounts, batch-wise valuation, backdated postings with reposting, automatic asset creation from receipts.

## Platform features (2026-12-09, user request)

Frappe framework features that ERPNext gets for free, re-implemented here. Built in this order, one at a time, each
through the per-module loop and gate, with the user's approval before the next:

| #   | Feature                  | Spec                       | Why this order                                             |
| --- | ------------------------ | -------------------------- | ---------------------------------------------------------- |
| 1   | Workflow engine          | `docs/modules/workflow.md` | Replaces the built-in order approval; notifications use it |
| 2   | Record-level permissions | `user-permissions.md`      | Import and reports must respect them                       |
| 3   | Custom fields, DocTypes  | `customization.md`         | Import, notifications and reports must see custom fields   |
| 4   | Data import              | `data-import.md`           |                                                            |
| 5   | Notifications            | `notifications.md`         | Fires on workflow transitions and custom fields            |
| 6   | Report builder           | `report-builder.md`        |                                                            |

Decisions (user, 2026-12-09):

- Custom field values live in one `custom` jsonb column per customizable table; field definitions live in a table.
  No runtime schema changes.
- Full custom DocTypes: their records are stored as documents (jsonb body), with generic list and form screens.
- Workflows replace the built-in purchase and sales order approval (seeded workflows that behave the same).
- Notifications go by email (ZeptoMail) and to an in-app bell.

## Closing the ERPNext gaps (2026-12-17, user request)

The user asked to close every gap with ERPNext. They are built one at a time in this order, each going through the
per-module loop and gate and needing the user's approval before the next starts. Decisions (user, 2026-12-17):
platform features first, then the business modules, then the gaps inside the modules already built. Regional
packs are skipped. Website, portal, shopping cart, telephony and bank feeds are excluded for now. Multi-company is
in scope; one database per tenant is not.

Platform:

1. Multi-company (`docs/modules/multi-company.md`): a user can belong to several companies; companies form a tree.
   A parent's System Manager manages users, settings and module toggles of every company below it.
2. Comments, assignments (ToDo) and the document timeline
3. Document sharing with named users
4. Version history (field-level changes) on documents and masters
5. Print format designer
6. Workspaces and dashboards (number cards, charts)
7. Auto Repeat (recurring documents)
8. Webhooks and per-user API keys
9. Two-factor authentication
10. Email inbox and Communication records linked to documents
11. Assignment rules and auto email reports
12. Translations (i18n)

Business modules: 13 CRM, 14 HR and payroll, 15 Point of sale, 16 Support, 17 Maintenance schedules and visits,
18 Quality management, 19 Subscriptions, loyalty and dunning.

Gaps inside built modules: 20 accounts, 21 stock, 22 assets, 23 projects and manufacturing (each from the Deferred
list above).

Not planned: server and client scripts. Running user-written code inside the API is a security risk, so they stay
out unless the user asks for them.

## Open questions

These are assumptions to confirm with the user before `setup` is built:

1. Confirm that all nine modules are in scope on day one.
2. Resolved (2026-11-14): batches and serial numbers are in scope; stock postings cannot be backdated.
3. Resolved: customer and supplier masters are per company, since each company is its own account.
4. Resolved (2026-11-11): purchase orders always need a Purchase Manager's approval; buying documents may use a foreign currency with a manual exchange rate; debit notes are in `buying`.
5. Add Postgres row-level security as a database backstop to the app-layer `company_id` filter? Recommended, before `setup` adds more tables. Details in `docs/PROGRESS.md` Open questions.

## Next

0. If the user approves open question 4: add RLS policies to every company-owned table, and set `app.company_id` per request and per job.
1. All nine modules are built and approved (`accounts` on 2026-11-19).
   Stock operations (quality inspection, landed costs, putaway rules, pick lists, packing slips, shipments) is built
   and approved (2026-11-19, `docs/modules/stock-operations.md`); its own deferred items are listed there.
2. Built on request and awaiting approval (2026-11-20): payment terms, bank reconciliation, projects (extended) and
   manufacturing (extended). Next: the user's call among the deferred items below and open question 5 (row-level
   security).
3. Platform features (2026-12-09): all six built and approved (1 on 2026-12-13, 2–6 on 2026-12-17). See "Platform features" above.
