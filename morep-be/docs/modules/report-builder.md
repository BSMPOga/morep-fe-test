# Report Builder and saved reports

Tabular reports over any doctype, built on screen and saved, and saved variants of the built-in reports. After
Frappe's Report Builder (the list's Report view) and its Report doctype. Platform feature 6 of 6 (see
`docs/PLAN.md`), built on the user's request (2026-12-09).

Reference: Frappe (MIT), `frappe/public/js/frappe/views/reports/report_view.js` and `frappe/desk/reportview.py`
(pick columns, child table columns, filters, sort, group by with Count/Sum/Average, totals row, CSV export, save
report) and `frappe/core/doctype/report/` (report types Report Builder and Custom Report, reference doctype or report,
roles, JSON settings). Studied for behaviour; nothing is copied.

Code: `src/shared/reports.ts` (schemas, operators, built-in report list, totals), `src/modules/reports/` (entity,
builder service, saved reports service, controller).

## Decisions

- **Scope** (user, 2026-12-16): both the Report Builder (any master, document or custom DocType of the company) and
  "Save As" on the 21 built-in reports (accounts, stock, manufacturing, projects), which keeps their filters and
  shown columns under a new name (Frappe's Custom Report).
- **Visibility** (user, 2026-12-16), Frappe's model: saved reports belong to the company. A user may open one if they
  may read its source (the doctype's module, or the built-in report's module) and, when the report lists roles, they
  have one of them. The creator and users with `core` write may change or delete it. The rows always follow the
  viewer's own permissions (module read and user permissions), never the creator's.
- **Columns:** the doctype's fields (name, document status for documents, "Created On", header columns, custom
  fields), and the fields of one child table at a time (each child row becomes a report row, as in Frappe). A link
  column shows the linked record's name; filters and grouping on it use the name too.
- **Filters:** field, operator, value; all must hold. Operators `=`, `!=`, `>`, `<`, `>=`, `<=`, `like`, `not like`,
  `is set`, `is not set`. Numbers and dates are checked before running. The document status is Draft, Submitted or
  Cancelled.
- **Group by:** one field, with Count, or Sum or Average of a number field. Rows are the groups, largest first.
- **Sort:** one field, ascending or descending (default: newest first).
- **Totals row:** sums the number columns of the rows shown (computed on screen, as in Frappe).
- **Paging and export:** 100 rows a page (up to 500); Export CSV fetches up to 5000 rows.

## Model

- `saved_reports`: companyId, name (unique in the company), reportType (`Report Builder` or `Custom Report`),
  referenceDoctype (Report Builder), referenceReport (a built-in report's slug, Custom Report), settings (jsonb),
  roleIds (uuid[]), createdById, createdAt, updatedAt.
- Report Builder settings: columns (field keys: `grandTotal`, `custom.po_ref`, `items.qty`), filters, sort, groupBy,
  addTotalsRow. Custom Report settings: filters (the built-in report's filter values) and hiddenColumns.

## Rules

- A Report Builder report's columns, filters, sort and group-by fields must exist on the doctype; columns may come
  from one child table only; Sum and Average need a number field.
- A Custom Report's reference report must be a built-in report.
- The name is unique in the company; roles must exist.
- Saving needs read on the source; changing or deleting needs to be the creator or have `core` write.

## API

- `GET /reports/doctypes`: the doctypes the user may build reports on.
- `GET /reports/doctypes/:doctype/fields`: the header fields and each child table's fields.
- `POST /reports/doctypes/:doctype/run`: settings plus limit and offset; returns columns, rows and the total.
- `GET /reports`: the saved reports the user may open; `GET /reports/:id`, `POST /reports`, `PUT /reports/:id`,
  `DELETE /reports/:id`.

## Screens

- Setup > Report Builder (`/desk/report-builder`): choose a doctype, pick columns (header, custom and one child
  table), add filters, sort, group by, totals row; run, page, export CSV; Save As (name, roles).
- Setup > Saved Reports (`/desk/reports`): the reports the user may open. A Report Builder report opens in the builder;
  a Custom Report opens its built-in report with its filters and columns.
- Each built-in report page: a Columns menu to hide columns, and Save As.

## Acceptance scenarios

Each has a test in `test/report-builder.e2e-spec.ts`.

1. **Columns, links, child rows.** A Sales Order report with name, customer (its name), grand total and a custom
   field; adding `items.item` and `items.qty` gives one row per item line.
2. **Filters and sort.** Filters on a number, a link (by name), the document status, `like` and `is set` narrow the
   rows; sort works; a bad number or date filter, an unknown field and a second child table are refused.
3. **Group by.** Count per customer, and Sum of grand total per customer.
4. **Masters and custom DocTypes.** A Customer report (custom field, group link) and a custom DocType's report.
5. **Permissions on rows.** A user without the module's read is refused; a user with user permissions sees only their
   records in the same saved report.
6. **Saved reports.** Save, list, open, update and delete; roles limit who sees one; only the creator or a `core`
   writer may change it; a Custom Report of General Ledger keeps its filters and hidden columns.
7. **Rules.** Duplicate name, unknown doctype or built-in report, Sum on a text field.
8. **Company isolation.** Another company's saved reports and records never show.

## Deviations

Not built: charts on reports, pivot or multiple group-by levels, editing cells in the report (Frappe's inline edit),
Query Reports and Script Reports written by users (code), scheduled email of reports (Auto Email Report), prepared
(background) reports, column widths, and `in` / `between` / timespan filters.
