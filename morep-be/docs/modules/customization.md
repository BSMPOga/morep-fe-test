# Customization

Custom fields on the standard masters and documents, form customization (property setters), and custom DocTypes
whose records are stored as documents. Built on the user's request (2026-12-09), the third platform feature (see
`docs/PLAN.md`).

Reference: Frappe (MIT), `frappe/custom/doctype/{custom_field,customize_form,property_setter}/`,
`frappe/core/doctype/doctype/` (custom DocTypes: `custom`, `istable`, `is_submittable`, `autoname`), `frappe/model/
base_document.py` (`_validate_mandatory`: "Value missing for {doctype}: {label}", `_validate_selects`,
`_validate_length`, link validation), `frappe/model/mapper.py` (mapped documents copy fields of the same name).
Studied for behaviour; nothing is copied.

Code: `src/shared/customization.ts` (schemas), `src/modules/customization/` (entities, master rules, service,
controller), the document and master routes.

## Decisions

- **Values live in one `custom` jsonb column** on every master table and document header table (user, 2026-12-09).
  Definitions live in `custom_fields`. No runtime schema changes.
- **Custom DocTypes store their records as documents** (user, 2026-12-09): `documents.payload` holds the body, and
  the document routes, lists, lifecycle, workflows and user permissions all work on them. Their fields are defined on
  the DocType itself (Frappe's DocField rows).
- **Customizable:** every master and document doctype except the access and customization doctypes (resource
  `core`). Child tables (item rows, ...) are not customizable; custom DocTypes can have child tables of their own.
- **Field types:** Data, Text, Int, Float, Currency, Check, Date, Datetime, Select, Link (to a master or a custom
  DocType), Table (custom DocTypes only, to a custom child DocType). Frappe's layout types (section and column
  breaks), HTML, attachments, Dynamic Link and the rest are not built.
- **Permissions:** custom fields, property setters and custom DocTypes are managed with `core` (System Manager). A
  custom DocType belongs to a module (one of the resources), and the module's rights apply to its records; Frappe's
  per-DocType permission rows are not built.
- **Naming:** a custom DocType's records are named from its naming series (`BOOK` makes `BOOK-2026-00001`). Frappe's
  other naming rules (by field, hash, prompt) are not built.
- **Mandatory fields** are checked when a user saves (a draft, a master), submits or applies a workflow action, as
  Frappe validates on every save. A draft made from another document, or an amendment, may start without them.
- **Form customization** (Customize Form): on master forms, a standard field's label, hidden, mandatory and default
  can be changed; the API enforces "mandatory". Document forms are written per doctype, so their standard fields keep
  their layout; custom fields show in a Custom Fields section after the body. On master forms a custom field goes
  after its "insert after" field.
- **Mapping:** a document made from another (an invoice from an order) copies the custom values whose fieldname the
  target also has, as Frappe's mapper copies fields of the same name.
- **User permissions** also check custom Link fields: in a header's or master's `custom` values, and in a custom
  DocType's body and child rows. Lists filter on them too.

## Model

- `custom_fields` (master "Custom Field", named `{doctype}-{fieldname}`): doctype, fieldname, label, fieldtype,
  options, reqd, default, insertAfter, hidden, readOnly, inListView, description, idx.
- `custom_doctypes` (master "Custom DocType", named by `docTypeName`): module, isSubmittable, isChildTable,
  namingSeries, description; child rows `custom_doctype_fields` (the field columns above, without doctype and
  insertAfter).
- `property_setters`: doctype, fieldname, property (`label`, `hidden`, `reqd`, `default`), value.
- `custom` jsonb (default `{}`) on every master and document header table.

## Rules

- **A field:** fieldname is lower case letters, digits and underscores, starting with a letter; derived from the
  label when left empty (`Shelf Number` -> `shelf_number`); unique in its doctype ("Fieldname {f} appears more than
  once" / "Custom Field {f} already exists in {doctype}"). Select needs options (one per line). Link needs a master or
  custom DocType (not a child table) as options. Table needs a custom child DocType of the company, and only custom
  DocTypes that are not child tables may have one.
- **A Custom Field's doctype** is customizable ("{doctype} cannot be customized").
- **A Custom DocType:** its name (letters, digits and spaces) is not a standard doctype, and no other custom DocType
  differs from it only in case (their URLs, `/desk/custom/{slug}`, would clash); it cannot be renamed; a child table is not submittable and has no naming series; any other needs a naming
  series (capitals, digits and dashes); it cannot be deleted while records (or a parent's Table field) use it.
- **Values** (`clean`): unknown keys are dropped; a missing key takes the field's default; Data at most 140
  characters, Text 5000; Int a whole number; Float and Currency a number (kept as text); Check true or false; Date
  `YYYY-MM-DD`; Datetime an ISO timestamp; Select one of the options; Link the id of a record of that doctype in the
  company ("{label}: {doctype} does not exist"); Table a list of rows cleaned by the child's fields. Wrong types are
  400 with the field's label.
- **Mandatory:** a field with `reqd` (or a property setter `reqd`) that is empty: 400 "Value missing for {doctype}:
  {label}" (table rows: "... {label} in row {n}").
- **Custom DocType records:** create, save, list, read, amend as documents; submit and cancel only when submittable
  ("{doctype} is not submittable"); they post nothing.

## API

- `/masters/Custom Field`, `/masters/Custom DocType`: the master routes, resource `core`.
- `GET /customization/meta/:doctype`: custom fields, property setters, and the custom DocType when it is one.
- `PUT /customization/forms/:doctype` `{ fields: [{ fieldname, label?, hidden?, reqd?, default? }] }`: replaces the
  doctype's property setters (resource `core`).
- `GET /customization/doctypes`: the company's custom DocTypes (name, slug, module, submittable, child table), for
  the desk.
- `GET /customization/customizable`: the doctypes custom fields can be added to.
- Custom DocType records: the document routes (`/documents/:doctype/...`), body in `payload`. Standard doctypes take
  and return `custom: { fieldname: value }` in their body.

## Screens

- Setup > Customization: Custom Field, Customize Form, Custom DocType, and Custom Documents (the custom DocTypes'
  lists).
- Master forms: property setters applied; custom fields after their insert-after field. Document forms: a Custom
  Fields section. Custom DocTypes: generic list (with the in-list-view fields) and form, at `/desk/custom/{slug}`.

## Acceptance scenarios

Each has a test in `test/customization.e2e-spec.ts`.

1. **Custom fields on a master.** Customer gets a mandatory Data field and a Select: saving without it is refused
   ("Value missing for Customer: Loyalty Number"), a bad option is refused, unknown keys are dropped, a default fills a
   missing key, values come back on read.
2. **Custom fields on a document.** Sales Order gets a Link to Warehouse and a Check: the values save with the draft,
   come back, are copied by amend, and a Sales Invoice made from the order copies the field the invoice also has. A
   Link to another company's warehouse is refused. Submit is refused while a mandatory custom field is empty.
3. **Customize Form.** Making Customer's Customer Group mandatory (relabelled Segment) refuses a customer without
   one ("Value missing for Customer: Segment"); the meta returns the property setters; clearing them lifts it; a
   document doctype's form cannot be customized.
4. **A custom DocType.** Library Book (module setup, series BOOK) with Title (mandatory), Pages (Int), Genre
   (Select), Shelf (Link to Warehouse): records are created, saved, listed and read as documents; submit is refused;
   wrong values are refused; a Stock User (setup read only) can read but not create.
5. **A submittable custom DocType with a child table and a workflow.** Loan Request with a Table of Loan Items:
   rows are cleaned, submit and cancel work, a workflow on Loan Request governs submit.
6. **Rules.** Bad and duplicate fieldnames, a Select without options, a Table on a standard doctype, a standard
   doctype name, a name clash, a missing naming series, renaming, deleting while records exist, a submittable child
   table, a Table to a non-child DocType, a Custom Field on a doctype that is not customizable, and managing without
   `core` are refused.
7. **User permissions.** A user allowed Warehouse Stores does not see (list) or read Library Books shelved in
   Finished Goods, nor Sales Orders whose custom warehouse field is Finished Goods.
8. **Company isolation.** Company B does not get company A's custom fields, property setters or custom DocTypes (an
   unknown doctype).

## Deviations

See the decisions. Also not built: custom fields in print formats and list columns of standard doctypes, "allow on
submit", "fetch from", "depends on" (conditional display), field-level permission levels, Customize Form for document
forms' standard fields, and exporting customizations as fixtures.
