# Manufacturing

Workstations, operations and routings; bills of materials (multi-level, with operations and scrap); work orders that
move raw materials to work in progress and make finished goods through the stock entry; job cards that record the work
on each operation; production plans that turn demand into work orders and material requests; and material requests,
which purchase orders can order.

Reference: `erpnext/manufacturing/doctype/{workstation,operation,routing,bom,work_order,job_card,production_plan}`,
`bom/services/{costing,operations_cost}.py`, `stock/doctype/material_request`, `stock/doctype/stock_entry/services/
manufacturing.py`, and the tests beside them.

Decisions (2026-11-16, defaults taken without asking, as the user asked): ERPNext's defaults throughout. Raw materials
are backflushed by the BOM (not by what was transferred). Materials go to the work in progress warehouse first
(Material Transfer for Manufacture), then the Manufacture entry consumes them there. No overproduction allowance. BOM
raw material cost by Valuation Rate (Price List and Manual also offered). Operating cost is credited to the company's
Default Operating Cost Account, seeded as Expenses Included In Valuation (ERPNext leaves it blank). Material Request
is a stock document (ERPNext's Stock module); Purchase User and Manager get stock read, and Manufacturing User stock
submit, so each can do their part (permissions are per module here).

## Model

Masters (`/masters/:doctype`, resource `manufacturing`):

- **Workstation:** `workstationName`, hour rates `hourRateElectricity`, `hourRateConsumable`, `hourRateRent`,
  `hourRateLabour`, and `hourRate` (their sum), `productionCapacity` (jobs at once, default 1).
- **Operation:** `operationName`, `workstationId` (default), `description`.
- **Routing:** `routingName`, `disabled`, operations (`operationId`, `workstationId`, `timeInMins`, `sequenceId`).

Documents (typed tables, as the other modules):

| Doctype          | Header table        | Children                                                  | Series         |
| ---------------- | ------------------- | --------------------------------------------------------- | -------------- |
| BOM              | `boms`              | `bom_items`, `bom_operations`, `bom_scrap_items`          | `BOM-YYYY-`    |
| Work Order       | `work_orders`       | `work_order_items`, `work_order_operations`               | `MFG-WO-YYYY-` |
| Job Card         | `job_cards`         | `job_card_time_logs`                                      | `PO-JOB-YYYY-` |
| Production Plan  | `production_plans`  | `production_plan_items`, `production_plan_material_items` | `MFG-PP-YYYY-` |
| Material Request | `material_requests` | `material_request_items`                                  | `MAT-MR-YYYY-` |

- **BOM:** `itemId`, `quantity`, `isActive`, `isDefault`, `withOperations`, `routingId`, `rmCostAsPer` (Valuation
  Rate, Price List, Manual), `buyingPriceListId`; items (`itemId`, `qty`, `uomId`, `conversionFactor`, `stockQty`,
  `rate`, `amount`, `bomId` for a sub-assembly, `sourceWarehouseId`); operations (`operationId`, `workstationId`,
  `timeInMins`, `hourRate`, `operatingCost`); scrap items (`itemId`, `stockQty`, `rate`, `amount`); totals
  `rawMaterialCost`, `operatingCost`, `scrapMaterialCost`, `totalCost`.
- **Work Order:** `productionItemId`, `bomId`, `qty`, `useMultiLevelBom`, `sourceWarehouseId`, `wipWarehouseId`,
  `fgWarehouseId`, `scrapWarehouseId`, `plannedStartDate`, `salesOrderItemId`, `productionPlanItemId`; computed
  `producedQty`, `materialTransferredForManufacturing`, `stopped`, `plannedOperatingCost`; items (`itemId`,
  `sourceWarehouseId`, `requiredQty`, `transferredQty`, `consumedQty`, `rate`); operations (`operationId`,
  `workstationId`, `timeInMins`, `hourRate`, `plannedOperatingCost`, `completedQty`, `actualTimeInMins`).
- **Job Card:** `workOrderId`, `workOrderOperationId`, `operationId`, `workstationId`, `forQuantity`; time logs
  (`fromTime`, `toTime`, `completedQty`, computed `timeInMins`); computed `totalCompletedQty`, `totalTimeInMins`.
- **Production Plan:** `postingDate`, `forWarehouseId` (where raw materials are counted); items (`itemId`, `bomId`,
  `plannedQty`, `warehouseId`, `plannedStartDate`, `salesOrderItemId`); computed material items (`itemId`,
  `warehouseId`, `requiredQty`, `projectedQty`, `quantity` to request).
- **Material Request:** `materialRequestType` (Purchase, Material Transfer, Material Issue, Manufacture),
  `transactionDate`, `scheduleDate`, `setWarehouseId`, `productionPlanId`; items (`itemId`, `qty`, `uomId`,
  `conversionFactor`, `stockQty`, `warehouseId`, `scheduleDate`, computed `orderedQty`); computed `perOrdered`.

Also: **Stock Entry** gains the purposes Material Transfer for Manufacture and Manufacture, `workOrderId`, `bomId`,
`fgCompletedQty`, and rows `isFinishedItem`, `isScrapItem`. **Purchase Order rows** gain `materialRequestItemId`.
**Company** gains `defaultOperatingCostAccountId`.

## Rules

- **Workstation:** hour rate is the sum of its components. **Routing:** operations each with a workstation (the
  operation's, when blank) and a time above zero.
- **BOM:** the item is an enabled, non-fixed-asset item; quantity above zero; at least one raw material, each enabled,
  not a fixed asset, quantity above zero, and not the BOM's own item. A sub-assembly BOM must be a submitted, active
  BOM of that row's item, and no BOM may reach itself through its sub-assemblies ("BOM recursion"). With operations:
  at least one, each with a workstation and a time above zero; a routing fills them when the table is empty.
  Rates: a sub-assembly's BOM cost per unit; else by `rmCostAsPer`: the item's valuation rate across the company's
  warehouses, its price in the buying price list, or as typed. Operating cost = hour rate × minutes ÷ 60; total =
  raw materials + operations − scrap. One default BOM per item: submitting a default BOM clears the others' flag.
  Cancelling is refused while a submitted work order or another submitted BOM uses it.
- **Work Order:** the BOM is submitted and active and of the production item; quantity above zero; the work in
  progress and finished goods warehouses are required (ledgers). Items come from the BOM scaled to the quantity
  (multi-level: sub-assemblies with a BOM are exploded into their raw materials), source warehouse from the row, else
  the BOM row, else the header. Operations come from the BOM (time scaled to the quantity). Submitting makes a draft
  job card per operation. Stop and resume; a stopped order takes no stock entries and cannot be cancelled. Cancelling
  is refused while a submitted stock entry or job card is against it.
- **Stock entries from a work order:** Material Transfer for Manufacture moves what is still to transfer of each
  item from its source to work in progress. Manufacture for a quantity (default: what is left) takes the raw
  materials from work in progress in the BOM's proportion, puts the finished item in the finished goods warehouse
  and the scrap in the scrap warehouse (else finished goods), with the operating cost (planned, per unit × quantity)
  as an additional cost on the Default Operating Cost Account. Its finished item is valued at what was consumed plus
  the additional costs, less the scrap at the BOM's scrap rates. Never more produced than ordered. Submitting updates
  the order's transferred, consumed and produced quantities and its status; cancelling takes them back.
- **Job Card:** time logs with the end after the start; no overlap with another job card's logs on the same
  workstation beyond its capacity; submitting needs the completed quantity to equal the quantity to manufacture, and
  adds it (and the time) to the work order's operation. Cancelling takes it back.
- **Production Plan:** items each with a submitted BOM of the item (default BOM when blank) and a quantity above zero.
  Saving works out the raw materials: the BOMs exploded to items without a BOM, summed per item, against what is
  projected in the plan's warehouse (actual + ordered − reserved); the shortage is what to request. Submitted, it
  makes draft work orders for the quantity not yet on one, and a draft purchase Material Request for the shortages.
- **Material Request:** items with a quantity above zero, a warehouse for stock items, schedule dates not before the
  request date. A purchase order row may link a row of a submitted Purchase request (same item), never ordering more
  than requested; approving the order adds to `orderedQty`, cancelling it takes it back.
- **States:** Work Order: Draft, Not Started, In Process, Completed, Stopped, Cancelled. Job Card: Open, Work In
  Progress (has time), Completed (submitted), Cancelled. Production Plan: Draft, Submitted, Material Requested, In
  Process (has work orders), Completed (all produced), Cancelled. Material Request: Draft, Pending, Partially Ordered,
  Ordered, Cancelled. BOM: Draft, Submitted (Default), Inactive, Cancelled.

Mappings: Stock Entry from Work Order (body `{ purpose, qty }`); Material Request → Purchase Order (body
`{ supplierId }`, what is left to order); Sales Order → Production Plan.

## Ledger effects

| Event                             | Debit                                 | Credit                                                |
| --------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| Material Transfer for Manufacture | (inventory to inventory: no GL)       |                                                       |
| Manufacture                       | Stock In Hand (finished goods, scrap) | Stock In Hand (raw materials); operating cost account |

Worked example (scenario 4): a BOM for 1 table of 4 legs at 25 and 1 top at 100, a 30-minute operation on a workstation
at 60 an hour (30), and 1 scrap offcut at 5: raw materials 200, operations 30, scrap 5, total 225. A work order for 2:
transfer 8 legs and 2 tops (400) to work in progress; manufacture 2: consumed 400, operating cost 60, scrap 2 × 5 = 10,
so the tables arrive at 450 (225 each) and the offcuts at 10. GL: Stock In Hand Dr 60, Default Operating Cost Account
Cr 60.

## API

The document routes for the five doctypes (BOM, Work Order, Job Card and Production Plan under `manufacturing`,
Material Request under `stock`), Work Order actions `stop` and `resume` (manufacturing write), Production Plan
actions `make-work-orders` and `make-material-request` (manufacturing create), and the masters above.

## Screens

A Manufacturing rail module: BOM, Work Order, Job Card, Production Plan, Material Request; Workstation, Operation,
Routing. A work order offers Start (transfer), Finish (manufacture), Stop and Resume; a material request offers Create
Purchase Order (choose the supplier); a production plan offers Make Work Orders and Make Material Request; a sales
order offers Create Production Plan.

## Acceptance scenarios

Each has a test in `test/manufacturing.e2e-spec.ts` (same numbers).

1. **Masters.** A workstation's hour rate is the sum of its components; a routing refuses an operation without time.
2. **BOM costing.** The example's costs; a rate from a price list; a sub-assembly takes its BOM's unit cost; a BOM
   using its own item, a sub-assembly BOM of another item and recursion are refused; one default BOM per item;
   cancelling a BOM a submitted work order uses is refused.
3. **Work order.** Items and operations scaled from the BOM (multi-level explodes a sub-assembly); warehouses
   required; a draft job card per operation on submit; stop refuses stock entries and cancel; resume.
4. **Transfer and manufacture.** The example's numbers and GL; the order goes In Process, then Completed; a manufacture
   of more than ordered is refused as soon as it is made; cancelling the manufacture entry restores stock and the order's produced quantity.
5. **Job card.** Time logs give minutes; overlapping another card on the same workstation is refused; completed
   quantity must equal the quantity to manufacture; submitting adds to the operation, cancelling takes it off.
6. **Production plan.** From a sales order; raw material shortages against what is projected; work orders and a
   material request made from it; making them twice adds nothing.
7. **Material request to purchase order.** Ordered quantities and statuses; ordering more than requested is refused;
   cancelling the order gives the quantity back.
8. **Permissions.** A Manufacturing User makes work orders and their stock entries; a Purchase User reads material
   requests and orders them; a Stock User cannot submit a BOM.
9. **Isolation.** Company B gets 404 for A's BOMs, work orders and material requests, cannot use A's workstation or
   BOM.

## Deviations

- **BOM names** follow the series (`BOM-YYYY-#####`), not `BOM-<item>-###`.
- **Operating cost on the Manufacture entry is the planned one** (per unit × quantity), not the job cards' actual time.
- **No capacity planning or scheduling** of job cards; overlap is checked only against the workstation's capacity.
- **Material requests are ordered by purchase orders only;** stock entries and work orders from a request, and
  automatic reorder requests, are not built.
- **Not built (deferred):** workstation types and working hours, sub-operations, process loss, phantom items,
  alternative items, BOM update tool and exploded-items table, subcontracting, master production schedule, sales
  forecasts, plant floor, downtime entries, blanket orders, quality, closing work orders, material consumption entries
  separate from manufacture, and manufacturing reports.
