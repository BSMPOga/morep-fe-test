# Stock operations

Quality inspection, landed costs, putaway rules, pick lists, packing slips and shipments: the stock areas deferred
from `stock` (user request, 2026-11-17).

Reference: `erpnext/stock/doctype/{quality_inspection,quality_inspection_template,quality_inspection_parameter,
landed_cost_voucher,putaway_rule,pick_list,packing_slip,shipment}`, `stock/services/quality_inspection_service.py`,
`delivery_note/services/packing.py`, and the tests beside them.

Code: `src/modules/stock-operations/` (API), `packages/shared/src/stock-operations.ts` (schemas),
`src/modules/stock-operations/` (web). Permission resource: `stock`.

## Decisions

- **Landed cost without reposting.** ERPNext adds the charges to the receipt's valuation and reposts every later
  stock and GL entry. Our ledgers are append-only and never backdated, so a landed cost voucher posts its own rows on
  its posting date. Each receipt row's charge is split between the receipt's units still on hand and those already
  used:
  - the on-hand share is added to the value of that receipt's FIFO layer (a value-only stock ledger row);
  - the used share is booked to Stock Adjustment (where reposting would have moved it into the cost of whatever
    consumed those units).

  The charge accounts are credited with the full charge, so the total cost is the same as ERPNext's. Only the
  account that takes the used share differs.

- **Inspections match by item, not by row.** Document rows get new ids each time a draft is saved, so an inspection
  names its document, item and (optionally) batch. It covers every row of that item (and batch) in the document.
- **Putaway refuses what it cannot place.** ERPNext drops the quantity no rule can hold and shows a message. Here the
  save is refused and names the item and quantity, so a receipt never silently receives less.
- **Packing slips count by item.** For the same reason as inspections, a slip's rows name the delivery note's
  items, not its row ids.
- **Shipments record the carrier, without booking it.** ERPNext books through carrier integrations. Here the
  `book` and `track` actions record the carrier, AWB number, charge and tracking status by hand.

## Model

| Doctype             | Header table           | Children                                      | Series           |
| ------------------- | ---------------------- | --------------------------------------------- | ---------------- |
| Quality Inspection  | `quality_inspections`  | `quality_inspection_readings`                 | `MAT-QA-YYYY-`   |
| Landed Cost Voucher | `landed_cost_vouchers` | `..._receipts`, `..._items`, `..._taxes`      | `MAT-LCV-YYYY-`  |
| Pick List           | `pick_lists`           | `pick_list_items`                             | `STO-PICK-YYYY-` |
| Packing Slip        | `packing_slips`        | `packing_slip_items`                          | `MAT-PAC-YYYY-`  |
| Shipment            | `shipments`            | `shipment_delivery_notes`, `shipment_parcels` | `SHIPMENT-YYYY-` |

Masters (`/masters/:doctype`, resource `stock`):

- **Quality Inspection Parameter:** `parameter` (its name), `description`.
- **Quality Inspection Template:** `templateName`, rows `parameterId`, `numeric`, `minValue`, `maxValue` (numeric),
  `value` (the expected text, non-numeric).
- **Putaway Rule:** `itemId`, `warehouseId`, `capacity`, `uomId` (blank: stock UOM), `priority` (1 is first),
  `disable`; computed `conversionFactor`, `stockCapacity` (capacity × factor) and, when read, `freeSpace`.

Item gains `inspectionRequiredBeforePurchase`, `inspectionRequiredBeforeDelivery`, `qualityInspectionTemplateId`,
`weightPerUnit` and `weightUomId`. Purchase Receipt and Stock Entry gain `applyPutawayRule`; Stock Entry gains
`inspectionRequired`. Sales order rows gain `pickedQty`; delivery note and stock entry rows gain `pickListItemId`.
Stock ledger entries gain `adjustsId`: on a value-only row, the receipt row whose FIFO layer it revalues.

- **Quality Inspection:** `referenceType` (Purchase Receipt, Purchase Invoice, Delivery Note, Sales Invoice, Stock
  Entry), `referenceId`, `itemId`, `batchId`, `reportDate`, `sampleSize`, `inspectedBy`, `templateId`,
  `manualInspection`, `status` (typed when manual), `remarks`; readings `parameterId`, `numeric`, `minValue`,
  `maxValue`, `value`, `reading` (numbers one per line, or the observed text), `manualInspection`, `status`.
  Computed `inspectionType` (Incoming, Outgoing, In Process from the reference).
- **Landed Cost Voucher:** `postingDate`, `distributeChargesBasedOn` (Qty, Amount, Distribute Manually); receipts
  `receiptDocumentType` (Purchase Receipt, Purchase Invoice), `receiptDocumentId`, computed `supplierId`,
  `postingDate`, `grandTotal`; items (filled from the receipts' stock rows) `receiptItemId`, `itemId`,
  `warehouseId`, `qty`, `amount`, `applicableCharges` (typed when manual), `costCenterId`; taxes
  `expenseAccountId`, `description`, `amount`; computed `totalTaxesAndCharges`, and per item `onHandCharges` and
  `usedCharges` once submitted.
- **Pick List:** `purpose` (Delivery, Material Transfer), `customerId` (Delivery), `parentWarehouseId` (pick only
  under this warehouse), `pickManually`; rows `itemId`, `qty`, `uomId`, `warehouseId`, `batchId`, `serialNos`,
  `salesOrderItemId`, `pickedQty`; computed `conversionFactor`, `stockQty`, `deliveredQty`.
- **Packing Slip:** `deliveryNoteId` (a draft), `fromCaseNo`, `toCaseNo`, `grossWeightPkg`; rows `itemId`, `qty`,
  `netWeight` (per unit), `weightUomId`, `description`; computed `netWeightPkg`, `weightUomId`.
- **Shipment:** `pickupFromType` / `deliveryToType` (Company, Customer, Supplier) with `pickupPartyId` /
  `deliveryPartyId` (blank for Company), `pickupAddress`, `deliveryAddress`, contact name, phone and email for each,
  `pickupDate`, `pickupFrom`, `pickupTo` (times), `shipmentType` (Goods, Documents), `pickupType` (Pickup, Self
  delivery), `descriptionOfContent`, `valueOfGoods` (blank: the delivery notes' total); delivery notes
  `deliveryNoteId` (computed `grandTotal`); parcels `length`, `width`, `height` (cm), `weight` (kg), `count`.
  Recorded after submit: `serviceProvider`, `carrier`, `carrierService`, `awbNumber`, `shipmentAmount`,
  `trackingUrl`, `trackingStatus` (In Progress, Delivered, Returned, Lost), `trackingStatusInfo`. Computed
  `totalWeight`.

## Rules

### Quality inspection

- The reference is a draft or submitted document of the company. The item is on it, and the batch too when given.
  A purchase reference needs an item with Inspection Required before Purchase; a delivery reference needs Inspection
  Required before Delivery; a stock entry needs Inspection Required ticked. Only one live (draft or submitted)
  inspection per document, item and batch: "Item {item} on {doctype} {name} already has a Quality Inspection".
- Blank readings take the template (the one given, else the item's).
- **Status:** a numeric reading is Accepted when it has at least one value and every value is within min and max. A
  text reading is Accepted when it equals the expected value. A manual reading keeps its typed status. The
  inspection is Rejected when any reading is, else Accepted. A manual inspection keeps its typed status.
- **Submit:** Sample Size must be above zero, and each reading needs a status.
- **Cancel:** refused while its document is submitted: "Quality Inspection {name} is used by {doctype} {doc}.
  Cancel {doc} first."
- **On the documents:** these submits check every row that needs inspection:
  - purchase receipts, and purchase invoices that update stock (Inspection Required before Purchase);
  - delivery notes, and sales invoices that update stock (Inspection Required before Delivery);
  - stock entries with Inspection Required: target rows of a receipt or repack, source rows of an issue or
    transfer, and the finished row of a manufacture.

  Each such row needs a submitted inspection, and that inspection must be Accepted. Otherwise the submit is refused
  with "Row {n}: Quality Inspection is required for Item {item}", "... is not submitted ..." or "... was rejected
  ...".

### Landed cost voucher

- **Receipts:** submitted, not returns, not listed twice. A purchase invoice must update stock.
- **Rows:** each save fills the item rows from the receipts' stock rows. In manual distribution, the typed charges
  are kept, matched by receipt row.
- **Charges:** at least one. Each amount is above zero, and each account is an enabled ledger account that is not a
  Stock account.
- **Distribution:** by Qty or Amount, in proportion, with the last row taking the rounding remainder. If the basis
  totals zero, the save is refused with "Total {basis} of all items is zero. Set 'Distribute Charges Based On' to
  ...". In manual distribution, the rows must add up to the total charges.
- **Submit:** for each item row, the receipt's ledger row and its FIFO layer are found.
  - **On-hand share:** the charge × the layer's remaining qty ÷ the received qty. It posts as a value-only stock
    ledger row against that layer, on the voucher's posting date (no backdating, as for any posting).
  - **Used share:** the rest of the charge.
  - **GL:** Stock In Hand is debited the on-hand shares and Stock Adjustment the used shares. Each charge account is
    credited its amount.
- **Cancel:** refused if any revalued layer has moved since the voucher was submitted ("Cannot cancel: part of the
  stock revalued by {name} for {item} has been used"). Otherwise it reverses the value-only rows and the GL.
- A receipt cannot be cancelled while a submitted landed cost voucher names it.

### Putaway rules

- **Rule:** one per item and warehouse. The item is a stock item; the warehouse is a non-group, enabled warehouse.
  Capacity is above zero, and the capacity in stock units is not below the warehouse's current stock. Priority is
  at least 1.
- **Applying:** a purchase receipt (not a return), or a material receipt or transfer stock entry, with Apply Putaway
  Rule ticked is reworked on save:
  - Each row of an item with enabled rules is split across the rule warehouses.
  - Warehouses are taken by priority (then larger free space). A rule's warehouse is skipped when it is the row's
    source.
  - Each warehouse takes at most its free space (stock capacity − current stock). That space shrinks as rows of the
    same save use it.
  - A UOM that must be whole gets whole quantities.
  - Serial numbers are split in order.
  - Rows of items without rules keep their warehouse.
- If an item's rules cannot hold everything, the save is refused with "Putaway rules for {item} can hold only {qty};
  {left} cannot be placed".

### Pick list

- **Delivery:** needs a customer. Every row comes from a sales order row of that customer whose order is submitted
  and not on hold or closed.
- **Material Transfer:** rows have no sales order.
- **Locations** (unless Pick Manually): the rows are grouped by item, sales order row and UOM. Each group's stock
  quantity is then placed where stock is free: the warehouses under the parent warehouse, else all.
  - Batch items: batches by earliest expiry, then oldest.
  - Serial items: their serial numbers in stock, by name.
  - Other items: warehouses in the order stock first arrived.
  - Free stock is the balance less what other open pick lists hold. An open list is a submitted list whose picked
    qty is not yet delivered or transferred.
  - When an item has no free stock at all, the save is refused: "{item} is out of stock in every warehouse" (or
    "... under {parent}").
  - When some is free, it is picked and the rest is left, as in ERPNext.
- **Pick Manually:** each row needs a warehouse; the free stock (of its batch), and its serial numbers, must be
  there.
- **Submit:**
  - Picked Qty defaults to the stock qty, and must be above zero and not above it.
  - Free stock is checked again.
  - Sales order rows' picked qty goes up, never past what was ordered: "You are picking more than required quantity
    for the item {item}...".
- **Status:** Draft; Open; Partly Delivered (or Partially Transferred); Completed (everything picked has been
  delivered or transferred); Cancelled.
- **Delivery note from a pick list:** the header comes from the first sales order. Each row is what is left to
  deliver on a pick row, with its warehouse, batch and serial numbers. Submitting it adds to the rows' delivered qty,
  never past the picked qty; cancelling it takes the quantity off again.
- **Stock entry from a pick list:** a Material Transfer out of the picked warehouses, which moves the rows'
  transferred qty the same way.
- A pick list cannot be cancelled once anything on it has been delivered or transferred.

### Packing slip

- **Delivery note:** a draft of the company. A slip with no rows takes every item left to pack.
- **Rows:** items of the delivery note; quantity above zero. The total per item, with the other submitted slips,
  never exceeds the delivery note's quantity of that item: "Row {n}: Qty cannot be greater than {left} for the Item
  {item}".
- **Net weight:** blank takes the item's weight per unit × the row's conversion factor. All rows share one weight
  UOM. Net Weight = Σ net weight × qty.
- **Package numbers:** From is at least 1 (blank: one after the highest used). To defaults to From and is not below
  it. A slip may not overlap another submitted slip of the same delivery note: "Package No(s) already in use. Try
  from Package No {n}".
- **Submit:** checks all of the above again.
- **Cancel:** refused once the delivery note is submitted, except when cancelling the delivery note cancels it.
- **Delivery note:** when submitted slips exist, each packed item's packed qty must equal its quantity ("Row {n}:
  Packed Qty must be equal to Delivery Note Item Qty"). Cancelling the delivery note cancels its slips.

### Shipment

- A Customer or Supplier pickup or delivery needs its party; a Company one has none.
- Addresses and contact names are required. Pickup To is after Pickup From.
- Delivery notes are submitted, not returns, and not listed twice.
- **Value of Goods:** blank takes the delivery notes' total in company currency. It must be above zero.
- **Parcels:** at least one. Length, width, height and weight are above zero, and the count is at least 1.
- **Submit:** the pickup date must not be in the past.
- **Actions on a submitted shipment:**
  - `book` records the carrier details and sets the status to Booked;
  - `track` records the tracking status.
- **Status:** Draft, Submitted, Booked, Cancelled.

## Ledger effects

| Event                               | Debit            | Credit              |
| ----------------------------------- | ---------------- | ------------------- |
| Landed cost, on-hand share          | Stock In Hand    | each charge account |
| Landed cost, share of what was used | Stock Adjustment | each charge account |

Nothing else here posts. Inspections, putaway, pick lists, packing slips and shipments only check or record.

Worked examples (the scenarios below):

- Receive 10 at 50 (500). Deliver 4 (200). Then a landed cost voucher of 100 freight: 60 goes to the 6 units on
  hand (the layer is now worth 360) and 40 to Stock Adjustment. Freight is credited 100. Delivering the other 6 then
  costs 360 (60 each).
- Two receipt rows: 10 units worth 100 and 30 units worth 900. Charges of 80 split by Qty give 20 and 60; by
  Amount, 8 and 72.

## API

The document routes for the five doctypes and the masters above, and:

| Method | Path                              | Permission  | What                               |
| ------ | --------------------------------- | ----------- | ---------------------------------- |
| POST   | `/documents/Shipment/:name/book`  | stock write | carrier, AWB, charge, tracking URL |
| POST   | `/documents/Shipment/:name/track` | stock write | tracking status and info           |

Mappings:

- Purchase Receipt or Purchase Invoice → Landed Cost Voucher;
- Sales Order → Pick List (what is left to pick);
- Pick List → Delivery Note;
- Pick List → Stock Entry;
- Delivery Note → Shipment.

## Screens

Under Stock:

- documents: Quality Inspection, Landed Cost Voucher, Pick List, Packing Slip, Shipment;
- masters: Quality Inspection Template, Quality Inspection Parameter, Putaway Rule.

New actions:

- receipts and purchase invoices that update stock offer **Create Landed Cost Voucher**;
- sales orders offer **Create Pick List**;
- pick lists offer **Create Delivery Note** (Delivery) or **Create Stock Entry** (Material Transfer);
- delivery notes offer **Create Shipment**;
- submitted shipments offer **Book** and **Update Tracking**.

The item form gains the inspection and weight fields. Purchase receipts and stock entries gain Apply Putaway Rule.

## Acceptance scenarios

Each has a test in `test/stock-operations.e2e-spec.ts` (same numbers).

1. **Inspection on receipt.** An item with Inspection Required before Purchase. A receipt cannot be submitted
   without an inspection; a draft inspection is not enough; a rejected one is refused; an accepted one lets it
   submit. The inspection then cannot be cancelled. A second inspection for the same item is refused, and so is one
   for an item without the flag.
2. **Readings.** A template with a numeric parameter (min 5, max 10) and a text one ("Smooth") fills the readings.
   Readings 6 and 7 with "Smooth" are Accepted. A reading of 11 is Rejected. A manual inspection keeps its typed
   status. A sample size of zero cannot be submitted.
3. **Landed cost.** The worked example. Distribution by amount and by qty gives the numbers above. Manual rows that
   do not add up are refused. A Stock account as the charge account is refused. The receipt cannot be cancelled
   while the voucher stands, and the voucher cannot be cancelled once the revalued stock has moved. Cancelling one
   before that restores the values.
4. **Putaway.** Rules for Stores 1 (capacity 5, priority 1) and Stores 2 (capacity 10, priority 2). Receiving 12 is
   split 5 and 7. Receiving 20 is refused. A rule below the current stock is refused, and so is a duplicate rule.
5. **Pick list.** Stock is in two warehouses (3 and 5) and a sales order is for 6. The pick list made from the order
   picks 3 and 3. Its delivery note delivers them and the list is Completed. A second pick list for the same order
   is refused. A batch item is picked by earliest expiry. A manual pick beyond the free stock is refused. Stock held
   by an open pick list is not free to another.
6. **Packing slip.** A draft delivery note of 10. Slips for 4 (packages 1–2) and 6 (blank From becomes 3) are fine,
   and the net weight follows the item's weight. Packing 1 more is refused, and so are overlapping packages. With a
   slip for only 4 of the 10, the delivery note cannot be submitted. Cancelling the delivery note cancels its slips.
7. **Shipment.** From a delivery note, the value of goods is its total. A parcel without weight is refused, and so
   is a past pickup date at submit. `book` sets Booked with the AWB number, and `track` records Delivered.
8. **Permissions and isolation.** A Stock User can submit an inspection and a pick list; a Sales User cannot create a
   packing slip. Company B gets 404 for A's documents and cannot use A's receipts on a landed cost voucher.

## Deviations

- Landed cost is spread over on-hand and used stock instead of reposting (decision above). Asset rows of a receipt
  and stock entries are not revalued. ERPNext also handles vendor invoices and accounting dimensions on charges;
  those are not built.
- **Inspections:** matched by item and batch (decision above). Not built:
  - acceptance formulas;
  - parameter groups;
  - the "Warn" settings (every check stops the submit);
  - inspections after purchase or delivery;
  - job card inspections.
- Putaway refuses what cannot be placed (decision above), and does not split rejected quantities.
- **Pick lists:** not built: Material Transfer for Manufacture, product bundles, scan mode, over-picking allowance,
  and stock reservation. A delivery pick list has one customer.
- Packing slips count by item (decision above). Packed product bundle items are not handled.
- **Shipments:** no carrier integration (decision above), no parcel templates, and no address or contact masters
  (the addresses are text).
