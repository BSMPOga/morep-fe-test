# Accounts

Completes accounting:

- **Journal Entries** with parties and references to invoices.
- **Payment Entries** (receive, pay, internal transfer) allocated against invoices, with deductions.
- **Payment Reconciliation** of unallocated payments and credit notes against invoices.
- **Period Closing Vouchers.**
- **Financial reports:** General Ledger, Trial Balance, Profit and Loss, Balance Sheet, Accounts Receivable and
  Accounts Payable.

Reference: `erpnext/accounts/doctype/{journal_entry,payment_entry,payment_reconciliation,period_closing_voucher}`,
`erpnext/accounts/general_ledger.py`, `erpnext/accounts/utils.py`, and
`erpnext/accounts/report/{general_ledger,trial_balance,profit_and_loss_statement,balance_sheet,accounts_receivable,accounts_payable,financial_statements.py}`,
with their tests.

## Decisions

Taken on 2026-11-16 without asking, as the user asked. All are ERPNext's defaults unless noted.

- **Outstanding is in the company currency.**
  - ERPNext keeps an invoice's outstanding amount in its party account's currency, and party accounts here are in
    the company currency.
  - Outstanding used to be stored in the invoice currency. It now comes from the ledger (below) and is in the company
    currency.
  - A foreign-currency invoice is therefore paid and allocated in the company currency, so no exchange gain or loss
    arises.
- **The party ledger is the GL.**
  - Every receivable or payable GL row already carries its customer or supplier and the voucher it is against.
  - A voucher's outstanding amount is the sum of the party rows against it, plus the allocations of submitted payment
    reconciliations. ERPNext before v14 worked out outstanding from the GL the same way.
  - Reconciling posts no GL. Since the GL is append-only, a reconciliation cannot re-point earlier rows, so it is a
    submittable document whose allocations move amounts from the payment to the invoice. Cancelling it undoes them.
  - The invoice's stored `outstandingAmount` is recomputed from this ledger whenever something posts against it.
- **Payments are in the company currency.** Bank, cash and party accounts of a Payment Entry or Journal Entry must be
  in the company currency. Foreign-currency bank accounts, exchange gain or loss on them and revaluation are deferred
  (`PLAN.md`).
- **Closing a period closes the books.** After a submitted Period Closing Voucher, no GL entry may be posted or
  reversed on or before its end date. This follows ERPNext v14's check; current ERPNext uses Accounting Periods and a
  freeze date instead. Cancelling the latest closing voucher reopens its period.
- **No unlinking.**
  - An invoice, payment or journal entry that a submitted voucher allocates against cannot be cancelled until that
    voucher is cancelled. This is ERPNext with "Unlink Payment on Cancellation of Invoice" off.
  - Unlinking would mean rewriting the append-only GL.
- **Journal Entry keeps its request shape.** The body stays `{ postingDate, lines, ... }`, with rows in `lines` as
  before (ERPNext calls them `accounts`). The rows move from the `payload` column to typed tables, and the migration
  moves existing entries.

## Model

All documents are company-scoped. The resource is `accounts`.

**Journal Entry** (`journal_entries`, `journal_entry_lines`, named `Journal Entry-YYYY-#####` as before):

| Header field                | Notes                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postingDate`               |                                                                                                                                                     |
| `voucherType`               | Journal Entry, Bank Entry, Cash Entry, Credit Card Entry, Debit Note, Credit Note, Contra Entry, Write Off Entry, Opening Entry, Depreciation Entry |
| `chequeNo`, `chequeDate`    | ERPNext's Reference No and Reference Date                                                                                                           |
| `userRemark`                |                                                                                                                                                     |
| `isOpening`                 |                                                                                                                                                     |
| `totalDebit`, `totalCredit` |                                                                                                                                                     |

Lines: `accountId`, `costCenterId`, `partyType` (Customer, Supplier), `partyId`, `debit`, `credit`, `referenceType`
(Sales Invoice, Purchase Invoice, Journal Entry), `referenceId` (the referenced document).

**Payment Entry** (`payment_entries`, `payment_entry_references`, `payment_entry_deductions`, series `ACC-PAY-`):

| Header field                                                   | Notes                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `paymentType`                                                  | Receive, Pay, Internal Transfer                                                |
| `postingDate`                                                  |                                                                                |
| `partyType`, `partyId`                                         |                                                                                |
| `paidFromId`, `paidToId`                                       | For Receive the party account to the bank or cash account; for Pay the reverse |
| `paidAmount`                                                   |                                                                                |
| `referenceNo`, `referenceDate`, `remarks`                      |                                                                                |
| `totalAllocatedAmount`, `totalDeductions`, `unallocatedAmount` | Computed                                                                       |

- References: `referenceType` (Sales Invoice, Purchase Invoice, Journal Entry), `referenceId`, `allocatedAmount`, and
  `outstandingAmount` read at save.
- Deductions: `accountId`, `costCenterId`, `amount`.

**Payment Reconciliation** (`payment_reconciliations`, `payment_reconciliation_allocations`, series `ACC-PREC-`):

- Header: `partyType`, `partyId`, `accountId` (the party account), `postingDate`.
- Allocations: `referenceType` and `referenceId` (the payment side: Payment Entry, Journal Entry, or a credit or debit
  note invoice), `invoiceType` and `invoiceId` (Sales Invoice, Purchase Invoice, Journal Entry), `allocatedAmount`.

**Period Closing Voucher** (`period_closing_vouchers`, series `ACC-PCV-`):

- `fiscalYearId`, `periodStartDate` (set), `periodEndDate`, `closingAccountHeadId`, `remarks`.

## Rules

### Every GL posting and reversal

- Refused on or before the end of the latest submitted Period Closing Voucher, except the closing voucher itself:
  "Books have been closed till the period ending on D. You cannot create, amend or cancel accounting entries till this
  date."

### Party ledger

- A party row's amount is debit − credit for a customer and credit − debit for a supplier, so a positive outstanding
  amount is owed to us (customer) or by us (supplier).
- A row is against the voucher it names; without one, it is against its own voucher.
- An invoice's own receivable row is against itself. A credit note's row is against its original invoice, or itself
  when it has none, in which case the credit note has a negative outstanding amount.

### Allocation (payments, journal references, reconciliation)

- The voucher allocated against must be submitted.
- Its party and party account must be the allocating row's.
- The allocation reduces the voucher's outstanding amount towards zero and never past it: "Row #N: Allocated Amount
  cannot be greater than outstanding amount."
- Outstanding amounts are read with the voucher locked.
- A voucher allocated against is refused cancellation while the allocating voucher is submitted: "Cannot cancel X: Y
  is allocated against it. Cancel Y first."

### Journal Entry

- At least two rows. Each row has a debit or a credit, not both and not neither: "Row N: Both Debit and Credit values
  cannot be zero".
- Totals must balance: "Total Debit must be equal to Total Credit. The difference is D".
- Accounts are enabled ledgers of the company, in the company currency.
- A Receivable or Payable account needs a party of the matching type ("Row N: Account A and Party Type P have different
  account types"). Other accounts take no party.
- Profit and Loss rows default to the company's cost center.
- References need a party.
  - A row against a Sales Invoice must be a credit, and against a Purchase Invoice a debit, in the direction that
    reduces the outstanding amount. Allocation rules apply.
  - A row against a Journal Entry needs that entry to have an unmatched row of the same account and party on the other
    side ("Against Journal Entry X does not have any unmatched debit/credit entry"). A row cannot reference its own
    entry.
- A Bank Entry needs Reference No and Reference Date.
- An Opening Entry takes no Profit and Loss account and is refused once a period has been closed.
- A Depreciation Entry is made by assets only.

### Payment Entry

- Payment type:
  - **Receive or Pay** needs a party. Its party account is the customer's receivable account or the supplier's payable
    account, defaulting to the company's.
  - **Internal Transfer** moves money between two bank or cash accounts and takes no party.
- Accounts:
  - The bank or cash side must be an account of type Bank or Cash.
  - All accounts must be in the company currency.
  - A Bank account needs Reference No and Reference Date ("Reference No and Reference Date is mandatory for Bank
    transaction").
- Party amount: for Receive it is the paid amount plus deductions; for Pay it is the paid amount minus deductions.
- References:
  - Allocated amounts are positive and reduce the reference's outstanding amount.
  - Receiving from a customer, or paying a supplier, needs a positive outstanding amount. A refund (paying a
    customer, or receiving from a supplier) needs a negative one. "Cannot receive from customer against negative
    outstanding".
  - No duplicate rows: "Row #N: Duplicate entry in References T X".
  - The total allocated may not exceed the party amount.
- What is left is unallocated, held against the payment itself (an advance) until reconciled or refunded.
- A supplier on hold for All or Payments cannot be paid.
- GL:
  - Receive: bank debit (paid amount); deductions debit; party credit, split by reference with the unallocated rest
    against the payment.
  - Pay: the same with sides swapped for the bank and party.
  - Internal Transfer: paid from credit, paid to debit.
- Made from a submitted Sales Invoice or Purchase Invoice:
  - Its party, its party account and the company's default bank account (else cash).
  - Amount = its outstanding amount, as one reference.
  - A credit note or debit note with negative outstanding becomes a refund.

### Payment Reconciliation

- Each allocation matches a payment-side voucher with negative outstanding (an unallocated payment, credit note or
  journal) to an invoice-side voucher with positive outstanding, of the reconciliation's party and account.
- An allocation is above zero and no more than either side's outstanding amount, across all rows.
- Submitting applies the allocations as of the posting date; cancelling removes them. No GL is posted.
- A draft may be saved with no allocations; submitting needs at least one.
- Get Unreconciled Entries reads the party's open vouchers and allocates payments to invoices oldest first, as
  ERPNext's Allocate does.

### Period Closing Voucher

- The period starts the day after the fiscal year's last closed period, else on the fiscal year start, and ends no
  later than the fiscal year end ("Period End Date cannot be greater than Fiscal Year End Date").
- An earlier fiscal year with GL entries must be closed first: "Previous Year is not closed, please close it first".
- No submitted closing voucher may end later: "You cannot create this document because another Period Closing Entry X
  exists after D".
- The closing account is a Liability or Equity ledger in the company currency.
- Submit posts, dated the period end, a reversal of each Profit and Loss account's balance for the period (by cost
  center), with the net to the closing account.
- Cancel is allowed for the latest closing voucher only, and reverses its GL.

### Reports

All need accounts read. Amounts are in the company currency. Each voucher row of the General Ledger, Receivable and
Payable reports shows the voucher's document.

- **General Ledger:**
  - Filters: from and to date, account, party, voucher, cost center.
  - Shows the opening balance, the entries in order with a running balance, totals and the closing balance.
  - Cancelled vouchers (original and reversal) are hidden unless asked for.
- **Trial Balance:**
  - A fiscal year (from and to dates within it). Without one, the year the to date (else today) falls in.
  - Per account: opening, debit, credit and closing. Groups roll up their children; totals sit at the foot.
  - Profit and Loss openings start at the fiscal year start, so openings balance once earlier years are closed (as in
    ERPNext).
- **Profit and Loss:**
  - A date range with a periodicity (Monthly, Quarterly, Half-Yearly, Yearly).
  - Income and Expense trees per period, and net profit.
  - Excludes Period Closing Voucher entries.
- **Balance Sheet:**
  - Balances at the end of each period for Asset, Liability and Equity trees.
  - Unclosed profit is shown as "Provisional Profit / Loss (Credit)" so that assets = liabilities + equity.
- **Accounts Receivable and Accounts Payable:**
  - As at a date (default today), for an optional party.
  - Each voucher with outstanding: invoiced, paid, credit note, outstanding, due date, age.
  - Ageing by due date in ranges 0–30, 31–60, 61–90, 91–120 and 121 and above.
  - With `groupBy=party`, a summary per party.
  - The report total equals the party accounts' GL balance.

## API

**Document routes** (`/documents/:doctype`):

- Journal Entry, Payment Entry, Payment Reconciliation and Period Closing Voucher (resource `accounts`).
- Payment Entry from Sales Invoice or Purchase Invoice: `POST /documents/Payment Entry/from/<doctype>/:name`.

**Report and lookup routes:**

| Method | Path                        | Query                                                                                                   |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------- |
| GET    | `/accounts/general-ledger`  | `fromDate`, `toDate`, `accountId`, `partyType`, `partyId`, `voucherNo`, `costCenterId`, `showCancelled` |
| GET    | `/accounts/trial-balance`   | `fiscalYearId`, `fromDate`, `toDate`                                                                    |
| GET    | `/accounts/profit-and-loss` | `fromDate`, `toDate`, `periodicity`                                                                     |
| GET    | `/accounts/balance-sheet`   | `fromDate`, `toDate`, `periodicity`                                                                     |
| GET    | `/accounts/receivable`      | `asOf`, `partyId`, `groupBy`                                                                            |
| GET    | `/accounts/payable`         | `asOf`, `partyId`, `groupBy`                                                                            |
| GET    | `/accounts/outstanding`     | `partyType`, `partyId`: the party's vouchers with outstanding amounts, for payments and reconciliation  |

## Screens

The Accounts module gains:

- Journal Entry, now with party and reference columns.
- Payment Entry.
- Payment Reconciliation, with Get Unreconciled Entries, which allocates oldest first.
- Period Closing Voucher.
- A Reports group with the six reports. Groups are indented and totals stand out.
- Party and reference fields are dynamic links: the party type, or the reference type, decides which records they
  offer.

Submitted sales and purchase invoices with outstanding amounts offer Create Payment.

## Acceptance scenarios

Each has a test in `test/accounts.e2e-spec.ts`, with the same numbers.

1. **Journal entry rules.** All checked on save, as in ERPNext.
   - A row on Debtors without a party is refused, and so is a party on Sales.
   - An unbalanced entry is refused.
   - A Bank Entry without a reference number is refused.
   - An Opening Entry with Sales is refused.
   - A customer opening balance of 500 (Debtors debit against the entry itself) shows 500 outstanding for the customer.
2. **Payment against an invoice.**
   - An invoice of 1,000.
   - A payment received of 600: GL Bank debit 600, Debtors credit 600 against the invoice. The invoice shows
     outstanding 400 and Unpaid.
   - A second payment of 400 makes it Paid, and paying 1 more against it is refused.
   - Cancelling the invoice is refused while the payments stand. Cancelling a payment brings outstanding back to 400.
3. **Deductions and advances.**
   - A customer pays 980 against a 1,000 invoice, with 20 deducted to a discount account: Debtors credit 1,000, Bank
     debit 980, discount debit 20. The invoice is Paid.
   - A payment of 300 with no reference is an advance (300 unallocated, outstanding −300 for the customer).
   - A supplier payment: an invoice of 250 paid in full.
   - A supplier on hold for Payments cannot be paid.
4. **Payment made from an invoice, and refunds.**
   - From a submitted invoice of 700 the payment comes pre-filled: Receive, the company bank, 700 against it.
   - A credit note of −100 against no invoice has outstanding −100; a refund (Pay to the customer) of 100 against it
     clears it.
   - Receiving against it is refused.
   - Internal transfer: Cash to Bank 50.
5. **Journal entry against an invoice.**
   - A write-off Journal Entry crediting Debtors 50 against an invoice of 50 settles it (Paid).
   - Over-allocating is refused, and so is a debit against a sales invoice.
6. **Reconciliation.**
   - An advance of 300 and two invoices of 200 and 150.
   - Get Unreconciled Entries lists them, and Allocate gives 200 to the first invoice and 100 to the second.
   - Submitting leaves the invoices at 0 and 50, the advance at 0, and the GL untouched.
   - Cancelling the advance is refused while the reconciliation stands. Cancelling the reconciliation restores
     everything.
7. **Period closing.**
   - Income 1,000 and expense 400 in the year: closing to Retained Earnings posts Sales debit 1,000, expense credit
     400 and Retained Earnings credit 600.
   - A Journal Entry dated in the closed year is refused, and so is a closing voucher for a later year before an
     earlier one with entries is closed.
   - Cancelling the closing voucher reopens the year.
8. **Reports.** The entries:
   - an invoice of 1,000 dated 45 days ago;
   - an invoice of 500 today, paid 300;
   - a purchase invoice of 250;
   - an expense of 400;
   - a journal entry of 77, cancelled.

   What the reports show:
   - **General Ledger** for Debtors from 10 days ago: opening 1,000, running balance 1,500 then 1,200, closing
     1,200. The cancelled entry is hidden, and shows its 4 rows when asked for.
   - **Trial Balance:** debits equal credits, and Accounts Receivable rolls up Debtors.
   - **Profit and Loss:** income 1,500, expense 650, net profit 850. Monthly periods add up to the same.
   - **Balance Sheet:** provisional profit is 850 and assets equal liabilities plus equity. Scenario 7 shows
     retained earnings after closing.
   - **Accounts Receivable:**
     - The 45-day invoice is in 31–60 and today's 200 in 0–30.
     - The total equals the Debtors GL balance, and the party summary is 1,200.
   - **Accounts Payable** shows the 250.

9. **Foreign currency invoice.** A USD invoice of 100 at 1,500 has outstanding 150,000 (company currency), and a
   payment of 150,000 settles it.
10. **Permissions.** An Accounts User submits payments. A Stock User cannot read the reports (a Sales User can, as
    ERPNext gives sales users accounts read).
11. **Isolation.** Company B gets 404 for A's payments, journals, reconciliations and closing vouchers, cannot allocate
    against A's invoices, and A's entries never appear in B's reports.

## Deviations

- **Payments in the company currency only.** There are no foreign-currency bank or party accounts, exchange gain or
  loss on payments, or exchange rate revaluation.
- **Closed periods block postings** (ERPNext v14), rather than Accounting Periods and freeze dates.
- **No unlinking on cancel.** A voucher allocated against cannot be cancelled while its allocation stands.
- **Payment Reconciliation is a submittable document**, so a reconciliation can be seen and cancelled (ERPNext has a
  tool and Unreconcile Payment).
- **Not built (deferred):**
  - Payment terms and schedules.
  - Payment requests and orders.
  - Advances against sales or purchase orders.
  - Advances pulled into invoices.
  - Bank accounts and bank reconciliation.
  - Mode of Payment.
  - Dunning.
  - Invoice discounting.
  - Deferred revenue and expense.
  - Budgets.
  - Accounting dimensions.
  - Cash flow and other reports.
  - Opening invoice tool.
  - Taxes on payments (TDS).
  - Multi-currency journals.
