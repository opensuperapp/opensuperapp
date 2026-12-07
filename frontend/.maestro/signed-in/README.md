# Signed-in suite

Flows that need a signed-in user. Unlike `../smoke`, they launch without
clearing state, so the sign-in from an earlier session carries over. Some of
them act on data, so run them only against a local backend and database.

| Flow | Checks |
| --- | --- |
| `16-notification-actions.yml` | A seeded notification's Acknowledge button (`sre-acknowledge`, confirm `tap`) asks "Acknowledge?", and after confirming the button shows the POST's result, "Acknowledged by <email>", disabled. It does not wait for the background refetch of the list |

## 1. Local backend and fake incident API

`sre-acknowledge` (`backend/modules/actions/sre_acknowledge.bal`) reads
`payload.incidentId` from the action, gets a client-credentials token from
`tokenUrl`, then calls the incident API at `url`:

- `GET /incidents/{incidentId}`: if `state` is `acknowledged` or `resolved` it
  reports done with the stored `acknowledgedBy`.
- Otherwise `POST /incidents/{incidentId}/acknowledge` with
  `{"acknowledgedBy": "<caller email>"}`, and reports done as the caller.

If `url` is empty the tap is recorded as `failed` and nothing is called.
Below is a stand-in for both endpoints. Save it outside the repo and run it with
`python3 fake_incident_api.py`:

```python
import json, re
from http.server import BaseHTTPRequestHandler, HTTPServer

acked = {}  # incident id -> email

class Fake(BaseHTTPRequestHandler):
    def reply(self, body, code=200):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        m = re.fullmatch(r"/incidents/([^/]+)", self.path)
        if not m:
            return self.reply({"message": "not found"}, 404)
        by = acked.get(m[1])
        self.reply({"id": m[1], "state": "acknowledged" if by else "open", "acknowledgedBy": by})

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path == "/token":
            return self.reply({"access_token": "fake-token", "token_type": "Bearer", "expires_in": 3600})
        m = re.fullmatch(r"/incidents/([^/]+)/acknowledge", self.path)
        if not m:
            return self.reply({"message": "not found"}, 404)
        acked[m[1]] = json.loads(body)["acknowledgedBy"]
        self.reply({"id": m[1], "state": "acknowledged", "acknowledgedBy": acked[m[1]]})

HTTPServer(("127.0.0.1", 8290), Fake).serve_forever()
```

Point the backend's `Config.toml` at it (the other keys as in
`backend/config.toml.local`):

```toml
[superapp_mobile_service.actions.sreIncident]
url = "http://127.0.0.1:8290"
tokenUrl = "http://127.0.0.1:8290/token"
clientId = "fake-client"
clientSecret = "fake-secret"
```

Then `cd backend && bal run` (it listens on port 9090). The local database must
have `backend/resources/migrations/000`–`004` applied, in order.

## 2. A signed-in app on the local backend

The flow reuses whatever session the app already has; it never signs in.

1. Build a **dev** build with `EXPO_PUBLIC_BACKEND_BASE_URL` in `frontend/.env`
   set to the local backend: `http://localhost:9090` on the iOS simulator,
   `http://10.0.2.2:9090` on the Android emulator. Only dev builds
   (`__DEV__`) send the access token as `x-jwt-assertion`
   (`frontend/utils/requestHandler.ts`), which is the header the backend reads
   the caller from when no gateway sits in front of it. A release build gets
   "Missing invoker info header!" from a local backend.
2. Start the app and sign in by hand: Profile > Sign In, through the IdP that
   `.env` configures. The Chat tab appearing means signed in; the flow waits
   for it.
3. Do not run `../smoke` (or anything with `clearState`) afterwards: it clears
   the session.

## 3. Seed the notification

A user sees a notification when their UUID is in `push_notification.target_users`
or one of their groups is in `target_roles` (both comma-separated lists). The
backend takes the UUID from the `userid` claim of the access token and the
email from its `email` claim (`backend/modules/authorization/authorization.bal`).

Finding your UUID (not verified which of these the app triggers on sign-in):
`SELECT uuid FROM user_config;` once the app has saved user configs, or run the
backend with `[ballerina.log] level = "DEBUG"` and read `userId` from its
"Fetched user configurations" / "Adding device token" log lines.

Against the local database only:

```sql
INSERT INTO push_notification (title, message, actions, target_users, created_by)
VALUES (
  'Maestro: INC-1001 is open',
  'Fake incident for the signed-in Maestro suite.',
  JSON_ARRAY(JSON_OBJECT(
    'id', 'acknowledge',
    'kind', 'server',
    'type', 'sre-acknowledge',
    'label', 'Acknowledge',
    'confirm', 'tap',
    'payload', JSON_OBJECT('incidentId', 'INC-1001')
  )),
  '<your-user-uuid>',
  'maestro@example.com'
);
SELECT LAST_INSERT_ID();
```

The action id must be `acknowledge` (the flow's testID is
`notification-action-<id>-acknowledge`) and the label `Acknowledge`. "No
state" means no `push_notification_action_state` row for it; a fresh insert
has none. The first run acknowledges it for good, so seed a new row per run,
or reset it with
`DELETE FROM push_notification_action_state WHERE notification_id = <id>;`
(the stub then reports the incident already acknowledged by the same email,
so the flow still passes until the stub restarts).

## 4. Run

`NOTIFICATION_ID` is required: the flow fails at once without it, so it only
ever checks the notification it tapped. Run from the folder that should hold
the screenshots (`takeScreenshot` writes to the current directory), with
`FRONTEND` set to the `frontend/` path:

```bash
APP_ID=$(cd "$FRONTEND" && node -p "require('dotenv').config({ quiet: true }).parsed.BUNDLE_IDENTIFIER")

# Android (emulator-5554 or whatever `adb devices` lists)
maestro --device emulator-5554 test \
  -e BUNDLE_IDENTIFIER="$APP_ID" -e NOTIFICATION_ID=<id> \
  "$FRONTEND/.maestro/signed-in/16-notification-actions.yml"

# iOS (UDID from `xcrun simctl list devices booted`)
maestro --device <simulator UDID> test \
  -e BUNDLE_IDENTIFIER="$APP_ID" -e NOTIFICATION_ID=<id> \
  "$FRONTEND/.maestro/signed-in/16-notification-actions.yml"
```

If the Android package differs from `BUNDLE_IDENTIFIER`, pass the
`ANDROID_PACKAGE` value as `BUNDLE_IDENTIFIER` on Android.
