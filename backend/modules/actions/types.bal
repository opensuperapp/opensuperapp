// Copyright (c) 2026 WSO2 LLC. (https://www.wso2.com).
//
// WSO2 LLC. licenses this file to you under the Apache License,
// Version 2.0 (the "License"); you may not use this file except
// in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.

# Outcome of a server action, as stored in `push_notification_action_state.status`.
public type ActionStatus "pending"|"done"|"failed"|"expired";

# Final status a handler can report.
public type HandlerStatus "done"|"failed";

# Kind of action that runs on the server.
public const KIND_SERVER = "server";

# Kind of action that only opens a micro app on the device.
public const KIND_ROUTE = "route";

# Micro app a route action opens.
public type RouteTarget record {
    # ID of the micro app to open
    string microAppId;
    # Data handed to the micro app on launch
    json launchData?;
};

# An action as stored in `push_notification.actions`, written by the push service.
#
# Kept open and lenient: an entry the backend does not understand is dropped from the response
# rather than failing the whole notifications page.
public type ActionDefinition record {
    # Action ID, unique within the notification
    string id;
    # `server` or `route`
    string kind;
    # Button label
    string label;
    # Handler type of a server action
    string? 'type?;
    # Handler input of a server action. Never returned to the app.
    json payload?;
    # Micro app a route action opens
    RouteTarget? target?;
    # RFC 3339 instant after which the action can no longer be performed
    string? expiresAt?;
    # How the app draws the button (e.g. `primary`, `destructive`). Passed through when it is a
    # string; any other value is ignored, as if absent.
    json style?;
    # How the app confirms the tap before acting (e.g. `none`, `tap`). Passed through as stored.
    string confirm?;
};

# Outcome of a server action on a notification, shared by every recipient.
public type ActionState record {|
    # ID of the action
    string actionId;
    # Current status
    ActionStatus status;
    # UUID of the user who acted
    string actedBy;
    # When the user acted, RFC 3339 in UTC
    string actedAt;
    # Handler output shown to the app
    json result;
|};

# An action as returned to the app: the stored definition without its payload, plus its state.
public type NotificationAction record {|
    # Action ID, unique within the notification
    string id;
    # `server` or `route`
    string kind;
    # Button label
    string label;
    # Handler type of a server action
    string? 'type;
    # Micro app a route action opens
    RouteTarget? target;
    # RFC 3339 instant after which the action can no longer be performed
    string? expiresAt;
    # How the app draws the button, as stored; absent when the definition has none
    string style?;
    # How the app confirms the tap before acting, as stored; absent when the definition has none
    string confirm?;
    # Outcome, or nil when nobody has acted yet
    ActionState? state;
|};

# A caller's claim on an action state: the `acted_by` and `acted_at` it wrote. Only the holder of
# the current claim may record the outcome, so a run whose claim was taken over cannot overwrite
# the outcome of the run that took it over.
public type Claim readonly & record {|
    # UUID of the user who claimed the state
    string actedBy;
    # When the state was claimed, in whole seconds since the epoch
    int actedAt;
|};

# The user performing an action.
public type Caller record {|
    # UUID of the user
    string userId;
    # Email of the user
    string email;
|};

# Input handed to an action handler.
public type ActionContext record {|
    # ID of the notification the action belongs to
    int notificationId;
    # ID of the action
    string actionId;
    # Handler input from the action definition
    map<json> payload;
    # The user performing the action
    Caller caller;
|};

# What a handler reports back. Returning an error is the same as `failed` with that message.
public type HandlerOutcome record {|
    # Final status
    HandlerStatus status;
    # Output shown to the app
    json result;
|};

# A server action handler.
public type ActionHandler isolated function (ActionContext context) returns HandlerOutcome|error;

# Persistence of action states, so the state machine can be exercised without a database.
public type ActionStateStore isolated object {
    # Reads the state of an action.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    # + return - The state, nil when nobody has acted, or an error
    public isolated function getState(int notificationId, string actionId) returns ActionState|error?;

    # Inserts the first state of an action.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    # + status - Status to record (`pending` or `expired`)
    # + claim - Claim to record
    # + return - True when inserted, false when another caller already created the row
    public isolated function insertState(int notificationId, string actionId, ActionStatus status, Claim claim)
        returns boolean|error;

    # Takes over a `failed` state for a retry. Only one concurrent caller can win.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    # + status - Status to move to (`pending` or `expired`)
    # + claim - Claim to record
    # + return - True when this caller took it over, false when it is no longer `failed`
    public isolated function reclaimFailed(int notificationId, string actionId, ActionStatus status, Claim claim)
        returns boolean|error;

    # Takes over a `pending` state that has not been updated for `staleSeconds`, left behind by a
    # handler run that never recorded its outcome (e.g. the process died). Only one concurrent
    # caller can win.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    # + status - Status to move to (`pending` or `expired`)
    # + claim - Claim to record
    # + staleSeconds - How long a `pending` state must be untouched to count as stale
    # + return - True when this caller took it over, false when it is not a stale `pending`
    public isolated function reclaimStalePending(int notificationId, string actionId, ActionStatus status,
            Claim claim, int staleSeconds) returns boolean|error;

    # Records the handler's outcome on a `pending` state, only while it still holds `claim`.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    # + claim - Claim this caller made before running the handler
    # + status - Final status
    # + result - Handler output
    # + return - True when recorded, false when the state is no longer `pending` under this claim
    # (another caller took it over), or an error if the update fails
    public isolated function completeState(int notificationId, string actionId, Claim claim, HandlerStatus status,
            json result) returns boolean|error;
};

# HTTP-like classification of a perform attempt.
public type PerformCode "ok"|"not_found"|"bad_request"|"conflict";

# Result of a perform attempt.
public type PerformResult record {|
    # Classification
    PerformCode code;
    # State to return (for `ok` and `conflict`)
    ActionState? state = ();
    # Reason (for `not_found` and `bad_request`)
    string? message = ();
|};

# `[sreIncident]` configuration of the SRE incident API.
public type SreIncidentConfig record {|
    # Base URL of the incident API
    string url = "";
    # OAuth2 token endpoint for the client credentials grant
    string tokenUrl = "";
    # OAuth2 client ID
    string clientId = "";
    # OAuth2 client secret
    string clientSecret = "";
    # Request timeout in seconds
    decimal timeout = 10;
|};

# Incident as returned by the incident API.
type Incident record {
    # Incident ID
    string id?;
    # `open`, `acknowledged` or `resolved`
    string state;
    # Email of whoever acknowledged it
    string? acknowledgedBy = ();
};
