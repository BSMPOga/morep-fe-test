# Workflow

A configurable state machine on any submittable document: named states, the actions that move a document between
them, which role may take each action, conditions on the document's values, who may edit in each state, an inbox of
documents awaiting the user, and email alerts. It replaces the built-in purchase and sales order approval. Built on
the user's request (2026-12-09), the first of the platform features (see `docs/PLAN.md`).

Reference: Frappe (MIT), `frappe/model/workflow.py` (transitions, apply, direct submit and cancel, edit checks),
`frappe/workflow/doctype/{workflow,workflow_state,workflow_action_master,workflow_document_state,
workflow_transition,workflow_action}`, `test_workflow.py`. Studied for behaviour; nothing is copied.

Code: `src/shared/workflow.ts` (schemas, condition check), `src/modules/workflow/` (entities, master rules, service,
controller), the document routes in `src/modules/documents/documents.controller.ts`.

## Decisions

- **The built-in order approval is replaced** (user, 2026-12-09). Purchase and sales order approval become seeded
  workflows; the `approvalState` columns, the `request-approval`, `approve` and `reject` order actions and the
  Sales Order Approval preference are removed. The migration keeps each company's behaviour: a pending order stays
  pending, a rejected one rejected; the approve and reject transitions go to every role that holds `approve` on
  buying (selling), request approval to every role that holds `write`; the sales order workflow follows the
  company's preference (None: seeded inactive; Always: active; Above Amount: active, with conditions on the base
  grand total).
- **Submittable documents only.** A workflow governs a doctype of the document routes. Workflows on masters
  (customers, items) wait for custom DocTypes, which will store their records as documents.
- **One active workflow per doctype.** Activating one deactivates the other. Frappe's conditional workflows with
  priorities are deferred.
- **Conditions are structured, not code.** A transition may carry one condition: a field of the document's body, an
  operator (`=`, `!=`, `>`, `<`, `>=`, `<=`) and a value. Numbers compare as decimals, anything else as text. Frappe
  evaluates a Python expression; running user code is not safe here.
- **The state is on the document** (`documents.workflowStateId`, a link to the Workflow State). A document without
  one, or with a state the active workflow does not have (another workflow's, or one removed), is in the first state
  of its docstatus, else the workflow's first state. Nothing is rewritten when a workflow changes.
- **System Manager holds every workflow role,** as it holds every permission in this system. Frappe only exempts
  Administrator.
- **Documents record their creator** (`documents.createdById`, backfilled from the audit log), for self-approval.
- **Only the document routes are governed.** Documents that the system submits itself (depreciation journals, work
  orders from a production plan) are not stopped by a workflow. Frappe stops them too; here that would break the
  postings that depend on them.
- **No "update field" on entering a state** and no transition tasks (webhooks, scripts): typed tables have no generic
  field setter, and webhooks are a later feature.

## Model

Masters (`/masters/:doctype`, resource `core`, so System Manager by default):

- **Workflow State:** `workflowStateName`, `style` (blank, Primary, Info, Success, Warning, Danger, Inverse).
- **Workflow Action:** `workflowActionName` (Frappe's Workflow Action Master).
- **Workflow:** `workflowName`, `documentType`, `isActive`, `sendEmailAlert`;
  - `states` rows: `stateId`, `docStatus` (0 Draft, 1 Submitted, 2 Cancelled), `allowEditRoleId`, `sendEmail`
    (default yes), `message`;
  - `transitions` rows: `stateId`, `actionId`, `nextStateId`, `allowedRoleId`, `allowSelfApproval` (default yes),
    `conditionField`, `conditionOperator`, `conditionValue`.

Documents gain `workflowStateId` and `createdById`.

**Workflow Action records** (`workflow_actions`, Frappe's Workflow Action): one row per document, state and role that
may act next: `documentId`, `doctype`, `stateId`, `roleId`, `status` (Open, Completed), `completedById`,
`completedAt`.

Each company is seeded with the states Draft, Pending Approval, Approved, Rejected and Cancelled, the actions
Request Approval, Approve, Reject, Submit, Cancel and Review, and the two order workflows below.

**Purchase Order Approval** (active):

| State            | Docstatus | Edited by        |
| ---------------- | --------- | ---------------- |
| Draft            | 0         | Purchase User    |
| Pending Approval | 0         | Purchase Manager |
| Rejected         | 0         | Purchase User    |
| Approved         | 1         | Purchase Manager |

| From             | Action           | To               | Role                            |
| ---------------- | ---------------- | ---------------- | ------------------------------- |
| Draft, Rejected  | Request Approval | Pending Approval | Purchase User, Purchase Manager |
| Pending Approval | Approve          | Approved         | Purchase Manager                |
| Pending Approval | Reject           | Rejected         | Purchase Manager                |

**Sales Order Approval** has the same shape with Sales User and Sales Manager, seeded inactive for a new company.
Above an amount, it also has Draft → Submit → Approved for both roles when `baseGrandTotal <= amount`, and Request
Approval only when `baseGrandTotal > amount`.

## Rules

- **A workflow** that is active has at least one state and one transition. States are not repeated. The first state
  is a draft state (new documents start there). Every transition's states are states of the workflow. No transition
  leaves a cancelled state ("Cannot change state of Cancelled Document. Transition row {n}"), goes from submitted
  back to draft ("Submitted Document cannot be converted back to draft. Transition row {n}") or from draft straight
  to cancelled ("Cannot cancel before submitting. See Transition {n}"). A condition has all three parts or none,
  with a known operator. The document type is a submittable doctype.
- **Available transitions** for a user: from the document's state; the user holds the transition's role; its
  condition holds on the document's body (a field the body does not have fails the condition); and, when
  self-approval is off, the user did not create the document.
- **Applying an action** finds the user's available transition with that action ("Not a valid Workflow Action"
  otherwise) and moves the document to its next state:
  - draft to draft, or submitted to submitted: the state changes;
  - draft to submitted: the document is submitted, with its normal posting;
  - submitted to cancelled: the document is cancelled, with its normal reversal;
  - anything else is refused ("Illegal Document Status for {state}").
    The user also needs the module right the move takes: `write` for draft to draft, `submit` to submit, `cancel` to
    cancel. The change is in the audit log (`workflow`, with the action and both states) and in one transaction with
    the posting. The form offers each available action once, even when several roles' transitions share it.
- **Direct submit and cancel** (the Submit and Cancel buttons): if the workflow has transitions into submitted
  (cancelled) states, the user needs one of them from the document's state, which then sets the new state; otherwise
  "You cannot submit (cancel) this document from workflow state {state}". If it has none, the document is submitted
  (cancelled) as usual and takes the first submitted (cancelled) state.
- **Editing a draft** needs the role of the state's `allowEditRoleId`, besides `write` on the module ("You cannot edit
  this document in workflow state {state}").
- **Amendments and documents made from others** start in the first state.
- **Workflow Action records:** entering a state completes the document's open records (completed by the user who
  acted) and opens one per role of the transitions out of the new state whose conditions hold. Saving a draft without
  a state change touches nothing. The inbox lists the open records of the user's roles (all of them for System
  Manager), newest first, leaving out documents the user created when every way on refuses self-approval.
- **Email alerts:** when the workflow sends them and the new state's `sendEmail` is on, every enabled user holding a
  role with an open record gets one email after the commit (subject "{doctype} {name} is {state}", the actions they
  can take, a link to the document). A failed send is logged and changes nothing.

No ledger effects of its own: a submit or cancel posts what the document posts.

## API

- The three masters.
- `GET /documents/:doctype/:name/workflow`: the state (`name`, `style`, `docStatus`, `message`), the actions the user
  can take (`action`, `nextState`), `canEdit`, and whether Submit (Cancel) goes through the workflow
  (`submitByWorkflow`, `cancelByWorkflow`). `{ state: null }` when no workflow governs the doctype.
- `POST /documents/:doctype/:name/workflow` with `{ action }`: applies it, returns the document.
- Every document response carries `workflowState` (`name`, `style`) when a workflow governs it; list rows of drafts
  show the state as their status.
- `GET /workflow/actions`: the user's inbox.

## Screens

- Setup gains a Workflow group: Workflow (states and transitions tables), Workflow State, Workflow Action, and
  Approvals (the inbox, linking to each document).
- Document forms show the workflow's actions as buttons, hide Submit and Cancel when the workflow governs them, lock
  the form when the user cannot edit in the state, and show the state as the status of a draft.
- The order approval buttons and the Sales Order Approval preference are gone.

## Acceptance scenarios

Each has a test in `test/workflow.e2e-spec.ts`.

1. **Purchase order approval.** A new purchase order is in Draft. Submit is refused ("You cannot submit this document
   from workflow state Draft"). The Purchase User requests approval: Pending Approval, and the Purchase User has no
   further action. The Purchase Manager approves: the order is submitted, in Approved, with status "To Receive and
   Bill".
2. **Reject and resubmit.** The Purchase Manager rejects a pending order: Rejected. While pending, the Purchase User
   could not save it; once rejected they change the quantity, save, and request approval again.
3. **Sales order above an amount.** With the Sales Order Approval workflow at 1,000: an order of 500 is submitted
   with Submit (state Approved); an order of 2,000 is refused, goes through Request Approval, and the Sales Manager
   approves it.
4. **A workflow of your own, no self-approval, cancel through the workflow.** On Journal Entry: Draft → Approve →
   Approved (Accounts Manager, self-approval off), Approved → Cancel → Cancelled (Accounts Manager). The Accounts
   Manager who created an entry cannot approve it; another Accounts Manager can, and the entry posts. The Cancel
   button is refused for an Accounts User; the Cancel action cancels the entry and reverses its GL rows (debits equal
   credits, balances back to zero).
5. **Workflow rules.** A transition out of Cancelled, from Approved back to Draft, or from Draft to Cancelled is
   refused; a workflow whose first state is submitted is refused; activating a second workflow on Journal Entry
   deactivates the first; with none active, Journal Entry submits as before.
6. **Inbox and email.** Requesting approval opens a record for the Purchase Manager role: it is in the Purchase
   Manager's inbox, not the Purchase User's, and the Purchase Manager is emailed. Approving completes it. Rejecting
   and requesting again opens a new one (one Completed and one Open for Pending Approval).
7. **Conditions.** A condition on a field the body does not have never holds; `baseGrandTotal > 999.99` holds for
   1,000 (compared as decimals, not text).
8. **Company isolation.** Company B cannot read or apply actions on company A's documents or workflows (404), and its
   inbox holds none of A's records; a raw query on `workflow_actions` scoped to B returns no row of A's.

## Deviations

See the decisions: one workflow per doctype, structured conditions, submittable documents only, System Manager holds
every role, documents the system submits are not governed, no update field and no transition tasks. Also not built:
bulk actions from the list, confirmation dialogs, email templates per state, approval by email link, and the
graphical workflow builder (states and transitions are edited as tables).
