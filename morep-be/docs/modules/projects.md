# Projects

Projects with tasks (dependencies, group tasks, progress), activity types and activity costs, timesheets of employees'
time (costed and billed), sales invoices made from timesheets, and project costing: what the project's timesheets,
purchases, consumed stock (including manufacturing) and sales add up to.

Reference: `erpnext/projects/doctype/{project,task,timesheet,activity_type,activity_cost}` (`project.py` costing and
percent complete, `task.py` validations, `timesheet.py` rates, overlap and invoicing) and their tests.

Decisions (2026-11-16, taken without asking, as the user asked): ERPNext's defaults. Percent complete by Task Completion
unless the project chooses Manual, Task Progress or Task Weight. Costing rates come from the employee's Activity Cost,
else the activity type's default Activity Cost, else the Activity Type. Timesheets post nothing to the GL (as in
ERPNext); a sales invoice made from a timesheet bills its billable amount and posts as any sales invoice. Project
totals are worked out when the project is read, never stored, so they cannot drift. The project link is on sales
orders and sales invoices (header), purchase invoice rows, stock entries and work orders (a work order's stock
entries carry its project). GL entries do not carry the project (accounting dimensions are deferred).

## Model

Masters (`/masters/:doctype`, resource `projects`):

- **Project:** `projectName` (its name), `status` (Open, Completed, Cancelled), `priority`, `percentCompleteMethod`
  (Manual, Task Completion, Task Progress, Task Weight), `percentComplete` (typed for Manual), `expectedStartDate`,
  `expectedEndDate`, `customerId`, `costCenterId`, `estimatedCosting`, `notes`. Read with computed `percentComplete`,
  `actualStartDate`, `actualEndDate`, `actualTime`, `totalCostingAmount`, `totalBillableAmount`, `totalPurchaseCost`,
  `totalConsumedMaterialCost`, `totalSalesAmount`, `totalBilledAmount`, `grossMargin`, `perGrossMargin`.
- **Task** (named `TASK-YYYY-#####`): `subject`, `projectId`, `status` (Open, Working, Pending Review, Completed,
  Cancelled), `priority` (Low, Medium, High, Urgent), `expStartDate`, `expEndDate`, `expectedTime` (hours), `progress`,
  `taskWeight`, `isGroup`, `parentTaskId`, `completedOn`, `description`, depends on (`taskId` rows). Read with computed
  `actualTime`, `totalCostingAmount`, `totalBillingAmount`, and `Overdue` shown when the end date has passed.
- **Activity Type:** `activityType` (its name), `costingRate`, `billingRate`, `disabled`.
- **Activity Cost** (named `AC-YYYY-#####`): `activityTypeId`, `employeeId` (blank: the type's default),
  `costingRate`, `billingRate`.

Document: **Timesheet** (`timesheets`, `timesheet_logs`, series `TS-YYYY-`): `employeeId`, `note`; logs
`activityTypeId`, `fromTime`, `toTime`, `hours` (from the times when blank), `projectId`, `taskId`, `isBillable`,
`billingHours` (default the hours), `billingRate`, `costingRate` (blank: from the activity cost), computed
`billingAmount`, `costingAmount`, `billedAmount`; totals `totalHours`, `totalBillableHours`, `totalBillableAmount`,
`totalCostingAmount`, `totalBilledAmount`, `perBilled`.

Also: **Sales Order** and **Sales Invoice** gain `projectId`; **Purchase Invoice rows**, **Stock Entry** and **Work
Order** gain `projectId`; **Sales Invoice rows** gain `timesheetId`.

## Rules

- **Project:** expected end not before expected start; Manual percent between 0 and 100. Setting Completed while less
  than 100% complete is refused ("Project X is only N% complete. Complete or cancel its tasks first."). When a task
  change brings an Open project to 100% it becomes Completed, and a Completed one under 100% Open again (Cancelled
  stays). Percent complete: Task Completion = completed or cancelled tasks ÷ tasks; Task Progress = average progress
  (completed and cancelled count 100); Task Weight = the same weighted by task weight; Manual = as typed (100 when
  Completed).
- **Costing:** timesheet logs of submitted timesheets (costing, billable amounts, hours, first and last time);
  purchase cost = submitted purchase invoice rows of non-stock items; consumed material = the net stock value submitted stock entries of the project took out (material receipts
  excluded) plus their additional costs, so a transfer or a manufacture (materials become goods) adds nothing and an
  issue adds what left;
  sales = submitted sales orders' net totals; billed = submitted sales invoices' net totals (credit notes subtract);
  gross margin = billed − (timesheet costing + purchase cost + consumed material); per cent of billed.
- **Task:** end not before start; progress 0–100; completed on not after today (today when completing without one);
  completing needs every task it depends on Completed or Cancelled; a parent must be a group task of the same
  project; depending on itself, or a circle of dependencies or parents, is refused ("Circular Reference Error"); a
  group task with child tasks stays a group.
- **Activity Cost:** one per employee and activity type, one default (no employee) per activity type.
- **Timesheet:** rows need an activity type, a To Time after the From Time, hours above zero; a task's project fills
  the row's project and must match it; cancelled tasks and cancelled projects take no time; an employee's rows may not
  overlap their other timesheets' (not cancelled). Rates: typed, else the employee's activity cost, else the default
  activity cost, else the activity type; billable rows bill `billingHours × billingRate`, others nothing; costing is
  `hours × costingRate`. Cancelling is refused while a sales invoice bills it.
- **Billing:** a sales invoice made from a submitted timesheet (body `{ itemId, customerId }`; the customer defaults to
  the project's) has one row of the service item for the hours not yet billed at the timesheet's average billing
  rate, linked to the timesheet. Submitting it adds its amount to the timesheet's billed amount (never beyond the
  billable amount: "Invoice already created for all billing hours"); cancelling takes it back. Statuses: Draft,
  Submitted, Partially Billed, Billed, Cancelled.

## API

Masters routes for Project, Task, Activity Type, Activity Cost; document routes for Timesheet (resource `projects`);
Sales Invoice from Timesheet (`POST /documents/Sales Invoice/from/Timesheet/:name`).

Default roles: Projects User gets projects submit and cancel (ERPNext's Projects User submits timesheets).

## Screens

A Projects rail module: Project, Task, Timesheet; Activity Type, Activity Cost. The project form shows its progress
and costing; a submitted timesheet offers Create Sales Invoice (choose the service item). Sales orders and invoices,
purchase invoice rows, stock entries and work orders have a Project field.

## Acceptance scenarios

Each has a test in `test/projects.e2e-spec.ts` (same numbers).

1. **Tasks.** Dates and progress checked; completing a task whose dependency is open is refused; a parent must be a
   group of the same project; a circular dependency is refused; overdue shows on an open task past its end date.
2. **Percent complete.** Two of four tasks completed: 50% by Task Completion; the second reopened at 50% progress:
   37.5% by Task Progress, 58.33% by Task Weight (weights 3, 1, 1, 1); completing every task completes the project,
   reopening one reopens it; setting Completed by hand while under 100% is refused.
3. **Rates and timesheets.** Activity type 20 / 40, a default activity cost 25 / 50 and the employee's 30 / 60: the
   employee's rates apply; 2.5 hours billable bill 150 and cost 75; a non-billable row costs only; overlapping rows of
   the same employee are refused; a cancelled task takes no time; one activity cost per employee and type.
4. **Project costing.** A timesheet (costing 75, billable 150), a purchase invoice row of a service for the project
   (200), a material issue for the project (FIFO value 100), a work order of the project manufacturing (operating cost
   counted as 0 consumed), a sales order (1,000) and a sales invoice (800): the project shows costing 75, purchase
   200, consumed 100, sales 1,000, billed 800, gross margin 425 (53.13%); cancelling the invoice takes billed back to 0.
5. **Billing a timesheet.** An invoice from a timesheet bills 150 for 2.5 hours; the timesheet is Billed; a second
   invoice is refused; cancelling the invoice makes it Submitted again; cancelling a billed timesheet is refused.
6. **Permissions.** A Projects User submits timesheets; a Stock User cannot read projects.
7. **Isolation.** Company B gets 404 for A's projects, tasks and timesheets, cannot log time on A's project or task,
   and A's costs never reach B's projects.

## Deviations

- **Totals are computed on read,** not stored on the project; there is no Project Update or costing job.
- **No project in the GL** (accounting dimensions are deferred), no expense claims (HR deferred).
- **Timesheets belong to employees only** (no user-only timesheets), in the company currency.
- **Not built (deferred):** project templates and types, project users and portal, project updates, Gantt and Kanban,
  task types, task templates, timesheet per-user overlap settings, salary slips from timesheets, timesheet billing on
  invoices that pick timesheets after the fact, and project reports.
