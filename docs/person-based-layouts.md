# Person-Based Workspaces

Satvaseekr resolves a person's workspace from their Person Profile, function access, and dashboard type. Roles provide defaults; function access is the authoritative permission layer.

## Person types

- `internal_user`: a person with a linked login and a My Work workspace.
- `external_worker`: a karigar, dyer, tailor, finisher, embroiderer, jobber, or workshop tracked through a Person Passport and production ledger. A login is not required.
- `supplier`, `customer`, and `other`: relationship profiles with linked operational records.

Existing profiles are normalized when the local store loads, so older saved records remain compatible.

## Dashboard types

- `owner_admin_dashboard`
- `operations_manager_dashboard`
- `purchase_dashboard`
- `warehouse_dashboard`
- `production_manager_dashboard`
- `sales_dashboard`
- `catalogue_designer_dashboard`
- `accounts_dashboard_later`
- `external_worker_profile_layout`

`getMyWorkLayoutForPerson()` returns the sections, forms, quick actions, modules, search/scan flags, and field visibility used by the active workspace.

## Access and navigation

`getFunctionAccessForPerson()` combines the role preset, per-person access, and entity permission overrides. `getNavigationForPerson()` then exposes only implemented routes supported by those functions. Owners can edit role presets and function grants from an internal user's **Access & Functions** tab.

During local development, authenticated owners/admins also receive a **Persona Preview** control in the top bar. It can filter login personas by dashboard type, search by name/role/department, preview their navigation and generated forms, and switch the active operational persona. The control is excluded from production builds so it cannot become a production impersonation path.

Sensitive data uses `canPersonViewField()`. Sales, warehouse, catalogue, and external-worker layouts hide cost, margin, payment, private customer, owner-note, and internal QC fields unless an owner grants a specific exception.

## Work routing

`findEligiblePeopleForWorkItem()` routes workflow tasks to active internal users with the required function. Department and location are ranking signals. If no eligible specialist exists, the task falls back to an owner/admin. External workers remain assignees on production records but do not receive internal My Work tasks unless explicitly linked to a login.

## External worker ledger

External worker Person Passports expose current work, job issues, receive/QC history, rates and payment status, quality/corrections, and profile details using existing production records. No synthetic work or payment rows are created.

## Search and actions

Master Search and scan resolve records into `ProductItemActionPanel`. Actions are shown only when both conditions are true:

1. the person has the required function;
2. the action is valid for the current product or record state.

The panel highlights a suggested next action while retaining other valid actions.
