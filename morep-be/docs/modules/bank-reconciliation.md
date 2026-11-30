# Bank reconciliation

Banks and bank accounts, bank transactions (a statement's lines) matched with the payment and journal entries
that moved the money, clearance dates, statement import, Bank Clearance and the Bank Reconciliation Statement.
Deferred from `accounts`, built on the user's request (2026-11-19).

Reference: `erpnext/accounts/doctype/{bank,bank_account,bank_transaction,bank_reconciliation_tool,bank_clearance,
bank_statement_import}`, `accounts/report/bank_reconciliation_statement`.

Code: `packages/shared/src/banking.ts`, `src/modules/accounts/{banking.service.ts,banking-rules.ts}`.

## Decisions

- **Company-currency bank accounts only**, as for payments (foreign-currency bank accounts stay deferred).
- **Matching posts nothing.** It records which vouchers the bank has cleared and when. A voucher matched in full
  (over one or more transactions) is cleared on its latest transaction's date; unmatching clears the date again.
- **Statement import reads one CSV layout** (ERPNext's template columns) instead of mapping arbitrary columns or
  reading Excel and bank feeds (Plaid).

## Model

Masters (`/masters/:doctype`, resource `accounts`):

- **Bank:** `bankName`, `swiftNumber`.
- **Bank Account:** `accountName` (its name), `bankId`, `accountId` (a ledger account of type Bank, in the company
  currency, used by one bank account only), `bankAccountNo`, `iban`, `isDefault` (one per company), `disabled`.

Payment Entry and Journal Entry gain `clearanceDate`.

- **Bank Transaction** (`bank_transactions`, `bank_transaction_payments`, series `ACC-BTN-YYYY-`): `date`,
  `bankAccountId`, `deposit` or `withdrawal`, `currency` (the company's), `description`, `referenceNumber`,
  `transactionId`; computed `allocatedAmount`, `unallocatedAmount`; rows `paymentDocument` (Payment Entry, Journal
  Entry), `paymentEntryId`, `allocatedAmount`.

## Rules

- **Bank Transaction:** a deposit or a withdrawal, not both; the bank account is the company's and enabled; a
  voucher once only. Status: Pending (draft), Unreconciled (something left to match), Reconciled, Cancelled.
- **Matching** (rows typed in the draft, allocated on submit, or the `reconcile` action on a submitted one): the
  voucher is a submitted payment or journal entry of the company that moves money through the bank account's
  ledger account the same way (a deposit into it, a withdrawal out of it: "{voucher} does not deposit into Bank
  Account {account}"). It takes what is left of it (what it moved less what other transactions matched), up to
  what is left of the transaction ("... is already reconciled", "Bank Transaction {name} is already fully
  reconciled"). Fully matched: cleared on the latest date of its transactions.
- **Unreconcile** removes one voucher (its clearance date with it); **cancelling** the transaction removes all.
- A payment or journal entry cannot be cancelled while a transaction matches it ("Cannot cancel ...: it is
  reconciled with Bank Transaction {name}").
- **Matches** (`GET /accounts/bank-transactions/:name/matches`): the vouchers that could match, best first: same
  reference number (payment's Reference No, journal's Cheque No), then the exact amount, then the nearest date.
- **From a transaction:** a Payment Entry (the customer for a deposit, the supplier for a withdrawal, given in the
  request) or a Journal Entry (Bank Entry against the account given) for what is left of it.
- **Statement import** (`POST /accounts/bank-statement-import`): CSV with Date (YYYY-MM-DD), Description, Deposit,
  Withdrawal, Reference Number, Transaction ID columns (case-insensitive). Every line is checked before any is
  imported; each becomes a submitted transaction; a line matching one already imported (account, date, amounts,
  transaction ID) is skipped.
- **Bank Clearance** (`GET`/`POST /accounts/bank-clearance`): the vouchers through a bank account in a period with
  their clearance dates; dates set by hand are not before the voucher's posting date, and a voucher a transaction
  matches keeps the transaction's.
- **Bank Reconciliation Statement** (`GET /accounts/bank-reconciliation-statement`): on a date, the balance as per
  the books, the vouchers not cleared by then (deposits and payments), and the calculated bank balance (books less
  uncleared deposits plus uncleared payments).

No ledger effects.

## API

The masters, the Bank Transaction document routes with the `reconcile` (`{ vouchers }`) and `unreconcile`
(`{ paymentEntryId }`) actions (accounts write), the mappings Bank Transaction → Payment Entry (`customerId` or
`supplierId`) and → Journal Entry (`accountId`), and the four `/accounts` routes above (statement import needs
accounts submit, clearance accounts write, the rest accounts read).

## Screens

Accounts gains a Banking group: Bank Transaction, Bank Reconciliation (match suggestions on a transaction),
Bank Statement Import, Bank Clearance, Bank Reconciliation Statement, Bank, Bank Account.

## Acceptance scenarios

Each has a test in `test/banking.e2e-spec.ts` (same numbers).

1. **Bank account.** A non-Bank account, or a ledger account another bank account uses, is refused.
2. **Matching.** A deposit of 1,000 matched with a 600 payment and a 400 journal is Reconciled and both are
   cleared today; a withdrawal voucher, or a third voucher on the full transaction, is refused; the payment cannot
   be cancelled; unmatching the journal leaves 400 unreconciled and the journal uncleared; cancelling the
   transaction uncleares the payment, which can then be cancelled.
3. **Split.** A payment of 1,000 matched by deposits of 600 (yesterday) and 400 (today) is cleared only by the
   second, on today's date.
4. **Suggestions.** The voucher with the transaction's reference comes first, then the one of the same amount.
5. **Import.** Two CSV lines (one with a quoted comma) become submitted transactions; importing again skips both; a
   bad date on line 3 is refused.
6. **Vouchers from transactions.** A payment made from a deposit (with the customer) and a journal made from a
   withdrawal (against Bank Charges), each submitted and matched.
7. **Clearance and statement.** Receipts of 500 and 200 and a cheque of 80: a clearance date before the posting
   date is refused; clearing the 500 leaves books 620, uncleared deposits 200 and payments 80, calculated bank
   balance 500.
8. **Isolation and permissions.** Company B gets 404 for A's transaction and its matches and cannot use A's bank
   account; a Sales User cannot create a transaction.

## Deviations

- Company-currency bank accounts only; one CSV layout; no bank feeds (decisions above).
- Not built: bank transaction fees, party matching, matching against invoices or other bank transactions, Bank
  Guarantee, Bank Account Type and Subtype, party bank accounts, Mode of Payment.
