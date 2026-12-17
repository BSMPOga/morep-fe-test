# Stock

Purchase receipts and delivery notes (with their returns, and the links to orders and invoices), the full stock
entry (receipt, issue, transfer, repack), stock reconciliation (including opening stock), batches with expiry, serial
numbers, and the stock reports (balance, ledger, ageing, projected quantity, batch balance). For assets: Capital Work
in Progress, assets received on purchase receipts, Asset Capitalization, and spare parts consumed by repairs.

Reference: `erpnext/stock/doctype/{purchase_receipt,delivery_note,stock_entry,stock_reconciliation,batch,serial_no,
serial_and_batch_bundle}` (validations, `services/gl_composer.py` postings, `services/billing_status.py`),
`erpnext/controllers/{buying,selling,stock}_controller.py`, `erpnext/assets/doctype/{asset_capitalization,
asset_repair}`, `asset/asset.py` (`make_gl_entries`, CWIP), `accounts/doctype/purchase_invoice/services/
expense_account.py` (asset rows), `stock/report/{stock_balance,stock_ledger,stock_ageing,stock_projected_qty}`, and the
tests beside them.

User decisions (2026-11-13): batches (with expiry) and serial numbers are in scope. A stock posting may not be dated
before the latest posted entry of its item and warehouse (no backdating, so no reposting). Valuation is FIFO (Phase 0).

## Model

Documents keep their bodies in typed tables, as in buying and selling.

| Doctype              | Header table            | Children                                                  | Series           |
| -------------------- | ----------------------- | --------------------------------------------------------- | ---------------- |
| Purchase Receipt     | `purchase_receipts`     | `purchase_receipt_items`, `purchase_receipt_taxes`        | `MAT-PRE-YYYY-`  |
| Delivery Note        | `delivery_notes`        | `delivery_note_items`, `delivery_note_taxes`              | `MAT-DN-YYYY-`   |
| Stock Entry          | `stock_entries`         | `stock_entry_items`, `stock_entry_additional_costs`       | `MAT-STE-YYYY-`  |
| Stock Reconciliation | `stock_reconciliations` | `stock_reconciliation_items`                              | `MAT-RECO-YYYY-` |
| Asset Capitalization | `asset_capitalizations` | `..._stock_items`, `..._asset_items`, `..._service_items` | `ACC-ASC-YYYY-`  |

Returns use `MAT-PR-RET-` and `MAT-DN-RET-`.

- **Purchase Receipt:** the buying header (supplier, currency and rate, price list, set warehouse, tax template,
  taxes, rounding, remarks) plus `postingDate`, `isReturn`, `returnAgainstId`, `perBilled`, `perReturned`; rows as a
  buying row (warehouse required for stock items) plus `purchaseOrderItemId`, `returnAgainstItemId`, `batchId`,
  `serialNos`, and computed `billedAmount`, `returnedQty`.
- **Delivery Note:** the selling header plus `postingDate`, `isReturn`, `returnAgainstId`, `perBilled`,
  `perReturned`; rows as a selling row plus `expenseAccountId` (cost of goods sold), `salesOrderItemId`,
  `returnAgainstItemId`, `batchId`, `serialNos`, and computed `incomingRate`, `billedAmount`, `returnedQty`.
- **Stock Entry:** `purpose` (Material Receipt, Material Issue, Material Transfer, Repack), `postingDate`,
  `fromWarehouseId`, `toWarehouseId` (defaults for the rows), `remarks`; rows `itemId`, `sWarehouseId`,
  `tWarehouseId`, `qty`, `uomId` (and its factor, `transferQty` in stock units), `basicRate`, `allowZeroValuationRate`,
  `expenseAccountId` (the difference account), `costCenterId`, `batchId`, `serialNos`, computed `basicAmount`,
  `additionalCost`, `amount`, `valuationRate`; additional costs `expenseAccountId`, `description`, `amount`; totals
  `totalOutgoingValue`, `totalIncomingValue`, `valueDifference`, `totalAdditionalCosts`.
- **Stock Reconciliation:** `purpose` (Stock Reconciliation, Opening Stock), `postingDate`, `expenseAccountId`
  (difference account), `costCenterId`; rows `itemId`, `warehouseId`, `qty`, `valuationRate`, `batchId`, `serialNos`,
  computed `currentQty`, `currentValuationRate`, `amountDifference`.
- **Asset Capitalization:** `targetAssetId` (a draft composite asset), `postingDate`, `costCenterId`; stock rows
  `itemId`, `warehouseId`, `qty`, `batchId`, `serialNos`, computed `valuationRate`, `amount`; asset rows `assetId`,
  computed `assetValue`; service rows `itemId`, `expenseAccountId`, `qty`, `rate`, computed `amount`; totals
  `stockItemsTotal`, `assetItemsTotal`, `serviceItemsTotal`, `totalValue`.

Masters (`/masters/:doctype`, resource `stock`):

- **Batch:** `batchId` (its name, unique in the company), `itemId` (a batch item), `manufacturingDate` (blank: today),
  `expiryDate` (blank: manufacturing date plus the item's shelf life, required when the item has expiry dates),
  `description`, `disabled`.
- **Serial No:** `serialNo` (its name, unique in the company), `itemId` (a serial item), `description`; read-only
  `warehouseId` and `status` (Inactive, Active, Delivered, Consumed), kept by stock postings.

Also: **Item** gains `hasBatchNo`, `createNewBatch`, `batchNumberSeries`, `hasExpiryDate`, `shelfLifeInDays`,
`hasSerialNo`, `serialNoSeries`. **Asset Category** gains `enableCwipAccounting` and
`capitalWorkInProgressAccountId`. **Company** gains `capitalWorkInProgressAccountId` and `assetReceivedButNotBilledId`
(seeded: CWIP Account, Asset Received But Not Billed). **Asset** gains `purchaseReceiptId`, `purchaseReceiptItemId`,
`isCompositeAsset`, `capitalizationId` (set when consumed by a capitalization). **Asset Repair** gains stock rows
(`itemId`, `warehouseId`, `qty`, `batchId`, `serialNos`, computed `valuationRate`, `amount`) and
`consumedItemsCost`. **Purchase Invoice rows** gain `purchaseReceiptItemId`; **Sales Invoice rows** gain
`deliveryNoteItemId`. **Stock ledger entries** gain `batchId` and `serialNos`.

## Rules

### The stock ledger (platform engine)

- **No backdating:** a posting (not a reversal) dated before the latest entry of its item and warehouse is refused:
  "Posting date {date} is before the last stock transaction of {item} in {warehouse} on {last}".
- **Batches:** a batch item's line needs a batch of that item; a non-batch item cannot have one. An issue needs the
  batch's balance in that warehouse, and a batch that has expired on the posting date cannot be issued. Batch balances
  are the sum of the ledger's quantities per batch and warehouse. Valuation stays FIFO per item and warehouse (not per
  batch).
- **Serial numbers:** a serial item's line lists exactly as many serial numbers as units (whole units). A receipt
  creates the serial numbers it names (or reuses Inactive ones of the item) and puts them in the warehouse (Active); a
  serial number already in a warehouse is refused. An issue needs each serial number in that warehouse; it leaves as
  Delivered (delivery note, sales invoice) or Consumed. A non-serial item cannot list serial numbers.
- **Automatic numbers:** on a receipt (purchase receipt, material receipt, repack target, reconciliation), a batch
  item with Create New Batch and no batch gets a new batch named from its series (default `BATCH-#####`), with
  expiry from its shelf life; a serial item with a series and no serial numbers gets that many new ones.
- **Cancelling** reverses the voucher's rows (last first): serial numbers go back (a receipt's must still be in its
  warehouse), batches with them. A receipt's FIFO layer must be untouched, as before.

### Purchase Receipt

- As a buying document: supplier enabled and not on hold, currency and rate, price list, taxes, item rows (purchase
  items; stock items need a warehouse; fixed asset items need an asset category and no warehouse; other non-stock
  items are refused), same rate per stock unit as the linked purchase order row, which must be submitted, of the same
  supplier, currency and item, and not on hold or closed. Posting date not in the future and in a fiscal year.
- **Submit:** stock rows post to the ledger at the row's valuation rate (net rate plus its share of valuation taxes,
  per stock unit). Purchase order rows' received quantity goes up (never past what was ordered).
- **Return** (made from a submitted receipt): negative quantities, against rows of that receipt, never more than
  received less already returned; the stock goes out (FIFO), the original's returned quantity and the order's
  received quantity go down. A receipt cannot be cancelled while a return or a purchase invoice is submitted against
  it, or while an asset made from it exists.
- **Billing:** a purchase invoice row may link a receipt row (same supplier, currency, item and rate); it bills that
  row (never beyond its amount) and the invoice cannot update stock. `perBilled` and the status follow.
- Status: Draft; To Bill (billed under 100%); Completed; Return Issued (all returned); Return (a return); Cancelled.

### Delivery Note

- As a selling document, with stock items needing a warehouse (non-stock items allowed, as in ERPNext); same rate as
  the linked sales order row (submitted, same customer, currency and item, not on hold or closed). The cost of goods
  sold account is the row's, else the company's default expense account.
- **Submit:** stock rows leave at FIFO; each row keeps its `incomingRate` (value per stock unit). Sales order rows'
  delivered quantity goes up (never past what was ordered). Rows not from a sales order count against the customer's
  credit limit, as on a sales invoice.
- **Return:** stock comes back at the original row's incoming rate; returned quantities as for receipts.
- **Billing:** a sales invoice row may link a delivery note row (same customer, currency, item); it bills that row
  and the invoice cannot update stock. Status as for receipts.

### Stock Entry

- Material Receipt: target warehouse per row (or the header's), a basic rate above zero unless Allow Zero Valuation
  Rate. Material Issue: source warehouse. Material Transfer: both, and different. Repack: source rows and exactly one
  target row (the finished item), which takes the issued value plus the additional costs.
- Rows: stock items only, quantity above zero, the UOM's factor. The difference account (row's, else the company's
  stock adjustment account) must be an enabled ledger and not a Stock account.
- **Values:** issued rows are valued by the ledger (FIFO); transfers arrive at exactly the value that left; a receipt
  row's value is `qty × basic rate` plus its share of the additional costs (by basic amount); the repack target's is
  the issued value plus all additional costs.
- **GL:** each ledger row debits (receipt) or credits (issue) the inventory account by its value against the row's
  difference account; additional costs credit their expense accounts. A transfer within the one inventory account
  nets to nothing and posts no GL.

### Stock Reconciliation

- Rows: stock items, one row per item, warehouse and batch; quantity and valuation rate not negative; a row whose
  quantity and rate match the current ones is dropped, and nothing changing is refused ("None of the items have any
  change in quantity or value."). Serial items list the serial numbers they should hold.
- Opening Stock: no row may already have ledger entries in its warehouse; the difference account must be a balance
  sheet account (default Temporary Opening). Stock Reconciliation: default the stock adjustment account; not a Stock
  account.
- **Posting:** the current stock (of the batch, for a batch row) is issued and the new quantity received at the new
  rate, so the balance becomes `qty × rate`; the GL posts the change against the difference account.

### Invoices that update stock

- Batch and serial items cannot be on a purchase or sales invoice that updates stock; use a receipt or a delivery
  note. Invoice rows linked to a receipt or delivery note cannot update stock.

### Assets

- **CWIP:** a category may enable CWIP accounting with a CWIP account (type Capital Work in Progress; blank takes the
  company's). Fixed asset rows of a purchase receipt debit the CWIP account (when enabled) else the fixed asset
  account, and credit Asset Received But Not Billed. A purchase invoice row of a fixed asset item linked to a receipt
  row debits Asset Received But Not Billed; otherwise the CWIP account when enabled, else the fixed asset account.
- **Asset from a purchase receipt:** as from an invoice (one per unit, the unit's net rate). Submitting an asset of a
  CWIP category that was bought (invoice or receipt) or is composite moves its cost from CWIP to the fixed asset
  account (dated its available-for-use date); cancelling the asset reverses it.
- **Composite asset:** `isCompositeAsset` assets have no purchase document; their cost comes from capitalizations and
  must be above zero to submit.
- **Asset Capitalization:** the target is a draft composite asset of the company; at least one stock, asset or service
  row. Stock rows: stock items, quantity above zero, valued by the ledger on submit. Asset rows: submitted assets, not
  the target, not disposed, not twice, the date not before their last posted depreciation; on submit each is
  depreciated to the date and taken off the books at its value (Capitalized). Service rows: non-stock, non-asset items
  with an expense account, quantity and rate above zero. **Submit:** stock out, consumed assets disposed (fixed asset
  account credited, accumulated depreciation debited), service expense credited, and the target's CWIP (when
  enabled) else fixed asset account debited with the total; the total is added to the target's cost.
  **Cancel:** refused once the target is submitted; undoes all of it.
- **Repair spare parts:** stock rows on a repair leave stock on submit (dated the completion date) at FIFO; their cost
  adds to the repair cost. Capitalized: fixed asset account debited; otherwise the stock adjustment account. Cancelling
  puts them back.

## States

- Purchase Receipt and Delivery Note: Draft, To Bill, Completed, Return Issued, Return, Cancelled.
- Stock Entry, Stock Reconciliation, Asset Capitalization: Draft, Submitted, Cancelled. Asset: also Capitalized.
- Purchase and sales order statuses now follow receipts and delivery notes.

Mappings: Purchase Order → Purchase Receipt (what is left to receive); Purchase Receipt → Purchase Invoice (what is left
to bill, keeping the order rows); Purchase Receipt → Purchase Receipt (return); Sales Order → Delivery Note; Delivery
Note → Sales Invoice; Delivery Note → Delivery Note (return); Purchase Receipt → Asset.

## Ledger effects

| Event                       | Debit                               | Credit                                     |
| --------------------------- | ----------------------------------- | ------------------------------------------ |
| Purchase receipt, stock row | Stock In Hand (ledger value)        | Stock Received But Not Billed (net amount) |
| ...valuation taxes          |                                     | each tax account its capitalized share     |
| ...rounding difference      | Stock Adjustment                    |                                            |
| Purchase receipt, asset row | CWIP or fixed asset account         | Asset Received But Not Billed              |
| Invoice of a receipt row    | SRBNB / ARBNB                       | Creditors                                  |
| Delivery note               | Cost of Goods Sold                  | Stock In Hand                              |
| Stock entry receipt / issue | Stock In Hand / difference account  | difference account / Stock In Hand         |
| Additional costs            | (in the incoming stock value)       | their expense accounts                     |
| Reconciliation              | Stock In Hand or difference account | the other                                  |
| Asset submit (CWIP)         | fixed asset account                 | CWIP                                       |
| Capitalization              | target CWIP / fixed asset account   | Stock; consumed assets; service expenses   |
| Repair spare parts          | fixed asset account (or Stock Adj.) | Stock In Hand                              |

Worked examples (the scenarios below):

- Receipt of 10 at 50 into Stores: Stock In Hand Dr 500, Stock Received But Not Billed Cr 500. Its invoice: SRBNB Dr
  500, Creditors Cr 500. The order goes To Bill, then Completed.
- Stores holds 10 at 50 then 10 at 60; a delivery of 15 at 100: Cost of Goods Sold Dr 800 (500 + 300), Stock In Hand
  Cr 800, incoming rate 53.3333. Returning 5 brings 266.67 back.
- Repack of 4 units worth 200 with 20 of additional cost into 2 units: they arrive at 110 each (220).
- Reconciling 10 at 50 (500) to 8 at 55 (440): Stock Adjustment Dr 60, Stock In Hand Cr 60.
- CWIP: a receipt of one 50,000 asset: CWIP Account Dr 50,000, Asset Received But Not Billed Cr 50,000; its invoice:
  ARBNB Dr 50,000, Creditors Cr 50,000; the asset's submit: Office Equipment Dr 50,000, CWIP Cr 50,000.
- Capitalization of 2 units at 500, an asset of 12,000 with 3,000 depreciation, and a 500 service: Stock In Hand Cr
  1,000, Office Equipment Cr 12,000, Accumulated Depreciation Dr 3,000, the service's expense account Cr 500, and the
  target's Office Equipment Dr 10,500; the target costs 10,500.

## API

The document routes for the four stock doctypes (resource `stock`) and Asset Capitalization (resource `assets`), and:

| Method | Path                | Permission   | What                                                     |
| ------ | ------------------- | ------------ | -------------------------------------------------------- |
| GET    | `/stock/balance`    | `stock` read | Stock Balance: `from`, `to`, `itemId`, `warehouseId`     |
| GET    | `/stock/ledger`     | `stock` read | Stock Ledger rows: `from`, `to`, `itemId`, `warehouseId` |
| GET    | `/stock/ageing`     | `stock` read | Stock Ageing as of `date` (0-30, 31-60, 61-90, 90+)      |
| GET    | `/stock/projected`  | `stock` read | Actual, ordered, reserved and projected quantities       |
| GET    | `/stock/batches`    | `stock` read | Batch balances per warehouse (`itemId`, `warehouseId`)   |
| GET    | `/stock/serial-nos` | `stock` read | Serial numbers in stock (`itemId`, `warehouseId`)        |

Default roles (ERPNext): Stock User gets stock read/create/write/submit/cancel. The migration grants it to existing
companies.

## Screens

A Stock rail module: Purchase Receipt, Delivery Note, Stock Entry, Stock Reconciliation; masters Item, Warehouse,
Batch, Serial No; reports Stock Balance, Stock Ledger, Stock Ageing, Stock Projected Qty. Rows of stock documents have
Batch and Serial Nos columns (serial numbers one per line). Purchase orders offer Create Purchase Receipt; receipts
offer Create Purchase Invoice, Create Return and Create Asset; sales orders offer Create Delivery Note; delivery notes
offer Create Sales Invoice and Create Return. Asset Capitalization under Assets; repairs have a Spare Parts table.

## Acceptance scenarios

Each has a test in `test/stock.e2e-spec.ts` (same numbers).

1. **Receipt and bill.** A purchase order of 10 at 50, a receipt made from it posts the entry above and the order is To
   Bill (100% received); a second receipt over the order is refused; an invoice from the receipt posts SRBNB Dr 500 /
   Creditors Cr 500, the receipt is Completed, and the order Completed; cancelling the receipt is refused while the
   invoice stands; cancelling both restores every balance.
2. **Purchase return.** Receiving 10 and returning 4 (from the receipt) takes 4 out at FIFO, the receipt shows 4
   returned, the order's received quantity drops to 6; returning 7 more is refused.
3. **Delivery and bill.** The FIFO example above; a sales order of 15 is fully delivered; an invoice from the note bills
   it without moving stock; delivering more than is in stock is refused; a return of 5 brings 266.67 back.
4. **Stock entries.** Receipt with a basic rate and additional cost, issue, transfer (no GL, value carried exactly),
   repack (the example above); a transfer to the same warehouse, a receipt without a rate, a Stock account as the
   difference account and a repack with two targets are refused; cancelling puts the stock back.
5. **Reconciliation.** The example above; nothing changing is refused; opening stock with a profit and loss account,
   or for an item that already has entries, is refused; cancelling restores 10 at 50.
6. **Batches.** Receiving batches B1 (5) and B2 (5), issuing 3 of B2 leaves B2 2; issuing 3 more of B2 is refused; a
   batch item without a batch, a batch of another item and an expired batch are refused; an item with Create New
   Batch gets one on receipt with its expiry from the shelf life.
7. **Serial numbers.** Receiving SN-1 to SN-3, delivering SN-2 (Delivered); delivering SN-2 again or a count that does
   not match the quantity is refused; receiving SN-1 again is refused; cancelling the delivery puts SN-2 back; an item
   with a serial series gets numbers on receipt.
8. **No backdating.** After a receipt dated today, a receipt dated yesterday for the same item and warehouse is refused;
   another warehouse is fine.
9. **Invoices and stock.** A batch item on an invoice that updates stock is refused; an invoice row linked to a receipt
   with Update Stock is refused.
10. **Reports.** Stock balance (opening, in, out, closing quantity and value), ledger rows with running balances,
    ageing buckets by receipt date, projected quantity (actual + ordered − reserved), batch balances; they reconcile
    with the ledger.
11. **CWIP and assets from receipts.** The CWIP example above end to end; without CWIP the receipt debits the fixed
    asset account; a receipt with an asset made from it cannot be cancelled.
12. **Asset capitalization.** The example above; the consumed asset is Capitalized; cancelling the target first is
    required to cancel the capitalization, which restores stock, the consumed asset and the target's cost.
13. **Repair spare parts.** A capitalized repair consuming 2 at 100 adds 200 to the repair cost and the asset; Stock In
    Hand Cr 200, Office Equipment Dr 200; cancelling puts the stock back.
14. **Permissions.** A Stock User can submit stock entries and receipts; a Sales User cannot create a delivery note.
15. **Isolation.** Company B gets 404 for A's receipts, entries, batches and serial numbers, and sees none of A's stock
    in its reports.

## Deviations

- **No backdating and no reposting** (user decision). Cancelling an older document puts its stock back at the end of
  the FIFO queue rather than re-valuing later entries.
- **One inventory account:** warehouses have no accounts of their own; every warehouse posts to the company's
  inventory account, so transfers post no GL.
- **Batch valuation is not batch-wise:** FIFO runs per item and warehouse across batches (ERPNext values new batches
  batch-wise by default).
- **Purchase returns leave at FIFO,** not at the original receipt's rate; any difference goes to Stock Adjustment.
- **Rounding differences on receipts** go to Stock Adjustment (ERPNext: the default expense account).
- **Repack has one target row;** stock entry types, Manufacture purposes (with `manufacturing`), subcontracting and
  in-transit transfers are not built.
- **Batch and serial items cannot be on invoices that update stock.**
- **Repair spare parts post under the repair** (ERPNext makes a separate Material Issue stock entry).
- **CWIP transfer is posted at the asset's submit,** dated its available-for-use date (ERPNext waits for that date).
- **Not built (deferred):** rejected quantities, stock reservation, inventory dimensions, item variants and reorder
  levels, closing receipts and delivery notes by hand, delivery trips, per-warehouse accounts, grouped assets and
  automatic asset creation from receipts. Quality inspection, landed costs, putaway rules, pick lists, packing
  slips and shipments came later (`stock-operations.md`).
