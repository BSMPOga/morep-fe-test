# Manufacturing (extended)

The manufacturing items deferred from `manufacturing`, built on the user's request (2026-11-19).

Reference: `erpnext/manufacturing/doctype/{workstation,workstation_type,operation,bom,bom_update_tool,work_order,
job_card,plant_floor,downtime_entry,blanket_order,sales_forecast,master_production_schedule,production_plan}`,
`stock/doctype/{item_alternative,material_request}`, `subcontracting/doctype/{subcontracting_order,
subcontracting_receipt}`, `manufacturing/report/{work_order_summary,bom_stock_report,job_card_summary,
downtime_analysis,production_analytics,bom_explorer}`.

Code: `src/modules/manufacturing/` (`manufacturing-extended.service.ts` for the new documents and tools,
`capacity.ts` for scheduling, `manufacturing-reports.service.ts`, `manufacturing-rules.ts` for the new masters),
schemas in `packages/shared/src/manufacturing.ts`.

## Decisions

- **Separate material consumption without a WIP account.** A Material Consumption for Manufacture entry takes raw
  materials out of the work-in-progress warehouse against Stock Adjustment, and the work order keeps what they
  cost. Its later Manufacture entries take their share of that cost back:
  - the share is the cost × the entry's quantity ÷ what the order still had to make;
  - the share is added to the finished goods' value and credited back to Stock Adjustment.

  The pair nets to nothing in profit and loss, and the finished goods carry every material.

- **Capacity planning on submit.** A submitted work order's operations are given planned start and end times:
  - one after another, from the planned start date;
  - within each workstation's working hours (all day when it has none);
  - never more at once than the workstation's production capacity, counting the other open work orders;
  - with no slot within 30 days, the submit is refused.

  Job cards take those times.

- **Process loss** reduces the finished quantity of a Manufacture entry (the order's quantity still counts as
  produced, as in ERPNext); the lost units carry no value of their own.
- **Subcontracting.**
  - A Subcontracting Order names the supplier, a supplier warehouse, the finished goods (each with its BOM and the
    service rate) and the raw materials to supply.
  - A Send to Subcontractor stock entry moves those materials to the supplier warehouse.
  - A Subcontracting Receipt consumes them there and receives the finished goods. Their value is the materials plus
    the service; the service is credited to the company's operating cost account (Expenses Included In Valuation),
    which the supplier's invoice for the service then debits.
  - A purchase order is not required.
- **Master Production Schedule** plans, per item and date, the larger of what submitted sales orders still have to
  deliver and what submitted sales forecasts expect; a Production Plan is made from it.

## Model

Masters (resource `manufacturing` unless noted):

- **Workstation Type:** `workstationType`, the four hour rates, `description`. Workstation gains
  `workstationTypeId` (its blank rates take the type's), `plantFloorId`, and `workingHours` rows (`startTime`,
  `endTime`).
- **Operation** gains `subOperations` rows (`operationId`, `timeInMins`), and computed `totalOperationTime`.
- **Item Alternative** (resource `stock`): `itemId`, `alternativeItemId`, `twoWay`.
- **Plant Floor:** `floorName`, `warehouseId`; read with its workstations and each one's status (Production when a
  job card is running, Off when a downtime is open, else Idle).
- **Downtime Entry:** `workstationId`, `operatorId` (employee), `fromTime`, `toTime` (blank: still down),
  `stopReason`, `remarks`; computed `downtime` (minutes).

Documents:

- **BOM** gains `processLossPercentage`, `isPhantomBom`; rows gain `allowAlternativeItem`. An operation row's blank
  time takes the operation's total sub-operation time.
- **Work Order** gains:
  - `processLossQty`;
  - `closed` (status Closed);
  - `consumedMaterialCost` and `capitalizedMaterialCost` (separate consumption);
  - `materialRequestItemId`.

  Its operations gain `plannedStartTime`, `plannedEndTime`, `actualOperatingCost`. Job Card gains
  `expectedStartTime`, `expectedEndTime`.

- **Stock Entry** purposes gain Material Consumption for Manufacture and Send to Subcontractor; it gains
  `subcontractingOrderId`. Its rows gain `originalItemId` (an alternative's BOM item) and `materialRequestItemId`.
- **Material Request** rows gain `orderedQty` from stock entries and work orders, as from purchase orders.
- **Subcontracting Order** (`SC-ORD-YYYY-`):
  - `supplierId`, `transactionDate`, `supplierWarehouseId`;
  - finished rows `itemId`, `bomId`, `qty`, `rate` (service per unit), `warehouseId`, computed `amount`,
    `receivedQty`;
  - supplied rows (from the BOMs) `itemId`, `requiredQty`, `suppliedQty`, `consumedQty`, `sourceWarehouseId`.
- **Subcontracting Receipt** (`MAT-SCR-YYYY-`): `subcontractingOrderId`, `postingDate`; rows `orderItemId`, `qty`,
  `warehouseId`, computed `rmCostPerQty`, `serviceCostPerQty`, `amount`; computed consumed rows `itemId`, `qty`,
  `amount`.
- **Blanket Order** (`MFG-BLR-YYYY-`): `blanketOrderType` (Selling, Purchasing), `customerId` or `supplierId`,
  `fromDate`, `toDate`; rows `itemId`, `qty`, `rate`, computed `orderedQty`. Sales and purchase order rows gain
  `blanketOrderId`.
- **Sales Forecast** (`SAL-FCST-YYYY-`): `fromDate`, `toDate`, `warehouseId`; rows `itemId`, `deliveryDate`,
  `forecastQty`.
- **Master Production Schedule** (`MPS-YYYY-`): `fromDate`, `toDate`, `warehouseId`; computed rows `itemId`,
  `deliveryDate`, `salesOrderQty`, `forecastQty`, `plannedQty`, `bomId`.

## Rules

### Workstations and operations

- A workstation's blank hour rates take its type's. Working hours: each end after its start; they do not overlap.
- Sub-operations: an operation is not its own sub-operation, each sub-operation is listed once, and each time is
  above zero.

### Work orders, BOMs and job cards

- **Phantom BOM:** never used by a work order itself. When a BOM row's item has a default phantom BOM (or the row
  names a phantom BOM), explosion goes through it even for single-level work orders.
- **Alternative items:** a work order's transfer, consumption or manufacture row may carry an alternative of a BOM
  item when that BOM row allows it. The alternative must be an Item Alternative of the item (either way when two-way).
  It counts against the original item (`originalItemId`).
- **Process loss:** the work order's `processLossQty` = qty × the BOM's percentage. A Manufacture's finished row
  = For Quantity less its share of the loss.
- **Close** (action, manufacturing write): an In Process or Not Started order becomes Closed. No more stock
  entries or job cards are allowed; it cannot be resumed or cancelled.
- **Material Consumption for Manufacture:** source rows from the work-in-progress warehouse. Each consumes a work
  order item (never more than what was transferred less what was consumed). The work order adds the issued value
  to `consumedMaterialCost`.
- **Manufacture** made from the work order:
  - takes only what is left to consume of each item (pro rata);
  - adds the order's share of consumed material cost, and its actual operating cost when job cards logged time
    (each operation's actual minutes × its hour rate, pro rata), else the planned one.
- **Job card submit** adds its time × the workstation's hour rate to the operation's actual operating cost.
- **Capacity planning:** as in the decisions above.
- **BOM Update Tool:**
  - `POST /manufacturing/bom-update/replace` with `{ currentBomId, newBomId }` (same item, both submitted)
    replaces the sub-assembly BOM in every draft or submitted parent BOM, and recomputes their costs;
  - `POST /manufacturing/bom-update/costs` recomputes every BOM's costs from current rates, bottom up.

### Material requests

- **Material Transfer and Material Issue** requests make Stock Entries (purpose Material Transfer or Material
  Issue) for what is left. A **Manufacture** request makes a Work Order for each row with a default BOM.
- Submitting those adds to the rows' ordered quantity, never past the requested quantity. Cancelling takes it
  back. A request with submitted entries or orders cannot be cancelled.

### Subcontracting

- **Order:** a submitted, enabled supplier; the supplier warehouse is not a group; each row's BOM is a submitted
  BOM of its item; the rate is not negative. Supplied rows are the BOMs exploded (one level) × the quantities.
- **Send to Subcontractor** (made from the order): moves what is left to supply into the supplier warehouse. It
  never exceeds what is required, and adds to `suppliedQty`.
- **Receipt** (made from the order):
  - each row is at most what is left to receive;
  - submit consumes its share of each supplied item from the supplier warehouse (at most what was supplied less
    consumed) at FIFO;
  - the finished goods arrive at that value plus the service (qty × rate);
  - GL: Stock In Hand nets the materials; the service debits Stock In Hand and credits the operating cost account;
  - cancelling reverses it.
- **Order status:** Draft, Open, Partially Received, Completed, Cancelled.

### Blanket orders

- Customer (Selling) or supplier (Purchasing); To Date not before From Date; rows with quantity above zero and
  each item once.
- A sales (or purchase) order row naming a submitted blanket order of the same party and item takes its rate when
  blank. The order's date must be within the blanket's dates.
- Submitting adds to the blanket row's ordered qty, never past its qty ("Ordered quantity ... cannot be more than
  ... on Blanket Order ..."); cancelling takes it back.
- Mappings: Blanket Order → Sales Order or Purchase Order (what is left).

### Forecasts and the schedule

- **Sales Forecast:** rows of stock items with a delivery date within the forecast's dates and a quantity above
  zero.
- **Master Production Schedule** (on save), per item with a default BOM and date:
  - the sales-order quantity is what submitted sales orders with a delivery date in the period still have to
    deliver;
  - the forecast quantity is from submitted forecasts' rows in the period;
  - the planned quantity is the larger of the two.
- Production Plan from a submitted schedule: its rows with a planned quantity.

### Plant floor and downtime

- **Downtime:** To Time after From Time; the workstation's own entries do not overlap.
- **Workstation status:** Off when an entry has no To Time, or covers now; Production when a draft job card of
  the workstation has time logged today; else Idle.

### Reports (`/manufacturing/reports/...`, manufacturing read)

- **Work Order Summary:** per order, its quantity, produced qty, status, age in days and lead time.
- **BOM Stock Report:** per BOM item, required qty, in stock, and how many units the stock can build.
- **Job Card Summary:** per job card, its work order, operation, workstation, quantities, time and status.
- **Downtime Analysis:** per workstation, entries and total minutes in a period.
- **Production Analytics:** quantity produced per item per month (submitted Manufacture entries).
- **BOM Explorer:** a BOM's tree, each row with its level and quantity.

## Ledger effects

| Event                               | Debit                          | Credit                         |
| ----------------------------------- | ------------------------------ | ------------------------------ |
| Material consumption                | Stock Adjustment               | Stock In Hand                  |
| Manufacture, share of consumed cost | Stock In Hand                  | Stock Adjustment               |
| Send to Subcontractor               | (none: inventory to inventory) |                                |
| Subcontracting receipt, service     | Stock In Hand                  | Expenses Included In Valuation |

## API

- the new masters;
- the document routes for Subcontracting Order, Subcontracting Receipt, Blanket Order, Sales Forecast and Master
  Production Schedule;
- the Work Order `close` action;
- `POST /manufacturing/bom-update/{replace,costs}`;
- `GET /manufacturing/reports/{work-order-summary,bom-stock-report,job-card-summary,downtime-analysis,
production-analytics,bom-explorer}`.

Mappings:

- Material Request → Stock Entry and → Work Order;
- Subcontracting Order → Stock Entry and → Subcontracting Receipt;
- Blanket Order → Sales Order and → Purchase Order;
- Master Production Schedule → Production Plan.

## Screens

Manufacturing gains:

- Workstation Type, Plant Floor (with workstation statuses), Downtime Entry;
- Subcontracting (order and receipt), Blanket Order, Sales Forecast, Master Production Schedule;
- a BOM Update Tool page;
- Reports.

Stock gains Item Alternative. Work orders offer Close and Material Consumption; material requests offer Create
Stock Entry or Create Work Order.

## Acceptance scenarios

Each has a test in `test/manufacturing-extended.e2e-spec.ts` (same numbers).

1. **Workstations and operations.**
   - A workstation of a type takes its rates.
   - Overlapping working hours are refused.
   - An operation with sub-operations of 10 and 20 minutes gives a BOM row without a time 30 minutes.
2. **Capacity planning.**
   - A workstation working 09:00–17:00 with capacity 1, and two orders whose single 300-minute operations start
     the same day: the first is planned 09:00–14:00, the second 14:00–17:00 and then on to the next day.
   - A third order whose operation is longer than 30 days of working hours is refused.
3. **Process loss and alternatives.**
   - A BOM with 10% loss: an order of 10 has a process loss of 1, and its Manufacture produces 9 finished units
     carrying all the material value.
   - An alternative item is accepted where the BOM row allows it, and counted against the original; elsewhere it
     is refused.
4. **Phantom BOM.** A sub-assembly with a phantom BOM is exploded into its components for a single-level order; a
   phantom BOM cannot be an order's own BOM.
5. **Consumption and actual cost.**
   - After a transfer, consuming half the materials posts Stock Adjustment Dr / Stock In Hand Cr.
   - The Manufacture takes only the rest, and the finished goods' value is all the materials plus the actual
     operating cost of a 90-minute job card at the workstation's rate.
   - A closed order refuses more entries.
6. **BOM Update Tool.** Replacing a sub-assembly BOM updates the parent's row and its cost; the costs update follows
   a changed valuation rate.
7. **Material requests.** A transfer request makes a stock entry for what is left, and its submit marks the request
   ordered; a manufacture request makes a work order.
8. **Subcontracting.**
   - An order for 10 finished units at a service rate of 5, with 2 of a raw material each.
   - Sending the 20 to the supplier, then a receipt of 6, consumes 12 and values the finished goods at materials
     - 30.
   - The order is Partially Received; receiving 5 more is refused.
   - Cancelling the receipt returns the materials.
9. **Blanket order.** A selling blanket order of 100 at 9: a sales order row takes the rate, and its submit counts
   20 ordered; ordering 90 more is refused; a sales order made from the blanket order has 80 left.
10. **Forecast and schedule.**
    - A forecast of 30 and a sales order of 20 on the same date plan 30; a sales order of 50 plans 50.
    - A production plan is made from the schedule.
11. **Plant floor and downtime.** An open downtime makes the workstation Off; overlapping entries are refused; the
    Downtime Analysis adds up minutes.
12. **Reports and isolation.**
    - The work order summary, BOM stock report (units buildable from stock), job card summary, production
      analytics and BOM explorer.
    - Company B gets 404 for A's subcontracting order and blanket order.

## Deviations

- Consumption, capacity planning, process loss, subcontracting and scheduling as decided above.
- **Not built:**
  - workstation holidays;
  - job card sub-operation progress (sub-operations only set the time);
  - process loss on scrap;
  - subcontracting with purchase orders, returns from the subcontractor, and serial or batch tracking of supplied
    items;
  - blanket order tolerances;
  - forecast generation from history;
  - plant floor drag-and-drop;
  - capacity planning for job card splits;
  - a Blanket Order column on sales and purchase order rows in the web forms (orders draw on a blanket by being
    made from it; the API also accepts `blanketOrderId` on rows).
- **Made-from options:** a Stock Entry from a Material Transfer request takes `fromWarehouseId`; a Sales or Purchase
  Order from a Blanket Order takes `warehouseId` (else each item's default warehouse). The web app asks for the
  warehouse from a menu on the button.
