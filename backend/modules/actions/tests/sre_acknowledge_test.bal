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
import ballerina/http;
import ballerina/test;

const int FAKE_INCIDENT_PORT = 9198;
const string FAKE_TOKEN = "fake-access-token";

isolated string[] acknowledgements = [];
isolated boolean sawClientCredentials = false;

# Stand-in for the incident API and its token endpoint, on the loopback interface.
service / on new http:Listener(FAKE_INCIDENT_PORT, host = "127.0.0.1") {

    isolated resource function post token(http:Request req) returns json|error {
        map<string> form = check req.getFormParams();
        if form["grant_type"] == "client_credentials" {
            lock {
                sawClientCredentials = true;
            }
        }
        return {access_token: FAKE_TOKEN, token_type: "Bearer", expires_in: 3600};
    }

    isolated resource function get incidents/[string id](http:Request req)
            returns json|http:Unauthorized|http:InternalServerError {
        if !authorized(req) {
            return http:UNAUTHORIZED;
        }
        match id {
            "INC-OPEN" => {
                return {id, state: "open", acknowledgedBy: ()};
            }
            "INC-ACKED" => {
                return {id, state: "acknowledged", acknowledgedBy: "carol@example.com"};
            }
            "INC-RESOLVED" => {
                return {id, state: "resolved", acknowledgedBy: ()};
            }
        }
        return http:INTERNAL_SERVER_ERROR;
    }

    isolated resource function post incidents/[string id]/acknowledge(http:Request req)
            returns json|http:Unauthorized|error {
        if !authorized(req) {
            return http:UNAUTHORIZED;
        }
        json body = check req.getJsonPayload();
        string acknowledgedBy = check body.acknowledgedBy;
        lock {
            acknowledgements.push(string `${id}:${acknowledgedBy}`);
        }
        return {id, state: "acknowledged", acknowledgedBy};
    }
}

isolated function authorized(http:Request req) returns boolean {
    string|error header = req.getHeader("Authorization");
    return header is string && header == "Bearer " + FAKE_TOKEN;
}

function fakeIncidentClient() returns http:Client|error => new (string `http://127.0.0.1:${FAKE_INCIDENT_PORT}`, {
    auth: {
        tokenUrl: string `http://127.0.0.1:${FAKE_INCIDENT_PORT}/token`,
        clientId: "test-client",
        clientSecret: "test-secret"
    }
});

function sreContext(json incidentId) returns ActionContext => {
    notificationId: 1,
    actionId: "acknowledge",
    payload: {incidentId},
    caller: {userId: alice.userId, email: alice.email}
};

function acknowledgementsSoFar() returns string[] {
    lock {
        return acknowledgements.clone();
    }
}

@test:Config
function testAcknowledgesOpenIncident() returns error? {
    HandlerOutcome outcome = check acknowledgeIncident(check fakeIncidentClient(), sreContext("INC-OPEN"));
    test:assertEquals(outcome, {status: "done", result: {acknowledgedBy: "alice@example.com",
        incidentState: "acknowledged", message: "Acknowledged by alice@example.com"}});
    test:assertTrue(acknowledgementsSoFar().indexOf("INC-OPEN:alice@example.com") !is (),
            "the incident is acknowledged as the caller");
    lock {
        test:assertTrue(sawClientCredentials, "the token comes from a client credentials grant");
    }
}

@test:Config
function testAlreadyAcknowledgedIncidentIsDone() returns error? {
    HandlerOutcome outcome = check acknowledgeIncident(check fakeIncidentClient(), sreContext("INC-ACKED"));
    test:assertEquals(outcome, {status: "done", result: {acknowledgedBy: "carol@example.com",
        incidentState: "acknowledged", message: "Acknowledged by carol@example.com"}});
    test:assertTrue(acknowledgementsSoFar().filter(a => a.startsWith("INC-ACKED:")).length() == 0,
            "an acknowledged incident is not acknowledged again");
}

@test:Config
function testResolvedIncidentIsDone() returns error? {
    HandlerOutcome outcome = check acknowledgeIncident(check fakeIncidentClient(), sreContext("INC-RESOLVED"));
    test:assertEquals(outcome, {status: "done", result: {acknowledgedBy: (), incidentState: "resolved",
        message: "Resolved"}});
}

@test:Config
function testDoneMessageFallsBackWithoutAcknowledger() {
    test:assertEquals(acknowledgedOutcome((), "acknowledged").result,
            {acknowledgedBy: (), incidentState: "acknowledged", message: "Acknowledged"});
    test:assertEquals(acknowledgedOutcome(" ", "acknowledged").result,
            {acknowledgedBy: " ", incidentState: "acknowledged", message: "Acknowledged"});
}

@test:Config
function testIncidentApiErrorFails() returns error? {
    HandlerOutcome|error outcome = acknowledgeIncident(check fakeIncidentClient(), sreContext("INC-BROKEN"));
    test:assertTrue(outcome is error);
}

@test:Config
function testUnconfiguredIncidentApiFails() {
    HandlerOutcome|error outcome = acknowledgeIncident((), sreContext("INC-OPEN"));
    test:assertTrue(outcome is error && outcome.message() == "Incident API is not configured");
}

@test:Config
function testInvalidIncidentIdFails() returns error? {
    http:Client incidentApi = check fakeIncidentClient();
    test:assertTrue(acknowledgeIncident(incidentApi, sreContext(())) is error);
    test:assertTrue(acknowledgeIncident(incidentApi, sreContext("../admin")) is error);
}

@test:Config
function testRegistryKnowsSreAcknowledge() {
    test:assertTrue(handlers.hasKey("sre-acknowledge"));
}
