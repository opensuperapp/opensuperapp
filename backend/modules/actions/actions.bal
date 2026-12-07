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
import ballerina/log;
import ballerina/time;

# Handler type of the SRE incident acknowledge action.
public const TYPE_SRE_ACKNOWLEDGE = "sre-acknowledge";

# Server action handlers by type. A type missing here is rejected with 400.
public final readonly & map<ActionHandler> handlers = {
    [TYPE_SRE_ACKNOWLEDGE]: sreAcknowledge
};

# Seconds after which a `pending` state that was never completed may be taken over by a new tap.
configurable int pendingStaleSeconds = 120;

# How many times a claim is retried when it races another caller.
const int MAX_CLAIM_ATTEMPTS = 3;

# Parses the `push_notification.actions` column.
#
# Entries that do not match `ActionDefinition` are dropped and logged, so one bad entry cannot hide
# the others.
#
# + rawActions - Column value, nil when the notification has no actions
# + return - The parsed actions, or an error if the column is not a JSON array
public isolated function parseActions(string? rawActions) returns ActionDefinition[]|error {
    if rawActions is () || rawActions.trim() == "" {
        return [];
    }
    json parsed = check rawActions.fromJsonString();
    if parsed is () {
        return [];
    }
    if parsed !is json[] {
        return error("Notification actions are not a JSON array");
    }
    ActionDefinition[] actions = [];
    foreach json entry in parsed {
        ActionDefinition|error action = entry.cloneWithType();
        if action is error {
            log:printWarn("Skipping a malformed notification action", action);
            continue;
        }
        actions.push(action);
    }
    return actions;
}

# Builds the actions returned to the app: the definitions without their payload, with their states.
#
# + rawActions - `push_notification.actions` column value
# + states - States of this notification's actions, keyed by action ID
# + now - Current time, to spot a `pending` state that has gone stale
# + staleSeconds - Age after which a `pending` state can be taken over by a new tap
# + return - Actions to return, [] when there are none or the column cannot be parsed
public isolated function toNotificationActions(string? rawActions, map<ActionState> states,
        time:Utc now = time:utcNow(), int staleSeconds = pendingStaleSeconds)
        returns NotificationAction[] {
    ActionDefinition[]|error actions = parseActions(rawActions);
    if actions is error {
        log:printWarn("Ignoring unreadable notification actions", actions);
        return [];
    }
    NotificationAction[] views = [];
    foreach ActionDefinition action in actions {
        NotificationAction view = {
            id: action.id,
            kind: action.kind,
            label: action.label,
            'type: action?.'type,
            target: action?.target,
            expiresAt: action?.expiresAt,
            state: presentState(states[action.id], now, staleSeconds)
        };
        // Passed through as stored, including values this backend does not know: the app decides.
        // A non-string style only affects looks, so it is ignored rather than dropping the action.
        json style = action?.style;
        if style is string {
            view.style = style;
        }
        string? confirm = action?.confirm;
        if confirm is string {
            view.confirm = confirm;
        }
        views.push(view);
    }
    return views;
}

# A `pending` state older than `staleSeconds` belongs to a run that never finished, and the next
# tap takes it over. It is shown as `failed` so the app offers a retry instead of a spinner that
# never ends.
#
# + state - Stored state, if any
# + now - Current time
# + staleSeconds - Age after which a `pending` state can be taken over
# + return - The state to show the app
isolated function presentState(ActionState? state, time:Utc now, int staleSeconds) returns ActionState? {
    if state is () || state.status != "pending" {
        return state;
    }
    time:Utc|error actedAt = time:utcFromString(state.actedAt);
    if actedAt is error || time:utcDiffSeconds(now, actedAt) <= <decimal>staleSeconds {
        return state;
    }
    return {
        actionId: state.actionId,
        status: "failed",
        actedBy: state.actedBy,
        actedAt: state.actedAt,
        result: {"error": "The last attempt didn't finish. Try again."}
    };
}

# Performs a server action of a notification the caller is a recipient of.
#
# The first recipient to act closes the action for everyone: a `pending` row is claimed before
# the handler runs, `done` and `expired` are final, and only a `failed` action can be retried.
# The outcome is recorded only while this caller's claim still owns the row: if the handler ran
# past `staleSeconds` and another caller took the action over, this run's outcome is dropped.
#
# + store - Action state persistence
# + notificationId - ID of the notification
# + rawActions - The notification's `actions` column
# + actionId - ID of the action to perform
# + caller - The user performing the action
# + registry - Handlers by type
# + now - Current time, for the expiry check and the time of the claim
# + staleSeconds - Age after which a `pending` state is treated like `failed`
# + return - Classification and state, or an error on a storage or data failure
public isolated function performAction(ActionStateStore store, int notificationId, string? rawActions,
        string actionId, Caller caller, map<ActionHandler> registry = handlers, time:Utc now = time:utcNow(),
        int staleSeconds = pendingStaleSeconds) returns PerformResult|error {

    ActionDefinition[] actions = check parseActions(rawActions);
    ActionDefinition[] matches = actions.filter(a => a.id == actionId);
    if matches.length() == 0 {
        return {code: "not_found", message: "Action not found"};
    }
    ActionDefinition action = matches[0];
    if action.kind != KIND_SERVER {
        return {code: "bad_request", message: string `Action kind '${action.kind}' cannot be performed on the server`};
    }
    string? handlerType = action?.'type;
    ActionHandler? handler = handlerType is string ? registry[handlerType] : ();
    if handler is () {
        return {code: "bad_request", message: string `Unknown action type '${handlerType ?: ""}'`};
    }

    boolean expired = isExpired(action?.expiresAt, now);
    ActionStatus claimStatus = expired ? "expired" : "pending";
    // Whole seconds, the precision `acted_at` is stored at, so the claim matches the row exactly.
    Claim claim = {actedBy: caller.userId, actedAt: now[0]};

    boolean claimed = false;
    foreach int _ in 0 ..< MAX_CLAIM_ATTEMPTS {
        ActionState? existing = check store.getState(notificationId, actionId);
        if existing is ActionState {
            if existing.status == "done" || existing.status == "expired" {
                return {code: "ok", state: existing};
            }
        }
        if existing is () {
            claimed = check store.insertState(notificationId, actionId, claimStatus, claim);
        } else if existing.status == "pending" {
            // A fresh pending is another tap in flight; only a stale one, whose handler run never
            // recorded an outcome, may be taken over.
            claimed = check store.reclaimStalePending(notificationId, actionId, claimStatus, claim,
                    staleSeconds);
            if !claimed {
                ActionState? current = check store.getState(notificationId, actionId);
                if current is ActionState && current.status == "pending" {
                    return {code: "conflict", state: current};
                }
                continue;
            }
        } else {
            claimed = check store.reclaimFailed(notificationId, actionId, claimStatus, claim);
        }
        if claimed {
            break;
        }
        // Lost a race with another caller; read what they wrote and apply the rules again.
    }
    if !claimed {
        return error("Could not claim the action after repeated races", notificationId = notificationId,
                actionId = actionId);
    }

    if !expired {
        HandlerOutcome outcome = runHandler(handler, {
            notificationId,
            actionId,
            payload: toPayload(action?.payload),
            caller
        });
        boolean recorded = check store.completeState(notificationId, actionId, claim, outcome.status,
                outcome.result);
        if !recorded {
            // This run outlived `staleSeconds` and another caller took the action over; its outcome
            // stands and this one is dropped. Return what is stored now.
            log:printWarn("Dropping the outcome of a superseded action run", notificationId = notificationId,
                    actionId = actionId, status = outcome.status);
        }
    }

    ActionState? state = check store.getState(notificationId, actionId);
    if state is () {
        return error("Action state disappeared after it was written", notificationId = notificationId,
                actionId = actionId);
    }
    return {code: "ok", state};
}

# Runs a handler, turning an error or a panic into a `failed` outcome.
#
# + handler - Handler to run
# + context - Handler input
# + return - The handler outcome
isolated function runHandler(ActionHandler handler, ActionContext context) returns HandlerOutcome {
    HandlerOutcome|error outcome = trap handler(context);
    if outcome is error {
        log:printError("Notification action handler failed", outcome, notificationId = context.notificationId,
                actionId = context.actionId);
        return {status: "failed", result: {"error": outcome.message()}};
    }
    return outcome;
}

# Whether an action's expiry has passed. An unparseable expiry counts as passed, so a bad
# definition fails closed rather than staying actionable forever.
#
# + expiresAt - RFC 3339 expiry, or nil when the action never expires
# + now - Current time
# + return - True when the action can no longer be performed
isolated function isExpired(string? expiresAt, time:Utc now) returns boolean {
    if expiresAt is () {
        return false;
    }
    time:Utc|error expiry = time:utcFromString(expiresAt);
    if expiry is error {
        log:printWarn("Treating an unparseable action expiry as passed", expiry, expiresAt = expiresAt);
        return true;
    }
    return time:utcDiffSeconds(now, expiry) >= 0d;
}

# Normalises an action payload to a JSON object.
#
# + payload - Payload from the action definition
# + return - The payload, or an empty object when it is absent or not an object
isolated function toPayload(json payload) returns map<json> => payload is map<json> ? payload : {};
