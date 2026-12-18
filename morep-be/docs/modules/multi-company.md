# Multi-company

Gap 1 of the ERPNext gap list (`docs/PLAN.md`, "Closing the ERPNext gaps"). In ERPNext a user works in every company
of the site, and a company can have a parent (`Company.parent_company`, `is_group`). Morep had one company per user.

Decisions (user, 2026-12-17):

- A user can belong to several companies and switch between them.
- Companies form a tree. A parent company's System Manager is System Manager of every company below it
  ("inherited"). A child's own admins cannot see the parent.
- A parent's admin manages users, settings, customization, workflows and roles inside each child (by switching
  into it), and turns modules on or off per child company.

## Model

- `companies.parentCompanyId`: the parent, or null for a top-level company. Set when the child is created; it does
  not change.
- `companies.disabledModules`: resources (`buying`, `selling`, `assets`, `stock`, `manufacturing`, `projects`,
  `accounts`) switched off for the company. `core` and `setup` cannot be switched off.
- Membership: a user is a member of a company when they hold at least one role there (`user_roles`). Every user
  already needs one role, so no separate table is needed.
- `user_roles.inherited`: true for a System Manager role copied down from an ancestor company. These rows are
  rebuilt for the whole tree whenever roles, members or companies change (`CompanyTreeService.sync`). Because they
  are ordinary role rows, permission checks, workflow actors, notification recipients and saved-report visibility
  work without change.
- `users.companyId`: the company the user last worked in. Login opens it; if the user is no longer a member, login
  opens another company they belong to.

## Rules

1. Only a System Manager of the current company can create a child company. The child gets the same defaults as a
   registered company (chart of accounts, roles, workflows). Its name must be unused.
2. System Managers of a company and of all its ancestors are System Managers of the child, marked inherited.
3. Switching company needs membership. The API issues a new token pair for the chosen company and remembers it as
   the user's default.
4. Every authenticated request checks that the user is still a member of the token's company (a removed user is
   refused at once, not when the token expires).
5. Module toggles: a top-level company's System Manager sets its own; a child's are set only from one of its
   ancestors. A switched-off resource is refused by every permission check and is missing from
   `/users/me/permissions`, so its screens are hidden.
6. Adding an existing user to a company: the user must already belong to a company in the same tree. Anyone else
   is refused with "Email is already registered", as before.
7. Removing a user from a company: inherited members cannot be removed (they are managed in the parent), the
   company keeps at least one System Manager, and a user cannot be removed from their only company.
8. Changing roles replaces the user's own roles only; inherited roles stay. A company keeps at least one System
   Manager, inherited ones included.

## API

| Method and path                | Permission     | Purpose                                                |
| ------------------------------ | -------------- | ------------------------------------------------------ |
| `GET /company/mine`            | signed in      | Companies the user belongs to, with the current one    |
| `POST /auth/switch-company`    | signed in      | New token pair for another company the user belongs to |
| `GET /company/children`        | `core` read    | Every company below the current one, with its toggles  |
| `POST /company/children`       | System Manager | Create a child company of the current one              |
| `PUT /company/:id/modules`     | System Manager | Set a company's switched-off modules (rule 5)          |
| `POST /users/add-existing`     | `core` create  | Add a user from the same tree, with roles (rule 6)     |
| `DELETE /users/:id/membership` | `core` delete  | Remove a user from the current company (rule 7)        |

`GET /users` and `GET /users/:id` show each user's roles in the current company and whether their access there is
inherited.

## Screens

- The account menu in the desk rail lists the user's companies. Choosing one switches and reloads the desk.
- A switched-off module leaves the desk rail and the setup home, even where some of its pages belong to a
  resource that is still on (Manufacturing holds Material Request, a stock page).
- Setup > Companies: the companies below the current one, Add Company, and module switches per company.
- Users: Add Existing User, an "Inherited" badge, and Remove from Company.

## Tests (`test/multi-company.e2e-spec.ts`)

1. A System Manager creates a child; it is seeded, listed under children and in `mine`; switching opens it.
2. A user who becomes System Manager of the parent inherits the child; losing the role removes the access.
3. A child's own admin cannot switch to the parent, and cannot change the child's module toggles.
4. Switching a module off refuses its API and drops it from the user's permissions; switching it on restores it.
5. Adding an existing user from the tree works; a user from another tree is refused; inherited members and a
   user's only company cannot be removed; a removed user's token is refused.
6. Login opens the company the user last switched to.

## Deferred

- Consolidated financial statements across a group (ERPNext's consolidated reports).
- Inter-company invoices and journals.
- Moving a company to another parent.
