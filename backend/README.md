# OpenSuperApp Mobile Backend

This is the Ballerina-based backend for the SuperApp Mobile platform.
It powers the mobile experience by exposing RESTful APIs, integrating with databases and various internal domain services to deliver dynamic content and secure data flows.

The backend is built with a modular architecture, emphasizing scalability, security, and reusability, making it adaptable for diverse enterprise and open-source use cases.

## Project Structure

```bash
backend/
├── Ballerina.toml # Ballerina project metadata and dependency configuration
├── Dependencies.toml # Auto generated file that records the resolved dependencies of the project
├── service.bal # Main service layer exposing HTTP endpoints
├── utils.bal # Common utility/helper functions
├── constants.bal # Common constants
├── types.bal # Types for root level
├── config.toml.local # Sample config file
├── resources/migrations/ # Numbered, hand-applied database migrations
├── modules
│   ├── actions/ # Notification action handlers (e.g. sre-acknowledge) and their state machine
│   ├── database/ # Database access module
│   ├── authorization/ # Authorization module
│   ├── entity/ # Integration with entity domain module to retrieve user data
│   ├── scim/ # Integration with scim module to retrieve user details
```

## Setup

- Install the ballerina version mentioned in the `Ballerina.toml` file.

```bash
cd backend
bal build
```

- Configure the configurations using `config.toml` file as per the `config.toml.local`.

```bash
bal run
```

## Available API Endpoints

- The following is a summary of the backend API routes, including their purpose and return types. All endpoints use JWT-based authentication.

| Endpoint                                    | Method | Description                                           | Response Type      |
| ------------------------------------------- | ------ | ----------------------------------------------------- | ------------------ |
| `/app-configs`                              | GET    | Fetch super app configurations                        | `AppConfig`        |
| `/user-info`                                | GET    | Fetch user information of the logged-in user          | `Employee`         |
| `/micro-apps`                               | GET    | Retrieve all micro apps available to the user         | `MicroApp[]`       |
| `/micro-apps/{appId}`                       | GET    | Retrieve details of a specific micro app by App ID    | `MicroApp`         |
| `/versions?platform={ios/android}`          | GET    | Retrieve Super App version info for a platform        | `Version[]`        |
| `/users/user-configs`                       | GET    | Fetch user's downloaded micro app configurations      | `UserConfig[]`     |
| `/users/user-configs`                       | POST   | Add/update user's downloaded micro app configurations | `201 Created`      |
| `/users/fcm-tokens?group=test&startIndex=0` | GET    | Fetch user's fcm tokens for a given group             | `FcmTokenResponse` |
| `/users/fcm-tokens`                         | POST   | Add FCM token of a user                               | `201 Created`      |
| `/users/fcm-tokens`                         | DELETE | Delete FCM token of a user                            | `200 OK`           |
| `/user/notifications?startIndex=0`          | GET    | Notifications of the user, each with its `actions`    | `NotificationResponse` |
| `/user/notifications/{id}/actions/{actionId}` | POST | Perform a server action of a notification            | `ActionState`      |

### Notification actions

A notification can carry action buttons, written by the push service into
`push_notification.actions` (migration 003). `GET /user/notifications` returns them without their
server-only `payload`, each with its `state` (`null` until somebody acts) from
`push_notification_action_state` (migration 004). An action is shared by every recipient: the first
one to act closes it for everyone.

Each action may also carry `style` (how the button is drawn: `primary`, `secondary`, `destructive`
or `plain`) and `confirm` (how the tap is confirmed before acting: `none`, `tap` or `auth`). Both
are optional strings, returned exactly as stored, values this backend does not know included: the
app decides how to treat them (absent means `secondary` and `none`). They are omitted from the
response when the stored action has none. A `style` that is not a string (or `null`) is ignored and
omitted; an action whose `confirm` is not a string is dropped, so a confirmation is never silently
lost. Confirmation is a client concern: `POST` does
not look at either field.

`POST /user/notifications/{id}/actions/{actionId}` (no body) returns the `ActionState`
`{actionId, status, actedBy, actedAt, result}`:

- `404` when the notification does not exist, the caller is not a recipient (UUID in
  `target_users` or a group in `target_roles`), or the action is not on it.
- `400` for a `route` action (opened on the device) or an unknown server action type.
- `200` with the existing state when it is `done` or `expired`; the handler does not run again.
- `409` with the state while it is `pending` (another tap is in flight).
- A `failed` action may be retried. Past its `expiresAt` it is recorded as `expired`.
- A `pending` state untouched for longer than `pendingStaleSeconds` (default 120, set under
  `[superapp_mobile_service.actions]`) is treated like `failed`: its handler run never recorded an
  outcome, e.g. the backend restarted mid-call. The next tap takes it over with a guarded update,
  so only one caller wins, and runs the handler again. A fresh `pending` still returns `409`.
  `GET /user/notifications` shows such a stale `pending` as `failed` (with a "try again" error), so
  the app offers a retry instead of a spinner that never ends.
  An outcome is recorded only under the claim that ran the handler (the `acted_by` and `acted_at`
  it wrote): if the earlier run does finish after the takeover, its outcome is dropped with a
  warning and that caller gets the stored state, so the reclaimer's outcome stands.
- Otherwise the state is claimed as `pending`, the handler runs, and the outcome (`done` or
  `failed` with `{"error": ...}`) is returned with `200`.

Every attempt, refused ones included, is written to `audit_log` (category `notification`).
Handlers live in `modules/actions`; `sre-acknowledge` uses the `[sreIncident]` settings in
`config.toml.local`.

## Schema Definitions

  <img src="../resources/schema.png" alt="Schema Diagram" width="700"/>

| Table Name            | Description                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **micro_app**         | Stores micro app details, including micro app ID, name, description, promo text, icon URL, and banner image URL.   |
| **micro_app_role**    | Manages micro app accessibility based on specific user groups, allowing apps to be specialized for certain groups. |
| **superapp_version**  | Stores release versions, release notes, and other details about the Super App.                                     |
| **micro_app_version** | Stores release versions, release notes, and other details about micro-apps.                                        |
| **user_config**       | Stores user details and configurations for the Super App.                                                          |
| **app_configs**       | Stores configurations for the Super App.                                                                           |
| **device_token**      | Stores FCM tokens of a device.                                                                                     |
| **push_notification_action_state** | Outcome of each notification server action, one row per notification and action. |
| **audit_log**         | Append-only trail of user actions across superapp features, e.g. issuing a business card wallet pass.             |

### audit_log

A single generic table shared by every feature rather than one audit table per feature. A row is
`category` (the feature), `action` (what happened), the actor, a human readable `description`, and a
small `metadata` JSON blob. Keep PII out of `metadata`, the actor email is already its own column.

Rows are only ever written server-side, from inside the resource that performed the action, and only
after that action has actually succeeded. There is no endpoint for writing them, a log a client can
post arbitrary rows into is not an audit log. Nothing updates or deletes rows either.

New features should reuse this table through `database:addAuditLog` instead of adding their own.
The DDL lives in `resources/migrations/001_audit_log.sql`.

## Database migrations

Schema changes live in `resources/migrations/` as numbered SQL scripts. There is no migration tool:
each script is run by hand, in number order.

- `000_baseline.sql` is the schema as of 2026-12-02. A new database starts from it.
- Every later change is a new file named `NNN_short_description.sql`, the next unused number.
  If two open PRs pick the same number, the one that merges second renumbers its file.
- A merged migration is never edited. Fix it with a new migration.
- A PR that adds a migration says in its description to run it on each environment before
  deploying the backend that depends on it.

To see whether a database has a migration, check for the table or column that migration adds.

---
