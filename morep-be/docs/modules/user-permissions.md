# User permissions

Record-level access: "this user works only with Warehouse Stores", "this user sees only Customer Ada Retail's
documents". A user permission names a user, a master doctype and one of its records. Once a user has user
permissions on a doctype, they see and use only the allowed records of it, and only the documents and masters that
link to allowed records. Built on the user's request (2026-12-09), the second platform feature (see `docs/PLAN.md`).

Reference: Frappe (MIT), `frappe/core/doctype/user_permission/` (the doctype, its validation, `get_user_permissions`
with descendants), `frappe/permissions.py` (`has_user_permission`: the record itself, then every link field of the
document and its child rows; `get_allowed_docs_for_doctype`), `frappe/model/db_query.py` (list filtering on the
document's own link fields), `test_user_permission.py`. Studied for behaviour; nothing is copied.

Code: `src/shared/user-permissions.ts` (schema), `src/modules/roles/` (entity, master rule, `UserPermissionsService`),
the document routes (`documents.controller.ts`), the master routes (`masters.service.ts`), the workflow inbox and
alerts (`workflow.service.ts`).

## Decisions

- **They apply to every user who has them,** System Manager included. Frappe exempts only Administrator. A user
  without user permissions is not affected.
- **Allowed doctypes are the masters** (`MASTER_DOCTYPES`): warehouses, customers, suppliers, items, cost centers,
  projects, and so on. Documents link to masters, so this is what restricts documents.
- **Not strict.** An empty link field passes (Frappe's default; its "strict user permissions" setting is not built).
- **Where they apply:**
  - document routes: lists and pages filter on the document's own (header) link fields, as Frappe's list query does;
    reading, printing, the workflow routes, submit, cancel, amend, the doctype's actions and making a document from
    another check the header and every child row; saving a draft checks the new body.
  - master routes: lists, pages and link pickers filter on the record itself and its own link fields; reading,
    updating and deleting check the same; creating and updating check the new body.
  - the workflow inbox and workflow emails leave out documents the user may not see.
- **Not covered:** reports, dashboards and the module routes beside the document and master routes (item details,
  outstanding vouchers, stock balances, bank reconciliation tools, ...). Frappe's script reports mostly do not apply
  user permissions either. The report builder (platform feature 6) will apply them.
- **A link to the same doctype is ignored** (a warehouse's parent warehouse, an account's parent account), as ERPNext
  marks parent fields "ignore user permissions". Otherwise allowing a warehouse would hide it, because its parent is
  not allowed.
- **Trees:** allowing a group allows its descendants, unless "hide descendants" is set.
- **Managed by System Manager** (resource `core`), at `/masters/User Permission`, like the rest of access.
- **Defaults:** the user's default for a doctype (the row marked default, else their only allowed row) fills empty
  required link fields of that doctype in the web forms. Frappe fills every link field of a new document; filling
  only required, empty ones never overwrites a choice.

## Model

`user_permissions` (company-owned): `userId` (User, cascade), `allow` (master doctype), `forValue` (the record's id),
`applicableFor` (a document or master doctype; empty = all doctypes), `isDefault`, `hideDescendants`. Named by id.

## Rules

- **Saving one:** `allow` is a master doctype; `forValue` is a record of it in the company ("{allow} does not
  exist"); `applicableFor`, when set, is a document or master doctype; the user is a user of the company. No two rows
  with the same user, doctype, value and applicable-for ("User permission already exists"). At most one default per
  user and doctype among rows that apply to the same doctypes ("{user} has already assigned default value for
  {allow}.").
- **Allowed records** of a doctype D, when checking a record or document of doctype X: the values of the user's rows
  for D whose `applicableFor` is empty or X, plus the descendants of each (unless it hides them). No such rows: D is
  not restricted for X.
- **A master record of doctype D** is allowed when D is not restricted or its id is allowed.
- **A link field** to doctype D (other than the record's own doctype) passes when D is not restricted, the field is
  empty, or its value is allowed. A record or document passes when every link field passes, in the header and (when
  read one at a time) in every child row.
- **Refusals** are 403: "You are not allowed to access this {X} record because it is linked to {D} '{name}' in field
  {field}" (child rows: "... in row {n}, field {field}"); a master itself: "Not allowed for {D}: {name}".
- **Lists** leave out what is not allowed; the count counts what is left.

## API

- `/masters/User Permission`: the usual master routes, resource `core`.
- `GET /user-permissions/mine`: the signed-in user's rows (`allow`, `forValue`, `applicableFor`, `isDefault`), for
  the web forms' defaults.

## Screens

- Setup > Access > User Permission: list (user, doctype, value, applicable for, default) and form; the value picker
  searches the chosen doctype.
- Link pickers everywhere show only allowed records; a required link field left empty takes the user's default.

## Acceptance scenarios

Each has a test in `test/user-permissions.e2e-spec.ts`.

1. **Warehouse.** A Stock User allowed Warehouse Stores: the warehouse picker and list show Stores only; stock
   entries into Finished Goods are left out of the list and page (and the count), reading one is a 403 naming the
   warehouse; saving a draft into Finished Goods is a 403; a draft into Stores saves, submits and lists; another user
   still sees everything.
2. **Child rows.** A document whose header passes but a row links to a refused warehouse is listed but cannot be
   read (Frappe's list filters the header only).
3. **Applicable for.** Allowed Customer A for Sales Order only: sales orders of Customer B are hidden, quotations of
   Customer B are not.
4. **Trees.** Allowed the group All Warehouses: its child warehouses are allowed. With "hide descendants": only the
   group.
5. **Masters.** Allowed Item Group Products: the item list and picker leave out items in other groups, reading one is
   a 403, and creating an item in another group is a 403.
6. **Rules.** A duplicate is refused; a second default for the same doctype is refused; a value that does not exist,
   a doctype that is not a master and an applicable-for that is not a doctype are refused; only a user with `core`
   may manage them; `GET /user-permissions/mine` returns the user's rows.
7. **Workflow.** A Purchase Manager allowed Supplier A does not get supplier B's pending order in the inbox or by
   email.
8. **Company isolation.** A user permission of company A is a 404 in company B; a value or user of another company
   is refused.

## Deviations

See the decisions: masters only as allowed doctypes, no strict mode, reports and module routes not covered, defaults
only for required empty fields. Also not built: "ignore user permissions" per field, the "User Permissions" bulk
dialog on the user form, and per-role "if owner" permissions.
