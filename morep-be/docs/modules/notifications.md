# Notifications

Alerts sent by email or to the in-app bell when a record is created, saved, submitted or cancelled, when a field
changes (a workflow state too), or some days before or after a date on it. After Frappe's Notification and
Notification Log. Platform feature 5 of 6 (see `docs/PLAN.md`), built on the user's request (2026-12-09).

Reference: Frappe (MIT), `frappe/email/doctype/notification/` (events New, Save, Submit, Cancel, Days After, Days
Before, Value Change; channels; recipients by document field, by role, by address; condition; subject and message
templates; the daily run for date events) and `frappe/desk/doctype/notification_log/` (the bell: subject, document,
read flag, mark all as read). Studied for behaviour; nothing is copied.

Code: `src/shared/notifications.ts` (schema, events, templates), `src/modules/notifications/` (entities, rules,
service, scheduler, controller).

## Decisions

- **Channels** (user, 2026-12-09): Email (ZeptoMail) and System Notification (the bell). One channel per
  notification, as in Frappe; make two notifications for both.
- **Events:** New (masters: created; documents: first saved with a body, or made from another document), Save
  (every later save, master update or workflow action that keeps the docstatus), Submit, Cancel (submittable
  documents only), Value Change (a field differs from before the save; `workflowState` is the workflow state's name,
  so a workflow transition can be the trigger), Days Before and Days After (a date field, checked once a day).
- **Condition:** one field, operator and value, the same as a workflow transition's condition (Frappe takes a Python
  expression).
- **Templates:** the subject and message take `{{ doc.<field> }}`, `{{ doc.custom.<field> }}`, `{{ doc.name }}` and
  `{{ doctype }}`. A link field's record name is under the key without `Id` (`{{ doc.customer }}`). No logic, loops
  or filters (Frappe uses Jinja). Values are HTML-escaped in emails.
- **Recipients:** each row names a document field (holding a user id or an email address; `owner` is the document's
  creator), a role (its verified users), or an email address. A user gets the alert only if they may read the record:
  the doctype's module read permission and their user permissions. A plain email address that is not a user is sent
  the email as given.
- **When:** after the change has committed. A failed send is logged and never undoes the change. Alerts are sent
  within the request (no queue), except date events, which the daily run sends.
- **Date events:** the scheduler (with `JOBS_WORKER` and `NOTIFICATION_SCHEDULER`) checks each company hourly and
  runs each date notification at most once a day. The record's header fields (and custom fields) are the template's
  `doc`; child rows are not loaded for date events.
- **Who manages them:** resource `core` (System Manager), like workflows.

## Model

- `notifications` (master "Notification", named by `notificationName`): documentType, event, channel, enabled,
  subject, message, dateField, days, valueChanged, conditionField, conditionOperator, conditionValue, lastRunOn;
  child rows `notification_recipients`: receiverByField, receiverByRoleId, email.
- `notification_logs`: companyId, forUserId, fromUserId, subject, message, documentType, documentName, documentId, read,
  createdAt.

## Rules

- The document type is a master, a document, or a custom DocType of the company (not a child table).
- Submit and Cancel need a submittable doctype. Days Before and Days After need a date field (and days, 0 or more).
  Value Change needs the field to watch.
- At least one recipient; each row names a field, a role or an email address (a valid one).

## API

- `/masters/Notification`: the master routes (resource `core`).
- `GET /notifications`: the signed-in user's latest 50 bell entries and the unread count.
- `POST /notifications/:id/read`, `POST /notifications/read-all`.

## Screens

- Setup > Notification (list and form).
- The bell in the desk's module rail: unread count, the latest entries, each opening its record; Mark all as read.

## Acceptance scenarios

Each has a test in `test/notifications.e2e-spec.ts`.

1. **Email on submit.** A Sales Order Submit notification to the Sales Manager role, with a condition on the grand
   total, emails the manager with the template filled (`{{ doc.customer }}`, `{{ doc.grandTotal }}`, a custom field);
   an order under the threshold sends nothing.
2. **Bell on new.** A Customer New notification to the System Notification channel by role puts an entry in the
   bell; marking read and read-all work; another user does not see it.
3. **Value Change and workflow.** A notification on Value Change of `workflowState` fires when a workflow action
   moves the order, and not on a save that keeps the state.
4. **Recipients by field.** `owner` reaches the document's creator; a field holding an email address reaches it.
5. **Permissions.** A role member whose user permissions refuse the document gets nothing; a disabled notification
   sends nothing.
6. **Days Before.** A notification 2 days before a Sales Order's delivery date is sent by the daily run for the
   matching orders only, and once per day.
7. **Rules.** Submit on a master, Days Before without a date field, Value Change without a field, no recipients, a
   bad email, an unknown doctype, and managing without `core` are refused.
8. **Company isolation.** Another company's notifications neither fire on this company's records nor show in its
   bell.

## Deviations

See the decisions. Also not built: Slack, SMS and other channels, attaching the print PDF, "set property after
alert", "send to all assignees", the Method and Custom events, CC and BCC, per-user notification settings (Frappe's
Notification Settings), and real-time push of bell entries (the bell polls).
