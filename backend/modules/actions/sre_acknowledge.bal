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

# SRE incident API. All fields default to empty, which leaves the `sre-acknowledge` action
# unconfigured: taps on it then record `failed` instead of reaching any host.
configurable SreIncidentConfig sreIncident = {};

# Incident states that mean somebody already handled the incident.
final readonly & string[] HANDLED_INCIDENT_STATES = ["acknowledged", "resolved"];

# Client of the incident API, created on first use. It caches its client-credentials token, and
# because building it fetches a token, it is not built at startup: an unreachable token endpoint
# then fails individual taps (recorded as `failed`, retryable) instead of disabling the action.
isolated http:Client? cachedIncidentClient = ();

# Returns the incident API client, creating it on first use.
#
# + return - The client, nil when `[sreIncident]` is not configured, or an error if it cannot be built
isolated function getIncidentClient() returns http:Client|error? {
    if sreIncident.url == "" {
        return ();
    }
    lock {
        http:Client? existing = cachedIncidentClient;
        if existing is http:Client {
            return existing;
        }
    }
    http:Client incidentApi = check new (sreIncident.url, {
        timeout: sreIncident.timeout,
        auth: {
            tokenUrl: sreIncident.tokenUrl,
            clientId: sreIncident.clientId,
            clientSecret: sreIncident.clientSecret
        }
    });
    lock {
        cachedIncidentClient = incidentApi;
    }
    return incidentApi;
}

# `sre-acknowledge` handler: acknowledges the incident in `payload.incidentId` as the caller.
#
# Reads the live incident first, so an incident someone already acknowledged or resolved, in the
# app or elsewhere, is reported as done with their name instead of being acknowledged twice.
#
# + context - Handler input
# + return - `done` with the acknowledger, incident state and button text, or an error (recorded as `failed`)
isolated function sreAcknowledge(ActionContext context) returns HandlerOutcome|error {
    http:Client|error? incidentApi = getIncidentClient();
    if incidentApi is error {
        return error(string `Could not reach the incident API: ${incidentApi.message()}`);
    }
    return acknowledgeIncident(incidentApi, context);
}

# Acknowledges an incident through the given incident API client.
#
# + incidentApi - Incident API client, nil when the API is not configured
# + context - Handler input
# + return - `done` with the acknowledger, incident state and button text, or an error (recorded as `failed`)
isolated function acknowledgeIncident(http:Client? incidentApi, ActionContext context) returns HandlerOutcome|error {
    if incidentApi is () {
        return error("Incident API is not configured");
    }
    json incidentId = context.payload["incidentId"];
    if incidentId !is string || !re `[A-Za-z0-9._:-]{1,128}`.isFullMatch(incidentId) {
        return error("Action payload has no valid incidentId");
    }
    string path = string `/incidents/${incidentId}`;

    Incident|error incident = incidentApi->get(path);
    if incident is error {
        return error(string `Could not read incident ${incidentId}: ${incident.message()}`);
    }
    if HANDLED_INCIDENT_STATES.indexOf(incident.state) !is () {
        return acknowledgedOutcome(incident.acknowledgedBy, incident.state);
    }

    Incident|error acknowledged = incidentApi->post(string `${path}/acknowledge`,
            {acknowledgedBy: context.caller.email});
    if acknowledged is error {
        return error(string `Could not acknowledge incident ${incidentId}: ${acknowledged.message()}`);
    }
    return acknowledgedOutcome(context.caller.email, "acknowledged");
}

# A `done` outcome. `message` is the done button's text: the app shows it as is, so its wording
# changes here, without an app release.
#
# + acknowledgedBy - Who acknowledged the incident, if the incident API says
# + incidentState - The incident's state
# + return - The outcome
isolated function acknowledgedOutcome(string? acknowledgedBy, string incidentState) returns HandlerOutcome {
    string message = incidentState == "resolved" ? "Resolved"
        : acknowledgedBy is string && acknowledgedBy.trim() != "" ? string `Acknowledged by ${acknowledgedBy}`
        : "Acknowledged";
    return {status: "done", result: {acknowledgedBy, incidentState, message}};
}
