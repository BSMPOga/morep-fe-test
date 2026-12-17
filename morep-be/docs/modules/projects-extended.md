# Projects (extended)

The project items deferred from `projects`, built on the user's request (2026-11-19):

- project types and templates;
- task types and task templates;
- project users and project updates;
- Gantt and Kanban views;
- timesheets for a user without an employee;
- expense claims;
- salary slips based on timesheets;
- fetching timesheets onto an existing invoice;
- the project on GL entries (an accounting dimension);
- the project reports.

Reference: `erpnext/projects/doctype/{project_type,project_template,project_template_task,task_type,
project_update,project_user,timesheet}`, `project.py` (`create_tasks_from_template`, `collect_progress`),
`hr/expense_claim` and `payroll/salary_slip` in HRMS (timesheet-based salary), `selling/sales_invoice`
(`timesheets` table, `get_timesheet_data`), `accounting_dimension` (the project dimension),
`projects/report/{project_summary,daily_timesheet_summary,timesheet_billing_summary,delayed_tasks_summary}`.

Code: `src/modules/projects/` (masters in `projects-rules.ts`, documents in `projects.service.ts` and
`project-hr.service.ts`, reports in `projects-reports.service.ts`, the scheduler in `projects.scheduler.ts`),
schemas in `packages/shared/src/projects.ts` and `setup.ts`.

## Decisions

- **No portal.** Project users are the system users working on a project; there is no customer portal (website and
  portal stay deferred).
- **Project updates are answered in the app.** ERPNext emails project users and reads their replies. Here:
  - an update (made on request, or by the scheduler at a project's frequency) lists each user, and emails them a
    link;
  - each user types their progress on the update.
- **HR, only as far as projects need it:**
  - Expense Claim: an employee's project expenses. Approval, posting, and payment through a Bank Entry made by the
    claim's `pay` action. No employee advances, no party ledger for employees.
  - Salary Slip based on timesheets: hours × an hour rate, less deductions. No salary structures, components or
    payroll entries.
  - Both post to accounts named on the document (or the company's defaults, where set).
- **Project dimension on GL rows.** The GL rows of these carry their project:
  - sales invoices (the header's project);
  - purchase invoice rows;
  - stock entries;
  - journal entry lines (new `projectId`);
  - expense claims.

  The General Ledger, Trial Balance and Profit and Loss reports take a `projectId` filter. Older GL rows keep no
  project.

## Model

Masters (resource `projects`):

- **Project Type:** `projectType`, `description`.
- **Task Type:** `taskType`, `weight`, `description`. A task of the type without a weight takes the type's weight.
- **Project Template:** `templateName`, `projectTypeId`. Task rows: `subject`, `start` (days after the project's
  expected start), `duration` (days), `taskWeight`, `taskTypeId`, `description`, `dependsOnRow` (an earlier row's
  number).
- **Project Update:** `projectId`, `date`, `sent`. Rows: `userId`, `progress` (text).

Project gains:

- `projectTypeId`, `projectTemplateId` (used once, when the project is created);
- `users` rows (`userId`);
- `collectProgress`, `frequency` (Daily, Weekly), `message`.

Task gains `taskTypeId`.

Timesheet gains `userId`; `employeeId` becomes optional.

Journal entry lines and GL entries gain `projectId`.

Sales Invoice gains a `timesheets` table: `timesheetId`, `timesheetLogId`, `billingHours`, `billingAmount`, and
computed `projectId`. Timesheet logs gain `billedAmount` and `salarySlipId`.

HR masters (resource `projects`):

- **Expense Claim Type:** `expenseType`, `defaultAccountId`, `description`.

Documents:

- **Expense Claim** (`HR-EXP-YYYY-`):
  - `employeeId`, `postingDate`, `expenseApproverId` (a user), `approvalStatus` (Draft, Approved, Rejected);
  - `payableAccountId` (a Payable ledger), `costCenterId`, `projectId`, `remark`;
  - expense rows: `expenseDate`, `expenseTypeId`, `description`, `amount`, `sanctionedAmount` (blank: the amount),
    `costCenterId`, `projectId`;
  - computed `totalClaimedAmount`, `totalSanctionedAmount`, `totalAmountReimbursed`, `status` (Draft, Unpaid,
    Paid, Rejected, Cancelled).
- **Salary Slip** (`Sal Slip/YYYY/`):
  - `employeeId`, `postingDate`, `startDate`, `endDate`, `hourRate`;
  - `salaryAccountId` (an Expense ledger), `payableAccountId` (a Payable or Liability ledger);
  - timesheet rows: `timesheetId`, `workingHours`, filled from the employee's submitted timesheets in the period
    that no other slip has;
  - deduction rows: `description`, `amount`;
  - computed `totalWorkingHours`, `grossPay`, `totalDeduction`, `netPay`.

## Rules

### Templates and types

- A project created with a template takes the template's project type when it has none. It gets one task per
  row:
  - `expStartDate` = expected start + `start`, `expEndDate` = that + `duration` (no dates without an expected
    start);
  - the row's weight, type and description;
  - dependencies on the rows named.
- `dependsOnRow` must name an earlier row.
- Changing the template later changes nothing.

### Users and updates

- Project users are users of the company, each listed once.
- `POST /projects/:id/request-update` makes a Project Update for today with a row per project user, and emails
  each user ("Please update Project {name}") with the message. A project without users is refused.
- The scheduler (`PROJECT_UPDATE_SCHEDULER`, off in tests) does the same each day for projects with Collect
  Progress, Daily ones every day and Weekly ones on Mondays, once per day.
- Only the row's own user may change their progress (others keep theirs).

### Timesheets

- An Employee or a User is required, and the user must be the company's.
- Overlaps are checked per employee, else per user.
- Rates: the employee's activity cost, else the type's default.

### Gantt and Kanban (web)

- The project page links to a Gantt chart of its tasks (bars from expected start to end; overdue in red) and a
  Kanban board.
- On the Kanban board, moving a card changes the task's status through the Task master, so the task's own rules
  apply.

### Timesheets on an invoice

- `GET /projects/billable-timesheets?customerId=&projectId=` lists the billable, unbilled logs of submitted
  timesheets.
- An invoice's `timesheets` rows bill those logs. On submit each log's billed amount goes up by the row's billing
  amount, never past its billable amount ("Timesheet {name} row {n} is already billed"). The timesheet's billed
  totals and status follow. Cancelling the invoice takes it back.
- Invoice rows made from a timesheet (`timesheetId`) bill as before.

### Expense Claim

- The employee is active and the rows have amounts above zero.
- The sanctioned amount is not above the claimed amount, and is zero for a Rejected claim.
- Each row's account is its type's default (required).
- The project, on the row or the header, is not cancelled.
- **Submit:** needs Approved or Rejected; a Rejected claim posts nothing. An Approved claim debits each row's
  expense account (with its cost center and project) by the sanctioned amount and credits the payable account.
- **`pay` action** (`{ postingDate, paidFromId }`): makes a submitted Bank Entry (Dr payable, Cr the bank or cash
  account) for what is left to pay; the claim is Paid.
- **Cancel:** refused once paid.
- Project costing adds `totalExpenseClaim`: the sanctioned amounts of submitted, approved claims on the project
  (per row, else the header's project). Gross margin subtracts it.

### Salary Slip

- The employee is active and the end date is not before the start date.
- The timesheets: blank fills them from the employee's submitted timesheets with logs in the period that no
  submitted or draft slip has; typed ones must be such.
- `totalWorkingHours` = Σ hours, gross = hours × hour rate, net = gross − deductions (not negative).
- **Submit:** Dr salary account (gross), Cr payable account (net), Cr each deduction to the payable account as
  well. The timesheets' logs record the slip; cancelling clears that.

### Accounting dimension

- GL rows carry the project as described in the decisions above.
- The General Ledger, Trial Balance and Profit and Loss reports filter by `projectId`.

### Reports (`/projects/reports/...`, projects read)

- **Project Summary:** per project, its tasks (total, completed, overdue), percent complete, costing, billed and
  margin.
- **Daily Timesheet Summary:** the logs of submitted timesheets between two dates.
- **Timesheet Billing Summary:** per employee (or user) and project, hours, billable hours, billing amount and
  billed amount in a period.
- **Delayed Tasks Summary:** open tasks past their expected end, and completed tasks finished after it, with the
  delay in days.

## Ledger effects

| Event                  | Debit                                | Credit                  |
| ---------------------- | ------------------------------------ | ----------------------- |
| Expense claim approved | each row's expense account (project) | payable account         |
| Expense claim paid     | payable account                      | bank or cash account    |
| Salary slip            | salary account (gross)               | payable account (gross) |

## API

- the new masters;
- Expense Claim and Salary Slip document routes, plus Expense Claim's `pay` action;
- `POST /projects/:id/request-update`;
- `GET /projects/billable-timesheets`;
- `GET /projects/reports/{project-summary,daily-timesheet-summary,timesheet-billing-summary,delayed-tasks-summary}`.

## Screens

Projects gains:

- Project Type, Project Template, Task Type, Project Update;
- Expense Claim, Expense Claim Type, Salary Slip;
- a Reports group;
- Gantt and Kanban pages.

The project form gains users and update settings; the task form gains its type; timesheets gain a user. Sales
invoices gain a Timesheets table with "Get Timesheets".

## Acceptance scenarios

Each has a test in `test/projects-extended.e2e-spec.ts` (same numbers).

1. **Template.** A template of design (days 0–5), build (5–15, after design) and test (15–20, after build) makes
   three tasks with those dates and dependencies on a project starting on a date, and its type. A row depending on
   a later row is refused.
2. **Task type.** A task of a type without a weight takes the type's weight.
3. **Users and updates.**
   - Two users get an update with two rows, and two emails.
   - A user changes only their own row.
   - A project without users cannot request one.
4. **User timesheet.** A timesheet with a user and no employee is costed from the type's default; overlapping
   another of the user's is refused; one with neither is refused.
5. **Timesheets on an invoice.**
   - Two billable logs are listed for the customer.
   - An invoice billing one marks it billed, and the listing then shows only the other.
   - Billing it again is refused.
   - Cancelling the invoice unbills it.
6. **Expense claim.**
   - A claim of 300 sanctioned at 250 on a project posts expense Dr 250 (with the project) and payable Cr 250.
   - Paying it makes a Bank Entry and the claim is Paid; cancelling it is then refused.
   - A sanctioned amount above the claim is refused; a Rejected claim posts nothing.
   - The project's costing shows the 250.
7. **Salary slip.** Two submitted timesheets of 3 and 5 hours in the period, at 20 an hour less a 10 deduction:
   gross 160, net 150, salary Dr 160, payable Cr 160. A second slip in the period finds no timesheets. Cancelling
   frees them.
8. **Accounting dimension.** A journal entry line with a project, and a sales invoice of a project: the General
   Ledger and Profit and Loss filtered by the project show only their rows.
9. **Reports.**
   - Project Summary counts the tasks (one overdue).
   - Delayed Tasks shows the overdue task's delay.
   - Daily Timesheet Summary and Timesheet Billing Summary add up the logs.
10. **Isolation.** Company B gets 404 for A's expense claim and salary slip, and cannot use A's template.

## Deviations

- No portal, updates answered in the app, HR only as projects need it (decisions above).
- Not built: project and task assignments (ToDo), employee advances, the expense claim's party ledger and payment
  entries, salary structures and payroll entries, timesheet-based costing on salary slips, dimensions other than
  project, Gantt dependency arrows and drag-to-reschedule.
