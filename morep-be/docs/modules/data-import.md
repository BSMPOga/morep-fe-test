# Data Import

Bulk creation and update of records from a CSV file, after Frappe's Data Import. Platform feature 4 of 6 (see
`docs/PLAN.md`), built on the user's request (2026-12-09).

Reference: Frappe (MIT), `frappe/core/doctype/data_import/` (`importer.py`: header mapping, rows grouped into
documents with their child rows, one document at a time with its own success or failure, the import log;
`exporter.py`: the template). Studied for behaviour; nothing is copied.

Code: `src/shared/data-import.ts` (CSV parsing, columns), `src/modules/data-import/` (entity, service, controller).

## Decisions

- **Every record goes through the normal routes' code.** Each master is created or updated with the masters
  controller's checks. Each document is created, saved and, when asked, submitted with the documents controller's
  checks. So module permissions, user permissions, master rules, document validation, custom field rules and
  workflows apply exactly as in the forms. The import itself needs only a signed-in user.
- **One record at a time.** Each record succeeds or fails on its own, and records saved before a failure stay saved
  (Frappe commits each row). A document whose body fails to save is deleted again, so no empty draft is left
  behind. A document that saves but fails to submit stays as a draft, and the log says so.
- **Runs in the request, at most 5000 data rows** (Frappe runs a background job). The answer is the finished import.
  The job queue needs Redis and gives no result to wait for; add it if larger files are needed.
- **CSV only** (UTF-8, comma separated, first row the header). XLSX is not read: no spreadsheet library is installed.
- **Doctypes:** every master, every standard document, and the company's custom DocTypes (not child tables).
- **Import types:** Insert New Records (all doctypes) and Update Existing Records (masters only, matched by the
  `name` column; only the columns in the file change, a child table column replaces that table's rows).
- **Submit after import:** an option for submittable documents.

## Columns

A column is a body field's key, as the API takes it:

- `customerName`, `creditLimit`, `isGroup`: top-level fields. A link field can be given by id (`customerGroupId`) or
  by the linked record's name, under the key without `Id` (`customerGroup`). A name is looked up in the company.
- `items.itemId`, `items.item`, `items.qty`: child table fields, `<table>.<field>`, with the same link rule.
- `custom.loyalty_number`: a custom field (on a custom DocType's records, the fields have no prefix).
- `name`: for updates, the record to update.

Values are text: empty means "not given" (the field's default applies); Check fields take 1/0, Yes/No or
true/false; whole-number fields take digits. Unknown columns are ignored with a warning.

**Rows and records:** a row with any value in a top-level column starts a new record. A row whose top-level columns
are all empty adds its child values to the record above (one more row in each child table it has values for), as
in Frappe's template.

## API

- `GET /data-import/doctypes`: the doctypes that can be imported.
- `GET /data-import/:doctype/template`: a CSV with the header row only.
- `POST /data-import/:doctype/preview` (multipart `file`): the columns (with the field each maps to, or a warning),
  the number of records, and the first 20 records as they will be sent.
- `POST /data-import/:doctype` (multipart `file`, `importType`, `submitAfterImport`): runs the import and returns
  it: status (Success, Partial Success or Error), counts and the log (for each record: its sheet rows, success, the
  record's name, or the error message).
- `GET /data-import`, `GET /data-import/:id`: the company's past imports (anyone with `core` read sees all; others
  see their own).

## Screens

Setup > Data Import: choose a doctype, download the template, choose a file, see the preview and warnings, import,
then read the log (failed rows with their messages, successful ones linking to the records). Past imports below.

## Acceptance scenarios

Each has a test in `test/data-import.e2e-spec.ts`.

1. **Masters.** A file of three customers, one with an unknown customer group name: two are created with their
   group looked up by name, the third fails with its row number and message ("Customer Group Nowhere not found");
   status Partial Success.
2. **Documents with child rows.** A file of two sales orders, the first with two item rows (the second row has only
   item columns): both are created as drafts with their rows; item and warehouse links given by name.
3. **Submit after import.** Stock entries are submitted after import; one that fails to save (a bad date) leaves no
   draft; one that saves but cannot be submitted (not enough stock) stays a draft, and the log says so.
4. **Update existing records.** Customers matched by name get a new credit limit; other fields keep their values;
   an unknown name fails.
5. **Checks still apply.** A user without create rights on the doctype imports nothing (each row fails with the
   permission message); a user with a user permission cannot import a document linked to a refused record.
6. **Custom fields and custom DocTypes.** `custom.*` columns fill custom fields (mandatory ones are enforced);
   records of a custom DocType are imported.
7. **Template, preview and limits.** The template lists the fields; the preview maps columns and warns about unknown
   ones; a file with no data rows or more than 5000 is refused; updating documents is refused.
8. **Company isolation.** Imports and link names stay in their company; another company's imports are not listed.

## Deviations

See the decisions. Also not built: XLSX, a background job with progress, retrying only the failed rows, "mute
emails", importing from Google Sheets, export of existing records (Frappe's Data Export), and updating documents.
