# Payment terms

Payment terms and payment schedules on quotations, sales and purchase orders and invoices; payments against a
term; receivables and payables by term. Deferred from `accounts`, built on the user's request (2026-11-19).

Reference: `erpnext/accounts/doctype/{payment_term,payment_terms_template,payment_terms_template_detail,
payment_schedule}`, `accounts/services/payment_schedule.py`, `payment_entry.py` (references with a payment term),
`accounts/report/accounts_receivable` (based on payment terms).

Code: `packages/shared/src/payment-terms.ts` (schemas, due dates, schedules, settling), `src/modules/accounts/
payment-terms-rules.ts` (masters), `src/modules/transactions/payment-schedule.ts` (schedules on documents, what is
paid on each term).

## Decisions

- **What is paid on a term is worked out, not stored.** ERPNext keeps paid and outstanding amounts on each schedule
  row and updates them from payment entries. Here a document's schedule is read with them computed from the party
  ledger: payments that name a term go to it first, everything else the invoice has been paid (payments,
  journals, credit notes, reconciliations) settles the rows oldest due first. Schedule amounts and what is paid on
  them are in the company currency, like the outstanding amount.
- **Early payment discounts are recorded, not applied.** Terms carry a discount and its validity, and schedule rows
  their discount date; a payment does not deduct the discount by itself (ERPNext books it to a company discount
  account, which this system does not have yet).
- **No "fetch terms from the order" setting.** An invoice made from an order takes the order's template; its
  schedule is worked out again from the invoice's date (ERPNext's default when the setting is off).

## Model

Masters (`/masters/:doctype`, resource `accounts`):

- **Payment Term:** `paymentTermName`, `description`, `invoicePortion` (%), `dueDateBasedOn` (Day(s) after invoice
  date, Day(s) after the end of the invoice month, Month(s) after the end of the invoice month), `creditDays`,
  `creditMonths`, `discountType` (Percentage, Amount), `discount`, `discountValidityBasedOn`, `discountValidity`.
- **Payment Terms Template:** `templateName`, `allocatePaymentBasedOnPaymentTerms`; terms rows with a
  `paymentTermId` (a row naming a term without its own portion takes the term's rule) or their own rule.

Customer and Supplier gain `paymentTermsTemplateId`. Quotation, Sales Order, Sales Invoice, Purchase Order and
Purchase Invoice gain `paymentTermsTemplateId` and a `paymentSchedule` table: `paymentTermId`, `description`,
`dueDate`, `invoicePortion`, `paymentAmount`, `basePaymentAmount`, `discountType`, `discount`, `discountDate`, and
(invoices, when read) `paidAmount` and `outstanding`. Payment entry references gain `paymentTermId`.

## Rules

- **Template:** the portions add up to 100% ("Combined invoice portion must equal 100%"); a template that allocates
  by terms needs a term on every row; two rows with the same term and rule are refused as duplicates.
- **Schedule** (on save; returns have none):
  - The document's template, else (when it has no schedule of its own) its party's: one row per term, due on the
    term's date counted from the document's date (never before it), its portion of the grand total (rounded total
    when rounding applies), in document and company currency; the last row takes what rounding leaves.
  - Typed by hand (two or more rows, no template): each with a due date and a portion, or (without portions) an
    amount; they must add up to the total ("Total Payment Amount in Payment Schedule must be equal to Grand /
    Rounded Total").
  - Otherwise one row for the whole amount, due on the invoice's due date (blank: its posting date) or the
    order's date.
  - Due dates are not before the document's date and not repeated ("Rows with duplicate due dates ..."); a
    discount date is not after its due date.
  - An invoice's due date is its last row's.
- **Mapping:** quotation → sales order → sales invoice and purchase order → purchase invoice carry the template.
- **Payments:** a reference may name a term of the invoice's schedule; what is allocated to it (over every row
  naming it) is not more than the term has outstanding ("Allocated amount {x} cannot be greater than outstanding
  amount {y} for payment term {term}"). A payment made from an invoice whose template allocates by terms has one
  reference per term still owed, oldest due first.
- **Reports:** Accounts Receivable and Payable with `basedOnPaymentTerms=true` show an invoice with a schedule as
  one row per term still owed, aged from that term's due date.

No ledger effects: schedules only decide due dates and how payments are matched.

## API

The masters above; the document routes as before; `GET /accounts/receivable` and `/accounts/payable` take
`basedOnPaymentTerms`.

## Screens

Accounts gains Payment Term and Payment Terms Template (under Settings). Customers and suppliers have a Payment
Terms Template field. Quotations, orders and invoices have a Payment Terms Template field and a Payment Schedule
table (paid and outstanding shown on invoices). Payment references have a Payment Term column. The receivable and
payable reports have a "Based on payment terms" option.

## Acceptance scenarios

Each has a test in `test/payment-terms.e2e-spec.ts` (same numbers).

1. **Schedule from the customer's template.** A 40% now / 60% in 30 days template on the customer: an invoice of
   1,000 has 400 due today and 600 in 30 days, and is due in 30 days. A typed schedule that does not add up, or
   repeats a due date, is refused; one of 250 and 750 is kept (25% and 75%). A template whose portions do not add up
   to 100% is refused.
2. **Paying a term.** 700 on the 600 term is refused; 600 on it pays it; 300 more without a term goes to the 400
   term (100 left).
3. **Allocating by terms.** After 100 on the first term, the payment made from the invoice has 300 on the first
   term and 600 on the second; submitting it pays the invoice.
4. **Receivables by term.** After 100 paid, the invoice shows 300 due today and 600 due in 30 days; without the
   option, one row of 900 due in 30 days.
5. **Orders and month-end terms.** A sales order on an end-of-month-plus-10 template is due 10 days after this
   month's end, and its invoice takes the template; a supplier's template sets a purchase invoice's schedule (40 and
   60 of 100); a debit note has no schedule.

## Deviations

- Paid and outstanding per term are computed (decision above).
- Early payment discounts are not applied to payments (decision above).
- Not built: mode of payment on terms, payment requests and orders, advances against orders reducing the schedule,
  supplier quotation schedules, the "fetch payment terms from order" setting.
