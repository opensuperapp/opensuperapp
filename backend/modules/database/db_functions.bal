// Copyright (c) 2025 WSO2 LLC. (https://www.wso2.com).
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
import superapp_mobile_service.actions;

import ballerina/log;
import ballerina/sql;
import ballerina/time;

public configurable string defaultMicroAppsGroup = ?; // Default micro apps group name

const DEFAULT_CONFIG_KEY = "superapp.apps.list"; // Default config key for user app list

# Get list of all MicroApp IDs for given groups.
#
# + groups - User's groups
# + return - Array of MicroApp IDs or an error
public isolated function getMicroAppIdsByGroups(string[] groups) returns string[]|error {
    string[] effectiveGroups = groups;
    effectiveGroups.push(defaultMicroAppsGroup);
    stream<MicroAppId, sql:Error?> appIdStream = databaseClient->query(getMicroAppIdsByGroupsQuery(effectiveGroups));

    string[] appIds = check from MicroAppId microAppId in appIdStream
        select microAppId.appId;

    if appIds.length() == 0 {
        log:printWarn(string `No Micro Apps found for the given groups : ${groups.toString()}`);
        return [];
    }
    return appIds;
}

# Get list of all MicroApps with latest versions for given groups.
#
# + groups - User's groups
# + return - Array of MicroApps or an error
public isolated function getMicroApps(string[] groups) returns MicroApp[]|error {
    string[] appIds = check getMicroAppIdsByGroups(groups);
    if appIds.length() == 0 {
        return [];
    }

    stream<MicroApp, sql:Error?> appStream = databaseClient->query(getMicroAppsByAppIdsQuery(appIds));
    MicroApp[] microApps = check from MicroApp microApp in appStream
        order by microApp.name ascending
        select microApp;
    if microApps.length() == 0 {
        return [];
    }

    foreach MicroApp microApp in microApps {
        stream<MicroAppVersion, sql:Error?> versionStream =
            databaseClient->query(getAllMicroAppVersionsQuery(microApp.appId));
        MicroAppVersion[] versions = check from MicroAppVersion version in versionStream
            select version;
        microApp.versions = versions;
    }
    return microApps;
}

# Get MicroApp by ID.
#
# + groups - User groups
# + appId - ID of the MicroApp
# + return - MicroApp, nil or an error
public isolated function getMicroAppById(string appId, string[] groups) returns MicroApp?|error {
    string[] appIds = check getMicroAppIdsByGroups(groups);
    if appIds.indexOf(appId) == () {
        return;
    }

    MicroApp|error microApp = databaseClient->queryRow(getMicroAppByAppIdQuery(appId));
    if microApp is sql:NoRowsError {
        return;
    }
    if microApp is error {
        return microApp;
    }

    stream<MicroAppVersion, sql:Error?> versionStream =
        databaseClient->query(getAllMicroAppVersionsQuery(microApp.appId));
    MicroAppVersion[] versions = check from MicroAppVersion microAppVersion in versionStream
        select microAppVersion;

    microApp.versions = versions;
    return microApp;
}

# Get all the versions of the SuperApp for a given platform.
#
# + platform - Platform ios|android
# + return - Array of Super App versions or an error
public isolated function getVersionsByPlatform(string platform) returns Version[]|error {
    stream<Version, sql:Error?> versionStream =
        databaseClient->query(getVersionsByPlatformQuery(platform));
    return from Version version in versionStream
        select version;
}

# Get all the user configurations for a given user UUID.
#
# + uuid - UUID of the user
# + return - Array of app configurations or else an error
public isolated function getUserConfigs(string uuid) returns UserConfig[]|error {
    stream<UserConfig, sql:Error?> configStream =
        databaseClient->query(getUserConfigsQuery(uuid));
    UserConfig[] userConfigs = check from UserConfig userConfig in configStream
        select userConfig;

    if userConfigs.length() == 0 {
        UserConfig userConfig = check addDefaultUserConfig(uuid, []);
        userConfigs.push(userConfig);
        return userConfigs;
    }
    foreach UserConfig config in userConfigs {
        string[] configValues = check config.configValue.fromJsonWithType();
        UserConfig userConfig = check addDefaultUserConfig(uuid, configValues);
        config.configValue = userConfig.configValue;
    }
    return userConfigs;
}

# Insert or update user configurations using UUID.
#
# + uuid - UUID of the user
# + userConfig - User configurations to be inserted or updated
# + return - Insert or update result, or an error
public isolated function updateUserConfigs(string uuid, UserConfig userConfig)
    returns ExecutionSuccessResult|error {

    sql:ParameterizedQuery query = updateUserConfigsQuery(
            uuid,
            userConfig.configKey,
            userConfig.configValue.toJsonString(),
            userConfig.isActive);
    sql:ExecutionResult result = check databaseClient->execute(query);
    return result.cloneWithType(ExecutionSuccessResult);
}

# Get device tokens for a list of UUIDs with pagination.
#
# Pagination and `totalResults` cover every token row, FCM and APNs alike, so `pushTokens` can be
# paged through on its own. `fcmTokens` is the FCM subset of the same page and may hold fewer
# entries than `itemsPerPage`.
#
# + uuids - Array of user UUIDs to retrieve tokens for
# + startIndex - Start index for pagination
# + itemsPerPage - Items per page
# + return - FCMTokenResponse with tokens and pagination info, or an error.
public isolated function getFcmTokens(string[] uuids, int startIndex, int itemsPerPage = 'limit) 
    returns FcmTokenResponse|error {
    FcmTokenCount countRecord = check databaseClient->queryRow(countFcmTokensQuery(uuids));
    if countRecord.count == 0 {
        return {
            fcmTokens: [],
            pushTokens: [],
            totalResults: 0,
            startIndex,
            itemsPerPage: 0
        };
    }

    if startIndex < 0 || startIndex >= countRecord.count {
        return error(string `Invalid start index: ${startIndex}. Total results: ${countRecord.count}`);
    }

    stream<FcmToken, sql:Error?> tokenStream = databaseClient->query(getFcmTokensQuery(uuids, startIndex, itemsPerPage));
    FcmToken[] rows = check from FcmToken tokenRecord in tokenStream
        where tokenRecord.fcmToken != ""
        select tokenRecord;

    string[] fcmTokens = from FcmToken row in rows
        where row.tokenType != "apns"
        select row.fcmToken;
    PushToken[] pushTokens = from FcmToken row in rows
        select toPushToken(row);

    return {
        fcmTokens,
        pushTokens,
        totalResults: countRecord.count,
        startIndex,
        itemsPerPage: countRecord.count > itemsPerPage ? itemsPerPage : countRecord.count
    };
}

# Inserts or updates a device token in the `device_token` table for the given UUID.
#
# Registering an APNs token also deletes the user's untyped tokens, in the same transaction. An
# untyped token was registered by an app build older than token types, and on iOS it is an FCM
# token: left in place, the device would get every push twice, once through FCM and once through
# APNs. The user's other devices still on such a build lose their token too, until their app is
# updated and registers again.
#
# + uuid - The user UUID
# + fcmToken - The device token to be stored
# + tokenType - Push provider the token belongs to, or `()` for an app build that does not send one
# + return - `ExecutionSuccessResult` if the insertion succeeds, or `error` if it fails
public isolated function addFcmToken(string uuid, string fcmToken, PushTokenType? tokenType)
        returns ExecutionSuccessResult|error {
    sql:ExecutionResult result;
    transaction {
        result = check databaseClient->execute(addFcmTokenQuery(uuid, fcmToken, tokenType));
        // Checked before the commit, so a failed APNs registration keeps the untyped tokens.
        if result.affectedRowCount == 0 {
            fail error("Failed to add FCM token.");
        }
        if tokenType == "apns" {
            sql:ExecutionResult deleted = check databaseClient->execute(deleteUntypedTokensQuery(uuid));
            if deleted.affectedRowCount > 0 {
                log:printInfo("Deleted untyped device tokens on APNs registration", userId = uuid,
                        deleted = deleted.affectedRowCount);
            }
        }
        check commit;
    }
    return result.cloneWithType(ExecutionSuccessResult);
}

# Delete an FCM token owned by the given user from the database.
#
# + uuid - The UUID of the user the token belongs to
# + fcmToken - The FCM token to be deleted
# + return - `ExecutionSuccessResult` if the deletion is successful, or `error` if the operation fails
public isolated function deleteFcmToken(string uuid, string fcmToken) returns ExecutionSuccessResult|error {
    sql:ExecutionResult result = check databaseClient->execute(deleteFcmTokenQuery(uuid, fcmToken));
    if result.affectedRowCount == 0 {
        return error("No matching FCM token found to delete.");
    }

    return result.cloneWithType(ExecutionSuccessResult);
}

# Retrieve all application configurations from the database.
#
# + return - An array of `AppConfig`,or `error` if the configs cannot be retrieved
public isolated function getAppConfigs() returns AppConfig[]|error {
    stream<AppConfig, sql:Error?> resultStream = databaseClient->query(getAppConfigsQuery());
    AppConfig[] rows = check from var row in resultStream
        select row;
    AppConfig[] results = [];

    foreach var row in rows {
        var value = check parseConfigValue(row);
        results.push({configKey: row.configKey, value});
    }
    return results;
}

# Add default user configuration for a new user using UUID.
#
# + uuid - UUID of the user
# + configValues - Initial configuration values
# + return - UserConfig with default settings, or an error if the operation fails
public isolated function addDefaultUserConfig(string uuid, string[] configValues) returns UserConfig|error {
    string[] defaultMicroAppIds = check getMicroAppIdsByGroups([]);
    configValues.push(...defaultMicroAppIds);
    return {
        uuid,
        configKey: DEFAULT_CONFIG_KEY,
        configValue: configValues.toJson(),
        isActive: 1
    };
}

# Get notifications filtered by user groups and user ID.
#
# + groups - Array of user groups
# + userId - User UUID to match against target_users
# + startIndex - Start index for pagination
# + itemsPerPage - Items per page
# + return - Array of Notification or error
public isolated function getNotifications(string[] groups, string userId, int startIndex, int itemsPerPage)
    returns NotificationResponse|error? {

    NotificationsCount countRecord = check databaseClient->queryRow(getNotificationsCountQuery(groups, userId));

    if startIndex < 0 || startIndex >= countRecord.count {
        log:printDebug("Invalid start index", startIndex = startIndex, totalResults = countRecord.count);
        return;
    }

    stream<DbNotification, sql:Error?> result =
        databaseClient->query(getNotificationsQuery(groups, userId, startIndex, itemsPerPage));

    DbNotification[] rows = check from DbNotification notification in result
        select notification;
    map<map<ActionState>> states = check getActionStates(rows);

    Notification[] notifications = from DbNotification notification in rows
        select {
            id: notification.id,
            title: notification.title,
            message: notification.message,
            createdAt: notification.createdAt,
            actions: actions:toNotificationActions(notification.actions,
                    states[notification.id.toString()] ?: {})
        };

    return {
        notifications,
        totalResults: countRecord.count,
        startIndex,
        itemsPerPage: startIndex == 1
            ? (countRecord.count < itemsPerPage ? countRecord.count : itemsPerPage)
            : notifications.length()
    };
}

# Appends an entry to the `audit_log` table.
#
# + entry - Audit log entry to be recorded
# + return - `ExecutionSuccessResult` if the insertion succeeds, or `error` if it fails
public isolated function addAuditLog(AuditLogEntry entry) returns ExecutionSuccessResult|error {
    sql:ExecutionResult result = check databaseClient->execute(addAuditLogQuery(entry));
    return result.cloneWithType(ExecutionSuccessResult);
}

# Loads the action states of a page of notifications with one query.
#
# + rows - Notifications of the page
# + return - States keyed by notification ID, then by action ID
isolated function getActionStates(DbNotification[] rows) returns map<map<ActionState>>|error {
    int[] notificationIds = from DbNotification row in rows
        where row.actions is string
        select row.id;
    map<map<ActionState>> states = {};
    if notificationIds.length() == 0 {
        return states;
    }
    stream<DbActionState, sql:Error?> result = databaseClient->query(getActionStatesQuery(notificationIds));
    check from DbActionState row in result
        do {
            string key = row.notificationId.toString();
            map<ActionState> notificationStates = states[key] ?: {};
            notificationStates[row.actionId] = check toActionState(row);
            states[key] = notificationStates;
        };
    return states;
}

# Get a notification by ID, only if the user is one of its recipients.
#
# + notificationId - ID of the notification
# + groups - Array of user groups
# + userId - User UUID to match against target_users
# + return - The notification, nil when it does not exist or the user is not a recipient, or an error
public isolated function getRecipientNotification(int notificationId, string[] groups, string userId)
    returns DbNotification|error? {

    DbNotification|sql:Error row =
        databaseClient->queryRow(getRecipientNotificationQuery(notificationId, groups, userId));
    if row is sql:NoRowsError {
        return;
    }
    return row;
}

# Maps a `push_notification_action_state` row to the state returned to the app.
#
# + row - State row read from the database
# + return - The state, or an error if the stored status is unknown
isolated function toActionState(DbActionState row) returns ActionState|error {
    actions:ActionStatus status = check row.status.ensureType();
    string? storedResult = row.result;
    json result = ();
    if storedResult is string {
        json|error parsed = storedResult.fromJsonString();
        if parsed is error {
            log:printWarn("Ignoring an unreadable action result", parsed, notificationId = row.notificationId,
                    actionId = row.actionId);
        } else {
            result = parsed;
        }
    }
    return {
        actionId: row.actionId,
        status,
        actedBy: row.actedBy,
        actedAt: time:utcToString([row.actedAtEpoch, 0]),
        result
    };
}

# MySQL error code of a duplicate key violation.
const int MYSQL_DUPLICATE_KEY = 1062;

# Stores action states in `push_notification_action_state`.
public isolated class ActionStateDbStore {
    *actions:ActionStateStore;

    public isolated function getState(int notificationId, string actionId) returns ActionState|error? {
        DbActionState|sql:Error row = databaseClient->queryRow(getActionStateQuery(notificationId, actionId));
        if row is sql:NoRowsError {
            return;
        }
        if row is sql:Error {
            return row;
        }
        return toActionState(row);
    }

    public isolated function insertState(int notificationId, string actionId, actions:ActionStatus status,
            actions:Claim claim) returns boolean|error {
        sql:ExecutionResult|sql:Error result = databaseClient->execute(
                insertActionStateQuery(notificationId, actionId, status, claim.actedBy, toTimestamp(claim)));
        if result is sql:DatabaseError && result.detail().errorCode == MYSQL_DUPLICATE_KEY {
            return false;
        }
        if result is sql:Error {
            return result;
        }
        return true;
    }

    public isolated function reclaimFailed(int notificationId, string actionId, actions:ActionStatus status,
            actions:Claim claim) returns boolean|error {
        sql:ExecutionResult result = check databaseClient->execute(
                reclaimFailedActionStateQuery(notificationId, actionId, status, claim.actedBy, toTimestamp(claim)));
        return result.affectedRowCount == 1;
    }

    public isolated function reclaimStalePending(int notificationId, string actionId,
            actions:ActionStatus status, actions:Claim claim, int staleSeconds) returns boolean|error {
        sql:ExecutionResult result = check databaseClient->execute(reclaimStalePendingActionStateQuery(
                notificationId, actionId, status, claim.actedBy, toTimestamp(claim), staleSeconds));
        return result.affectedRowCount == 1;
    }

    public isolated function completeState(int notificationId, string actionId, actions:Claim claim,
            actions:HandlerStatus status, json result) returns boolean|error {
        sql:ExecutionResult updated = check databaseClient->execute(completeActionStateQuery(notificationId,
                actionId, claim.actedBy, claim.actedAt, status, result.toJsonString()));
        return updated.affectedRowCount == 1;
    }
}

# Formats a claim's time as a MySQL `TIMESTAMP` literal with an explicit UTC offset, so the stored
# instant is exact whatever the session time zone (no DST ambiguity in the conversion).
#
# + claim - The claim
# + return - The literal, e.g. `2026-12-07T10:00:00+00:00`
isolated function toTimestamp(actions:Claim claim) returns string =>
    // `utcToString` of a whole second is `YYYY-MM-DDTHH:MM:SSZ`; MySQL wants the offset as `+00:00`.
    time:utcToString([claim.actedAt, 0]).substring(0, 19) + "+00:00";
