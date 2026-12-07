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
import ballerina/test;
import ballerina/time;

const string ACTIONS = string `[
    {"id": "acknowledge", "kind": "server", "label": "Acknowledge", "type": "test-ok",
        "payload": {"incidentId": "INC-0001"}},
    {"id": "open", "kind": "route", "label": "Open", "target": {"microAppId": "incident-app",
        "launchData": {"incidentId": "INC-0001"}}},
    {"id": "mystery", "kind": "server", "label": "Mystery", "type": "no-such-type"},
    {"id": "late", "kind": "server", "label": "Late", "type": "test-ok", "expiresAt": "2026-01-01T00:00:00Z"}
]`;

final readonly & Caller alice = {userId: "00000000-0000-4000-8000-00000000000a", email: "alice@example.com"};
final readonly & Caller bob = {userId: "00000000-0000-4000-8000-00000000000b", email: "bob@example.com"};

final time:Utc testNow = check time:utcFromString("2026-12-03T10:00:00Z");

isolated int handlerCalls = 0;

isolated function okHandler(ActionContext context) returns HandlerOutcome|error {
    lock {
        handlerCalls += 1;
    }
    return {status: "done", result: {acknowledgedBy: context.caller.email, incidentId: context.payload["incidentId"]}};
}

isolated function failingHandler(ActionContext context) returns HandlerOutcome|error {
    lock {
        handlerCalls += 1;
    }
    return error("Incident API unreachable");
}

final readonly & map<ActionHandler> okHandlers = {"test-ok": okHandler};
final readonly & map<ActionHandler> failingHandlers = {"test-ok": failingHandler};

isolated function calls() returns int {
    lock {
        return handlerCalls;
    }
}

# In-memory `ActionStateStore` with the same claim semantics as the database one.
isolated class MemoryStore {
    *ActionStateStore;

    private map<ActionState> states = {};
    # Keys of pending states old enough to count as stale.
    private map<boolean> stale = {};
    # When set, the next insert loses a race to bob, who inserts a pending row first.
    private boolean loseNextInsert = false;

    isolated function init(boolean loseNextInsert = false) {
        self.loseNextInsert = loseNextInsert;
    }

    isolated function seed(int notificationId, ActionState state, boolean stale = false) {
        lock {
            string key = stateKey(notificationId, state.actionId);
            self.states[key] = state.clone();
            if stale {
                self.stale[key] = true;
            }
        }
    }

    public isolated function getState(int notificationId, string actionId) returns ActionState|error? {
        lock {
            return self.states[stateKey(notificationId, actionId)].clone();
        }
    }

    # Marks a `pending` state as stale, as if its handler run had outlived `staleSeconds`.
    #
    # + notificationId - Notification ID
    # + actionId - Action ID
    isolated function markStale(int notificationId, string actionId) {
        lock {
            self.stale[stateKey(notificationId, actionId)] = true;
        }
    }

    public isolated function insertState(int notificationId, string actionId, ActionStatus status,
            Claim claim) returns boolean|error {
        lock {
            string key = stateKey(notificationId, actionId);
            if self.loseNextInsert {
                self.loseNextInsert = false;
                self.states[key] = {actionId, status: "pending", actedBy: bob.userId,
                    actedAt: "2026-12-03T09:59:59Z", result: ()};
                return false;
            }
            if self.states.hasKey(key) {
                return false;
            }
            self.states[key] = {actionId, status, actedBy: claim.actedBy, actedAt: claimTime(claim), result: ()};
            return true;
        }
    }

    public isolated function reclaimFailed(int notificationId, string actionId, ActionStatus status,
            Claim claim) returns boolean|error {
        lock {
            string key = stateKey(notificationId, actionId);
            ActionState? existing = self.states[key];
            if existing is () || existing.status != "failed" {
                return false;
            }
            self.states[key] = {actionId, status, actedBy: claim.actedBy, actedAt: claimTime(claim), result: ()};
            return true;
        }
    }

    public isolated function reclaimStalePending(int notificationId, string actionId, ActionStatus status,
            Claim claim, int staleSeconds) returns boolean|error {
        lock {
            string key = stateKey(notificationId, actionId);
            ActionState? existing = self.states[key];
            if existing is () || existing.status != "pending" || !self.stale.hasKey(key) {
                return false;
            }
            _ = self.stale.remove(key);
            self.states[key] = {actionId, status, actedBy: claim.actedBy, actedAt: claimTime(claim), result: ()};
            return true;
        }
    }

    public isolated function completeState(int notificationId, string actionId, Claim claim,
            HandlerStatus status, json result) returns boolean|error {
        lock {
            string key = stateKey(notificationId, actionId);
            ActionState? existing = self.states[key];
            if existing is () || existing.status != "pending" || existing.actedBy != claim.actedBy
                    || existing.actedAt != claimTime(claim) {
                return false;
            }
            existing.status = status;
            existing.result = result.clone();
            return true;
        }
    }
}

isolated function claimTime(Claim claim) returns string => time:utcToString([claim.actedAt, 0]);

isolated function stateKey(int notificationId, string actionId) returns string =>
    string `${notificationId}/${actionId}`;

@test:Config
function testUnknownActionIsNotFound() returns error? {
    PerformResult result = check performAction(new MemoryStore(), 1, ACTIONS, "nope", alice, okHandlers, testNow);
    test:assertEquals(result.code, "not_found");
}

@test:Config
function testNotificationWithoutActionsIsNotFound() returns error? {
    PerformResult result = check performAction(new MemoryStore(), 1, (), "acknowledge", alice, okHandlers, testNow);
    test:assertEquals(result.code, "not_found");
}

@test:Config
function testRouteActionIsBadRequest() returns error? {
    PerformResult result = check performAction(new MemoryStore(), 1, ACTIONS, "open", alice, okHandlers, testNow);
    test:assertEquals(result.code, "bad_request");
}

@test:Config
function testUnknownTypeIsBadRequest() returns error? {
    MemoryStore store = new;
    PerformResult result = check performAction(store, 1, ACTIONS, "mystery", alice, okHandlers, testNow);
    test:assertEquals(result.code, "bad_request");
    test:assertEquals(check store.getState(1, "mystery"), (), "a refused action must not write a state");
}

@test:Config
function testFirstTapRunsHandlerWithPayload() returns error? {
    int before = calls();
    PerformResult result = check performAction(new MemoryStore(), 1, ACTIONS, "acknowledge", alice, okHandlers,
            testNow);
    test:assertEquals(result.code, "ok");
    test:assertEquals(result.state, {actionId: "acknowledge", status: "done", actedBy: alice.userId,
        actedAt: "2026-12-03T10:00:00Z", result: {acknowledgedBy: "alice@example.com", incidentId: "INC-0001"}});
    test:assertEquals(calls() - before, 1);
}

@test:Config
function testDuplicateTapReturnsFirstOutcome() returns error? {
    MemoryStore store = new;
    PerformResult first = check performAction(store, 1, ACTIONS, "acknowledge", alice, okHandlers, testNow);
    int before = calls();
    PerformResult second = check performAction(store, 1, ACTIONS, "acknowledge", bob, okHandlers, testNow);
    test:assertEquals(second.code, "ok");
    test:assertEquals(second.state, first.state, "the second recipient sees the first outcome");
    test:assertEquals(calls() - before, 0, "the handler must not run again");
}

@test:Config
function testPendingIsConflict() returns error? {
    MemoryStore store = new;
    ActionState pending = {actionId: "acknowledge", status: "pending", actedBy: bob.userId,
        actedAt: "2026-12-03T09:59:59Z", result: ()};
    store.seed(1, pending);
    int before = calls();
    PerformResult result = check performAction(store, 1, ACTIONS, "acknowledge", alice, okHandlers, testNow);
    test:assertEquals(result.code, "conflict");
    test:assertEquals(result.state, pending);
    test:assertEquals(calls() - before, 0);
}

@test:Config
function testLostInsertRaceIsConflict() returns error? {
    int before = calls();
    PerformResult result = check performAction(new MemoryStore(loseNextInsert = true), 1, ACTIONS, "acknowledge",
            alice, okHandlers, testNow);
    test:assertEquals(result.code, "conflict");
    test:assertEquals((<ActionState>result.state).actedBy, bob.userId);
    test:assertEquals(calls() - before, 0, "the loser of the race must not run the handler");
}

@test:Config
function testFailedCanBeRetried() returns error? {
    MemoryStore store = new;
    PerformResult failed = check performAction(store, 1, ACTIONS, "acknowledge", alice, failingHandlers, testNow);
    test:assertEquals(failed.code, "ok", "a handler error is still a 200");
    ActionState failedState = <ActionState>failed.state;
    test:assertEquals(failedState.status, "failed");
    test:assertEquals(failedState.result, {"error": "Incident API unreachable"});

    int before = calls();
    PerformResult retried = check performAction(store, 1, ACTIONS, "acknowledge", bob, okHandlers, testNow);
    ActionState retriedState = <ActionState>retried.state;
    test:assertEquals(retriedState.status, "done");
    test:assertEquals(retriedState.actedBy, bob.userId, "the retry is recorded as the retrying user's");
    test:assertEquals(retriedState.result, {acknowledgedBy: "bob@example.com", incidentId: "INC-0001"});
    test:assertEquals(calls() - before, 1);
}

@test:Config
function testExpiredActionRecordsExpired() returns error? {
    MemoryStore store = new;
    int before = calls();
    PerformResult result = check performAction(store, 1, ACTIONS, "late", alice, okHandlers, testNow);
    test:assertEquals(result.code, "ok");
    test:assertEquals((<ActionState>result.state).status, "expired");
    test:assertEquals(check store.getState(1, "late"), result.state, "the expiry is recorded");

    PerformResult again = check performAction(store, 1, ACTIONS, "late", bob, okHandlers, testNow);
    test:assertEquals(again.state, result.state);
    test:assertEquals(calls() - before, 0, "an expired action never runs its handler");
}

@test:Config
function testFailedActionPastExpiryBecomesExpired() returns error? {
    MemoryStore store = new;
    store.seed(1, {actionId: "late", status: "failed", actedBy: bob.userId, actedAt: "2025-12-31T00:00:00Z",
        result: {"error": "boom"}});
    PerformResult result = check performAction(store, 1, ACTIONS, "late", alice, okHandlers, testNow);
    test:assertEquals((<ActionState>result.state).status, "expired");
}

@test:Config
function testUnexpiredActionRuns() returns error? {
    string actions = string `[{"id": "soon", "kind": "server", "label": "Soon", "type": "test-ok",
        "expiresAt": "2026-12-03T11:00:00Z"}]`;
    PerformResult result = check performAction(new MemoryStore(), 1, actions, "soon", alice, okHandlers, testNow);
    test:assertEquals((<ActionState>result.state).status, "done");
}

@test:Config
function testUnparseableExpiryFailsClosed() {
    test:assertTrue(isExpired("next tuesday", testNow));
    test:assertFalse(isExpired((), testNow));
}

@test:Config
function testNotificationActionsStripPayloadAndAttachState() {
    ActionState done = {actionId: "acknowledge", status: "done", actedBy: alice.userId,
        actedAt: "2026-12-03T10:00:00Z", result: {acknowledgedBy: "alice@example.com", incidentState: "acknowledged"}};
    NotificationAction[] views = toNotificationActions(ACTIONS, {"acknowledge": done});
    test:assertEquals(views.length(), 4);
    test:assertEquals(views[0], {id: "acknowledge", kind: "server", label: "Acknowledge", 'type: "test-ok",
        target: (), expiresAt: (), state: done});
    test:assertEquals(views[1], {id: "open", kind: "route", label: "Open", 'type: (),
        target: {microAppId: "incident-app", launchData: {incidentId: "INC-0001"}}, expiresAt: (), state: ()});
    test:assertFalse(views.toJsonString().includes("payload"), "payload must never reach the app");
}

@test:Config
function testNotificationActionsWithoutActions() {
    test:assertEquals(toNotificationActions((), {}), []);
    test:assertEquals(toNotificationActions("null", {}), []);
    test:assertEquals(toNotificationActions("not json", {}), []);
}

@test:Config
function testMalformedActionEntryIsDropped() {
    NotificationAction[] views = toNotificationActions(
        string `[{"kind": "server"}, {"id": "ok", "kind": "server", "label": "OK", "type": "test-ok"}]`, {});
    test:assertEquals(views.length(), 1);
    test:assertEquals(views[0].id, "ok");
}

final readonly & ActionState stalePending = {actionId: "acknowledge", status: "pending", actedBy: bob.userId,
    actedAt: "2026-12-03T09:50:00Z", result: ()};

@test:Config
function testStalePendingIsReclaimed() returns error? {
    MemoryStore store = new;
    store.seed(1, stalePending, stale = true);
    int before = calls();
    PerformResult result = check performAction(store, 1, ACTIONS, "acknowledge", alice, okHandlers, testNow);
    test:assertEquals(result.code, "ok");
    ActionState state = <ActionState>result.state;
    test:assertEquals(state.status, "done");
    test:assertEquals(state.actedBy, alice.userId, "the reclaimer is recorded as the actor");
    test:assertEquals(calls() - before, 1, "the handler runs again for a stale pending");
}

@test:Config
function testConcurrentStaleReclaimersOneWins() returns error? {
    MemoryStore store = new;
    store.seed(1, stalePending, stale = true);
    int before = calls();
    future<PerformResult|error> first = start performAction(store, 1, ACTIONS, "acknowledge", alice, okHandlers,
            testNow);
    future<PerformResult|error> second = start performAction(store, 1, ACTIONS, "acknowledge", bob, okHandlers,
            testNow);
    PerformResult a = check wait first;
    PerformResult b = check wait second;
    test:assertEquals(calls() - before, 1, "only one reclaimer runs the handler");
    ActionState settled = <ActionState>(check store.getState(1, "acknowledge"));
    test:assertEquals(settled.status, "done");
    foreach PerformResult r in [a, b] {
        // The loser either saw the winner's claim in flight (409) or its finished outcome (200).
        test:assertTrue(r.code == "conflict" || (r.code == "ok" && r.state == settled));
    }
}

@test:Config
function testLateCompletionAfterTakeoverIsDropped() returns error? {
    final MemoryStore store = new;
    final time:Utc later = time:utcAddSeconds(testNow, 300);
    // Alice's run outlives the stale window: bob takes the action over and finishes first, then
    // alice's handler returns.
    ActionHandler slowHandler = isolated function(ActionContext context) returns HandlerOutcome|error {
        store.markStale(context.notificationId, context.actionId);
        PerformResult takeover = check performAction(store, context.notificationId, ACTIONS, context.actionId, bob,
                okHandlers, later);
        test:assertEquals((<ActionState>takeover.state).status, "done");
        return {status: "failed", result: {"error": "late"}};
    };

    PerformResult result = check performAction(store, 1, ACTIONS, "acknowledge", alice, {"test-ok": slowHandler},
            testNow);
    ActionState bobsOutcome = {actionId: "acknowledge", status: "done", actedBy: bob.userId,
        actedAt: "2026-12-03T10:05:00Z", result: {acknowledgedBy: "bob@example.com", incidentId: "INC-0001"}};
    test:assertEquals(result.code, "ok", "the superseded run is not an error");
    test:assertEquals(result.state, bobsOutcome, "the superseded run returns the stored outcome");
    test:assertEquals(check store.getState(1, "acknowledge"), bobsOutcome, "the reclaimer's outcome stands");
}

@test:Config
function testCompletionNeedsTheCurrentClaim() returns error? {
    MemoryStore store = new;
    Claim claim = {actedBy: alice.userId, actedAt: testNow[0]};
    test:assertTrue(check store.insertState(1, "acknowledge", "pending", claim));
    test:assertFalse(check store.completeState(1, "acknowledge", {actedBy: bob.userId, actedAt: testNow[0]},
            "done", ()), "another user's claim");
    test:assertFalse(check store.completeState(1, "acknowledge", {actedBy: alice.userId, actedAt: testNow[0] - 1},
            "done", ()), "an earlier claim by the same user");
    test:assertTrue(check store.completeState(1, "acknowledge", claim, "done", ()));
    test:assertFalse(check store.completeState(1, "acknowledge", claim, "failed", ()), "no longer pending");
}

const string STYLED_ACTIONS = string `[
    {"id": "acknowledge", "kind": "server", "label": "Acknowledge", "type": "test-ok", "style": "primary",
        "confirm": "tap", "payload": {"incidentId": "INC-0001"}},
    {"id": "silence", "kind": "server", "label": "Silence", "type": "test-ok", "style": "sparkly",
        "confirm": "retina-scan"},
    {"id": "open", "kind": "route", "label": "Open", "target": {"microAppId": "incident-app"}, "confirm": "auth"},
    {"id": "plain", "kind": "route", "label": "Plain", "target": {"microAppId": "incident-app"}},
    {"id": "bad", "kind": "server", "label": "Bad", "type": "test-ok", "confirm": true},
    {"id": "odd", "kind": "server", "label": "Odd", "type": "test-ok", "style": 5, "confirm": "tap"},
    {"id": "nil", "kind": "server", "label": "Nil", "type": "test-ok", "style": null}
]`;

@test:Config
function testNotificationActionsPassStyleAndConfirmThrough() {
    NotificationAction[] views = toNotificationActions(STYLED_ACTIONS, {});
    test:assertEquals(views.length(), 6, "only the action whose confirm is not a string is dropped");
    test:assertFalse(views.some(v => v.id == "bad"), "a non-string confirm drops the action, never unconfirmed");
    test:assertEquals(views[0], {id: "acknowledge", kind: "server", label: "Acknowledge", 'type: "test-ok",
        target: (), expiresAt: (), style: "primary", confirm: "tap", state: ()});
    test:assertEquals(views[1].style, "sparkly", "unknown styles pass through");
    test:assertEquals(views[1].confirm, "retina-scan", "unknown confirmations pass through");
    test:assertEquals(views[2].confirm, "auth");
    test:assertFalse(views[2].hasKey("style"));

    map<json> plain = <map<json>>views[3].toJson();
    test:assertFalse(plain.hasKey("style"), "an absent style stays absent");
    test:assertFalse(plain.hasKey("confirm"), "an absent confirm stays absent");

    test:assertEquals(views[4], {id: "odd", kind: "server", label: "Odd", 'type: "test-ok", target: (),
        expiresAt: (), confirm: "tap", state: ()}, "a non-string style is ignored and the action kept");
    test:assertFalse((<map<json>>views[5].toJson()).hasKey("style"), "a null style is omitted");
    test:assertFalse(views.toJsonString().includes("payload"), "payload must never reach the app");
}

@test:Config
function testStalePendingIsShownAsRetryable() returns error? {
    time:Utc now = check time:utcFromString("2026-12-03T10:10:00Z");
    ActionState fresh = {actionId: "acknowledge", status: "pending", actedBy: alice.userId,
        actedAt: "2026-12-03T10:09:00Z", result: ()};
    NotificationAction[] views = toNotificationActions(ACTIONS, {"acknowledge": fresh}, now, 120);
    test:assertEquals(views[0].state, fresh, "a pending state inside the window stays pending");

    ActionState stale = {actionId: "acknowledge", status: "pending", actedBy: alice.userId,
        actedAt: "2026-12-03T10:00:00Z", result: ()};
    views = toNotificationActions(ACTIONS, {"acknowledge": stale}, now, 120);
    ActionState? shown = views[0].state;
    if shown is () {
        test:assertFail("a stale pending state must still be returned");
    }
    test:assertEquals(shown.status, "failed");
    test:assertEquals(shown.actedBy, alice.userId);
    test:assertEquals(shown.result, {"error": "The last attempt didn't finish. Try again."});

    ActionState done = {actionId: "acknowledge", status: "done", actedBy: alice.userId,
        actedAt: "2026-12-03T10:00:00Z", result: {acknowledgedBy: "alice@example.com"}};
    views = toNotificationActions(ACTIONS, {"acknowledge": done}, now, 120);
    test:assertEquals(views[0].state, done, "only pending states are re-presented");
}
