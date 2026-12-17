# Buying

Request for Quotation, Supplier Quotation, Purchase Order and Purchase Invoice (with debit notes), plus the supplier
fields buying needs. Purchase receipts, landed costs, material requests and payments come in later modules.

Reference: `erpnext/buying/doctype/*`, `erpnext/accounts/doctype/purchase_invoice/*` (and its `services/`),
`erpnext/controllers/buying_controller.py`, `taxes_and_totals.py`, `status_updater.py`, and their tests.

User decisions (2026-11-11): every purchase order needs a Purchase Manager's approval; documents may be in a foreign
currency with a manual exchange rate; debit notes are in scope.

## Model

Every buying document is a row in `documents` (name, docstatus, amendedFrom; the lifecycle, naming, audit and
attachments work as for every doctype) and a typed header row with the same id, plus child tables. Links are ids with
foreign keys. Child rows carry `companyId`, `parentId` (cascade) and `idx`.

| Doctype               | Header table             | Children                                                         | Series                |
| --------------------- | ------------------------ | ---------------------------------------------------------------- | --------------------- |
| Request for Quotation | `request_for_quotations` | `request_for_quotation_items`, `request_for_quotation_suppliers` | `PUR-RFQ-YYYY-#####`  |
| Supplier Quotation    | `supplier_quotations`    | `supplier_quotation_items`, `supplier_quotation_taxes`           | `PUR-SQTN-YYYY-#####` |
| Purchase Order        | `purchase_orders`        | `purchase_order_items`, `purchase_order_taxes`                   | `PUR-ORD-YYYY-#####`  |
| Purchase Invoice      | `purchase_invoices`      | `purchase_invoice_items`, `purchase_invoice_taxes`               | `ACC-PINV-YYYY-#####` |

Common header fields of the priced documents (SQ, PO, PI): `supplierId`, the date (`transactionDate`, or
`postingDate` and `dueDate` on an invoice), `currency`, `conversionRate`, `buyingPriceListId`, `setWarehouseId`,
`taxesAndChargesTemplateId`, `disableRoundedTotal`, `remarks`. Stored results: `totalQty`, `total`, `netTotal`,
`taxesAndChargesAdded`, `taxesAndChargesDeducted`, `totalTaxesAndCharges`, `grandTotal`, `roundingAdjustment`,
`roundedTotal`, and the `base*` (company currency) versions of the money fields.

Item rows: `itemId`, `qty`, `uomId`, `conversionFactor` (from the item's UOMs), `priceListRate`,
`discountPercentage`, `rate`, `itemTaxTemplateId`, `warehouseId`, `costCenterId`; results `stockQty`, `amount`,
`netRate`, `netAmount`, `base*`, `itemTaxAmount` (valuation taxes on the row, company currency) and `valuationRate`
(per stock unit). Tax rows: `chargeType`, `accountHeadId`, `rate`, `taxAmount` (input for Actual), `rowId`,
`includedInPrintRate`, `category`, `addDeductTax`, `costCenterId`, `description`; results `taxAmount`, `total`,
`baseTaxAmount`, `baseTotal`.

Extra fields:

- **Request for Quotation:** `transactionDate`, `scheduleDate`, `messageForSupplier`; items have `qty`, `uomId`,
  `warehouseId`, `scheduleDate` and no prices; suppliers have `supplierId`, `email`, `sendEmail` and `quoteStatus`
  (`Pending`, `Received`).
- **Supplier Quotation:** `validTill`, `quotationNumber`; items link `requestForQuotationItemId`.
- **Purchase Order:** `scheduleDate` on the header and each item; `approvalState` (`Draft`, `Pending Approval`,
  `Rejected`, `Approved`), `onHold`, `closed`, `perReceived`, `perBilled`; items link `supplierQuotationItemId` and keep
  `receivedQty` (stock units) and `billedAmount` (document currency).
- **Purchase Invoice:** `billNo`, `billDate`, `updateStock`, `isReturn`, `returnAgainstId` (the original invoice),
  `creditToId` (the payable account), `outstandingAmount`; items link `purchaseOrderItemId`, have `expenseAccountId`
  and keep `returnedQty`.

`gl_entries` gains `supplierId` (foreign key) and `againstVoucherType` / `againstVoucherNo` (the invoice a payable row
belongs to; a debit note's rows belong to the original invoice).

`suppliers` gains `supplierGroupId`, `country`, `payableAccountId`, `onHold`, `holdType` (`All`, `Invoices`,
`Payments`) and `releaseDate`. **Supplier Group** is a new tree master (`buying`), seeded as ERPNext does: All Supplier
Groups with Services, Local, Raw Material, Electrical, Hardware, Pharmaceutical and Distributor.

## Totals (shared engine)

`packages/shared/src/transactions.ts` computes every priced document, in the API and in the form, from ERPNext's
`taxes_and_totals`:

1. Rate: `priceListRate × (1 − discountPercentage/100)` when a list rate is given and no rate is typed. Amount =
   `rate × qty`, rounded to 2 places. Base values are `value × conversionRate`, rounded to 2.
2. Each item's tax map: its item tax template's rates replace a tax row's rate for that account.
3. Inclusive taxes (`includedInPrintRate`) are taken out of the amount first:
   `net = (amount − fixed part) / (1 + Σ inclusive fractions)`.
4. Per item and tax row, in order: Actual splits its amount by net amount (the last item takes the remainder);
   On Net Total = rate × item net; On Previous Row Amount / Total = rate × that row's item tax / running total.
   A Valuation-only row does not add to the running total; Deduct subtracts.
5. Tax rows round to 2 places; `total` is the running total. Grand total = last row's total (or net total), adjusted
   by the inclusive-tax rounding difference.
6. Added / deducted = sum of Total and Valuation-and-Total rows by Add / Deduct.
7. Rounded total = grand total to whole currency units, unless `disableRoundedTotal`. Adjustment = rounded − grand.
8. Valuation: each stock item's `itemTaxAmount` is its share of the Valuation and Valuation-and-Total rows (Deduct
   negative; the last item takes the remainder of each row); `valuationRate = (baseNetAmount + itemTaxAmount) /
stockQty`. Non-stock items have no valuation.

Worked example (ERPNext's purchase invoice test record): items 10 × 50 (Excise overridden to 10% by its item tax
template) and 5 × 150. Taxes: Shipping Actual 100 (Valuation and Total), Customs 10% On Net Total (Valuation), Excise
12% On Net Total, Education Cess 2% and S&H Cess 1% On Previous Row Amount of row 3, CST 2% On Previous Row Total of
row 5, VAT 12.5% On Net Total, Discount 10% On Previous Row Total of row 7 (Deduct).

| Row | Tax          | Amount | Total   |
| --- | ------------ | ------ | ------- |
| 1   | Shipping     | 100    | 1350    |
| 2   | Customs      | 125    | 1350    |
| 3   | Excise       | 140    | 1490    |
| 4   | Edu Cess     | 2.80   | 1492.80 |
| 5   | S&H Cess     | 1.40   | 1494.20 |
| 6   | CST          | 29.88  | 1524.08 |
| 7   | VAT          | 156.25 | 1680.33 |
| 8   | Discount (−) | 168.03 | 1512.30 |

Net total 1250, added 430.33, deducted 168.03, grand total 1512.30, rounded 1512, adjustment −0.30. Item valuation
tax 90 and 135, valuation rates 59 and 177.

## Validations

Shared (SQ, PO, PI), from `buying_controller` and `accounts_controller`:

- Supplier exists in the company and is not disabled. A supplier on hold (`All`, or `Invoices` for an invoice) whose
  release date is empty or in the future blocks submit: "Supplier X is on hold".
- At least one item. Each item exists, is enabled and is a purchase item; qty is not zero (negative only on a
  return); the UOM is one of the item's UOMs, and its conversion factor comes from the item.
- A stock item needs a warehouse (ledger, enabled) on an order, and on an invoice that updates stock.
- Currency is a 3-letter code; a foreign currency needs a conversion rate above zero; the company currency forces 1.
- Price list, tax template, item tax templates, cost centers and accounts exist in the company. Tax rows follow
  setup's tax row rules (first row cannot refer to a previous row, and so on).
- Purchase Order and RFQ: each item's `scheduleDate` (defaulting to the header's) is not before the transaction
  date.
- Purchase Invoice: the posting date is in an open fiscal year; the due date is not before the posting date; the
  payable account (supplier's, else the company default) is a Payable ledger; the expense account of a non-stock
  item (item row, else the company's default expense account) is a ledger.

Against the previous document (PI from PO, PO from SQ, SQ from RFQ): the linked row belongs to a submitted document
of the same supplier and currency (an RFQ must list the supplier). PI against PO: the order is not on hold or closed;
the rate per stock unit equals the order's (ERPNext's "maintain same rate"); the billed amount of an order row across
submitted invoices cannot exceed its amount, and the received stock qty (invoices that update stock) cannot exceed its
stock qty (allowances are 0, ERPNext's defaults).

Debit note: `isReturn` with negative quantities. With `returnAgainstId`, the original is a submitted, non-return
invoice of the same supplier, every row's item is on the original, and the returned qty per item cannot exceed what
is left to return. Without it, it is a standalone return.

## States

- Draft → Submitted → Cancelled; a cancelled document can be amended (the lifecycle from core).
- **Purchase Order approval.** Submit is refused: "Purchase Order needs approval". `request-approval` (buying write)
  moves a valid draft to `Pending Approval`, after which it cannot be edited. A Purchase Manager (`approve` permission)
  either `approve`s it (it is submitted) or `reject`s it (back to an editable draft, `Rejected`).
- **Purchase Order status:** Draft / Pending Approval / Rejected; On Hold; Closed; Completed (received and billed);
  To Receive and Bill; To Bill (received); To Receive (billed); Cancelled. Received % counts stock items only (100 with
  none). `hold` / `resume` and `close` / `reopen` change a submitted order. An order with submitted invoices cannot be
  cancelled.
- **Supplier Quotation:** Draft, Submitted, Expired (past `validTill`), Cancelled.
- **Request for Quotation:** Draft, Submitted, Cancelled. On submit each supplier with `sendEmail` and an email gets
  the request by mail. A supplier quotation made from it marks that supplier `Received` when submitted.
- **Purchase Invoice:** Draft; Return (a debit note); Debit Note Issued (returns brought it to zero); Paid
  (outstanding 0); Overdue (past due); Unpaid; Cancelled. Outstanding starts at the rounded (or grand) total; a
  submitted debit note against it reduces it, and its cancellation restores it.

Mapping endpoints create a new draft from a submitted source: RFQ → Supplier Quotation (for one of its suppliers),
Supplier Quotation → Purchase Order, Purchase Order → Purchase Invoice (the quantity not yet billed), Purchase Invoice →
Debit Note (the quantity not yet returned, as negative quantities).

## Ledger effects (Purchase Invoice)

Perpetual inventory is on (ERPNext's default for new companies). On submit, in company currency:

| Line                              | Account                                                               | Side   | Amount                         |
| --------------------------------- | --------------------------------------------------------------------- | ------ | ------------------------------ |
| Supplier                          | payable (supplier's, else company default), with supplier and invoice | Credit | base rounded (or grand) total  |
| Stock item, invoice updates stock | company default inventory account                                     | Debit  | the stock ledger value         |
| Stock item, no stock update       | Stock Received But Not Billed                                         | Debit  | base net amount + item tax     |
| Other item                        | item's expense account, else company default expense                  | Debit  | base net amount                |
| Total / Valuation-and-Total tax   | tax account head                                                      | Dr/Cr  | base tax amount (Add / Deduct) |
| Valuation share of stock items    | the valuation tax account heads                                       | Credit | capitalised part               |
| Stock value ≠ net + item tax      | company stock adjustment account                                      | Debit  | the difference                 |
| Rounding                          | company round off account and cost center                             | Debit  | rounding adjustment            |

Lines on the same account, cost center and supplier are merged and netted; a negative amount moves to the other
side (debit notes). A rounding difference of up to 0.05 from currency conversion goes to the round off account.
Profit and Loss lines take the item's cost center, else the company default. An invoice that updates stock posts a
stock ledger receipt per stock row (`stockQty` at `valuationRate`); a debit note issues the quantity (FIFO). Cancel
posts reversing GL and stock rows.

Worked example: an item PEN in Stores, 10 × 50, taxes VAT 5% On Net Total (Total) and Freight Actual 30 (Valuation
and Total, account Freight and Forwarding Charges), updating stock:

| Account                       | Debit | Credit |
| ----------------------------- | ----- | ------ |
| Stock In Hand                 | 530   |        |
| VAT                           | 25    |        |
| Creditors (supplier, invoice) |       | 555    |

Freight is debited 30 (Total) and credited 30 (capitalised), so it nets to nothing. Stock: +10 PEN in Stores at 53.

## API

All under `/documents/:doctype` (the core document routes): create, list, get (the body comes back as `payload`, with
computed fields and a `status`), save draft, submit, cancel, amend. Added:

| Method | Path                                               | Permission              | Purpose                            |
| ------ | -------------------------------------------------- | ----------------------- | ---------------------------------- |
| POST   | `/documents/Purchase Order/:name/request-approval` | buying write            | Draft → Pending Approval           |
| POST   | `/documents/Purchase Order/:name/approve`          | buying approve          | Submit it                          |
| POST   | `/documents/Purchase Order/:name/reject`           | buying approve          | Back to draft, Rejected            |
| POST   | `/documents/Purchase Order/:name/hold` · `resume`  | buying write            | On hold                            |
| POST   | `/documents/Purchase Order/:name/close` · `reopen` | buying write            | Closed                             |
| POST   | `/documents/:target/from/:source/:name`            | create on target        | A new draft mapped from the source |
| GET    | `/buying/item-details?itemId&uomId&priceListId`    | buying or accounts read | UOM factor, list rate, defaults    |

Permissions follow ERPNext: RFQ, Supplier Quotation and Purchase Order are `buying`; Purchase Invoice is `accounts`.
Default roles: Purchase User gets buying read, create, write, submit, cancel and delete (not approve) and accounts
read; Purchase Manager everything in buying, including the new `approve` action; Accounts User gets accounts read,
create, write, submit and cancel. Existing companies keep their roles.

## Screens

Desk lists and forms for the four doctypes under Buying (Purchase Invoice also under Accounts): header fields, an
items table, a taxes table that a template fills, and live totals from the shared engine. Actions per state: Request
Approval / Approve / Reject; Hold / Resume; Close / Reopen; Create Purchase Invoice, Purchase Order, Supplier Quotation
or Debit Note. Supplier Group is a tree master; the supplier form gains group, country, payable account and hold.

## Acceptance scenarios

Status codes follow the API error standard (`CLAUDE.md`): a refused business rule is 400, a malformed request
(missing or ill-typed fields) is 422 with field errors, and every success is 200.

1. **Totals engine.** Given the worked example, the engine returns the tax amounts and totals in the table above, a
   rounded total of 1512 with −0.30 adjustment, item tax 90 / 135 and valuation rates 59 / 177. With
   `disableRoundedTotal` the rounded total is 0 and the adjustment 0. An inclusive 5% On Net Total tax on one item at
   105 gives net amount 100, tax 5, grand total 105.
2. **Order approval.** A Purchase User saves an order (10 × 50 of a stock item into Stores): submit is refused (400),
   request approval moves it to Pending Approval, saving is then refused (400), and approving is refused (403). A
   Purchase Manager rejects it (Rejected, editable), the user requests again, the manager approves: submitted, status
   To Receive and Bill, grand total 500.
3. **Order validations.** A non-purchase item, a stock item without a warehouse, a schedule date before the order
   date, a zero quantity, a UOM the item does not have, and a disabled supplier are each refused (400).
4. **Invoice from an order.** From the approved order, an invoice for 4 is made and submitted: GL Stock Received But
   Not Billed debit 200, Creditors credit 200 with the supplier; the order is 40% billed. An invoice for 7 is refused
   (over billing); one for 6 completes billing (status To Receive). A rate different from the order's is refused.
   Cancelling the 6-unit invoice brings the order back to 40%. The order cannot be cancelled while an invoice is
   submitted.
5. **Invoice updating stock, with taxes.** The worked example posts the GL rows above and a stock receipt of 10 at
   53; it receives 10 on its order (status To Bill → Completed when billed too). Cancel reverses both ledgers and the
   stock balance is back to what it was.
6. **Non-stock item.** A service item 1 × 250: Cost of Goods Sold debit 250 with cost center Main, Creditors credit 250. The invoice is Unpaid with outstanding 250.
7. **Debit note.** An invoice 5 × 50 (no stock update) and a debit note of −2: GL Creditors debit 100 and Stock
   Received But Not Billed credit 100, both against the original invoice; the original's outstanding is 150; the
   return's status is Return. Returning 4 more is refused. Cancelling the debit note restores 250. A debit note
   against an invoice that updated stock issues the stock (Stock In Hand credit at the FIFO value).
8. **Foreign currency.** A supplier billing in USD at 1,500: a service item 100 USD gives base net 150,000; GL
   Cost of Goods Sold debit 150,000 and Creditors credit 150,000. A USD invoice without a rate is refused.
9. **Rounding.** One service item at 10.33: grand total 10.33, rounded 10; GL expense debit 10.33, Round Off credit
   0.33, Creditors credit 10. With rounding disabled Creditors is credited 10.33.
10. **Supplier on hold.** On hold for All: requesting approval of an order and submitting an invoice are refused. On
    hold for Invoices: orders pass, invoices are refused. A past release date lifts the hold.
11. **Hold and close.** An order on hold or closed cannot be invoiced; resume and reopen allow it again; statuses
    are On Hold and Closed.
12. **Quotation flow.** An RFQ for two suppliers is submitted (each with an email is mailed). A supplier quotation is
    made from it for one supplier (for a supplier not on it: refused), priced and submitted; the RFQ shows that
    supplier Received. A purchase order made from the quotation carries its items, rates and links. A quotation past
    its valid-till date is Expired.
13. **Permissions.** A Purchase User cannot create a purchase invoice (403); an Accounts User can. Only approve holds
    the approve permission.
14. **Isolation.** Company B gets 404 for company A's RFQ, quotation, order and invoice (read, save, submit, cancel,
    map), cannot use A's supplier or item in its own documents (400), and a raw query of the buying tables for B
    returns none of A's rows.
15. **Supplier groups.** Registration seeds All Supplier Groups and its seven children; a supplier's group must be a
    ledger group row of the company, and its payable account a Payable ledger.

## Deviations

- **Typed tables, not the document payload.** Buying documents keep their bodies in their own tables so every link
  has a foreign key; Journal Entry and Stock Entry still use the core `payload` and move when `accounts` and `stock`
  rebuild them.
- **Approval is built in**, not a configurable Workflow: one state field, three actions (user decision).
- **One inventory account.** ERPNext can give each warehouse its own account; here every warehouse posts to the
  company's default inventory account.
- **Debit notes use FIFO cost.** ERPNext returns stock at the original invoice's rate; here the issue takes FIFO
  value and any difference from the returned amount goes to Stock Adjustment.
- **Rounded totals round to whole units**, since there is no currency table with smallest fractions; each document
  can turn it off.
- **Rules use ERPNext's default settings** (maintain same rate, no over-billing or over-receipt allowance, purchase
  order not required); there is no Buying Settings screen.
- **Deferred:** purchase receipts (in `stock`), payment terms and schedules, advances and paid-on-submit invoices
  (in `accounts`), invoice hold/release, additional discounts, pricing rules, landed costs, tax withholding, provisional
  accounting, supplier scorecards, the supplier portal, drop shipping, subcontracting, last purchase rate.
