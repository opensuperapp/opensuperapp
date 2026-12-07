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
import ballerina/sql;

configurable int 'limit = 100;

# Query to retrieve distinct micro app IDs allowed for the given user groups.
#
# + groups - An array of user groups used to filter allowed micro apps
# + return - sql:ParameterizedQuery to retrieve the list of allowed micro app IDs
isolated function getMicroAppIdsByGroupsQuery(string[] groups) returns sql:ParameterizedQuery => sql:queryConcat(`
    SELECT DISTINCT
        micro_app_id as appId
    FROM
        micro_app_role
    WHERE
        active = 1
    AND role IN (`, sql:arrayFlattenQuery(groups), `)
`);

# Query to get all MicroApps allowed for given groups.
#
# + appIds - MicroApp Ids
# + return - Generated Query to get all MicroApps
isolated function getMicroAppsByAppIdsQuery(string[] appIds) returns sql:ParameterizedQuery => sql:queryConcat(`
    SELECT
        name,
        description,
        promo_text,
        micro_app_id,
        icon_url,
        banner_image_url,
        mandatory
    FROM
        micro_app 
    WHERE
        active = 1
    AND 
        micro_app_id IN (`, sql:arrayFlattenQuery(appIds), `)
`);

# Query to get MicroApp versions by appId.
#
# + appId - MicroApp Id
# + return - Generated Query to get MicroApp versions
isolated function getAllMicroAppVersionsQuery(string appId) returns sql:ParameterizedQuery => `
    SELECT
        version,
        build,
        release_notes,
        icon_url,
        download_url
    FROM
        micro_app_version
    WHERE
        micro_app_id = ${appId}
    AND
        active = 1
    ORDER BY
        build DESC
`;

# Query to get MicroApp by appId.
#
# + appId - MicroApp Id
# + return - Generated Query to get MicroApp by appId
isolated function getMicroAppByAppIdQuery(string appId) returns sql:ParameterizedQuery => `
    SELECT
        name,
        description,
        promo_text,
        micro_app_id,
        icon_url,
        banner_image_url,
        mandatory
    FROM
        micro_app 
    WHERE
        micro_app_id = ${appId}
    AND
        active = 1
`;

# Query to get Super App versions by platform
#
# + platform - Platform (ios or android)
# + return - Generated Query to get Super App versions
isolated function getVersionsByPlatformQuery(string platform) returns sql:ParameterizedQuery => `
    SELECT
        version,
        build,
        platform,
        release_notes,
        download_url
    FROM
        superapp_version
    WHERE
        platform = ${platform}
    AND
        active = 1
    ORDER BY
        build DESC
`;

# Query to get user configurations by UUID
#
# + uuid - User UUID
# + return - Generated Query to get user configurations by UUID
isolated function getUserConfigsQuery(string uuid) returns sql:ParameterizedQuery => `
    SELECT
        uuid,
        config_key,
        config_value,
        active
    FROM
        user_config
    WHERE
        uuid = ${uuid}
    AND
        active = 1
`;

# Query update configurations by UUID
#
# + uuid - User UUID
# + configKey - Configuration key
# + configValue - Configuration value
# + isActive - status 1 or 0
# + return - Generated Query to insert/update configurations
isolated function updateUserConfigsQuery(string uuid, string configKey, string configValue, int isActive)
    returns sql:ParameterizedQuery => `
        INSERT INTO user_config (
            uuid,
            config_key,
            config_value,
            created_by,
            updated_by,
            active
        )
        VALUES (
            ${uuid},
            ${configKey},
            ${configValue},
            ${uuid},
            ${uuid},
            ${isActive}
        )
        ON DUPLICATE KEY UPDATE
            updated_by = ${uuid},
            config_value = ${configValue},
            active = ${isActive}
`;

# Query to get device tokens for a given list of UUIDs.
#
# Rows are ordered by `token_type` (NULL first, then enum order puts `fcm` before `apns`) and then
# by `id`, so pagination is stable and every page holding FCM tokens comes before the APNs-only
# pages. An untyped token (NULL) is an FCM token from an app build older than token types. A
# consumer that stops at the first page with no FCM tokens therefore never misses one.
#
# + uuids - Array of user UUIDs to retrieve tokens for
# + startIndex - Start index for pagination
# + itemsPerPage - Items per page
# + return - Generated query to get FCM tokens from the `device_token` table
public isolated function getFcmTokensQuery(string[] uuids, int startIndex, int itemsPerPage = 'limit)
    returns sql:ParameterizedQuery =>
    sql:queryConcat(`
        SELECT
            t.fcm_token,
            t.token_type
        FROM
            device_token t
        INNER JOIN
            user_config uc ON t.user_id = uc.id
        WHERE
            uc.uuid IN (`, sql:arrayFlattenQuery(uuids), `)
        ORDER BY
            t.token_type, t.id
        LIMIT ${itemsPerPage} OFFSET ${startIndex}
    `);

# Query to count FCM tokens for a given list of UUIDs.
#
# + uuids - Array of user UUIDs to count tokens for
# + return - Generated query to count FCM tokens from the `device_token` table.
public isolated function countFcmTokensQuery(string[] uuids) returns sql:ParameterizedQuery =>
    sql:queryConcat(`
        SELECT
            COUNT(*) as count
        FROM
            device_token t
        INNER JOIN
            user_config uc ON t.user_id = uc.id
        WHERE
            uc.uuid IN (`, sql:arrayFlattenQuery(uuids), `)
    `);

# Query to insert or update an FCM token using UUID.
#
# + uuid - The user UUID used to fetch the corresponding `user_id` from `user_config`
# + fcmToken - The device token to be inserted or updated
# + tokenType - Push provider the token belongs to, or `()` for an app build that does not send one.
# An untyped registration never clears a type the token already has
# + return - Generated query to insert the token into `device_token` table
public isolated function addFcmTokenQuery(string uuid, string fcmToken, PushTokenType? tokenType)
    returns sql:ParameterizedQuery => `
    INSERT INTO device_token (
        user_id,
        fcm_token,
        token_type,
        created_at
    ) VALUES (
        (SELECT id FROM user_config WHERE uuid = ${uuid} AND config_key = ${DEFAULT_CONFIG_KEY}),
        ${fcmToken},
        ${tokenType},
        CURRENT_TIMESTAMP
    )
    ON DUPLICATE KEY UPDATE
        token_type = COALESCE(VALUES(token_type), token_type),
        created_at = CURRENT_TIMESTAMP
`;

# Query to delete every untyped token of a user: the FCM tokens their devices registered from
# app builds older than token types.
#
# + uuid - The user UUID used to fetch the corresponding `user_id` from `user_config`
# + return - Generated query to remove the user's untyped tokens from the `device_token` table
public isolated function deleteUntypedTokensQuery(string uuid) returns sql:ParameterizedQuery => `
    DELETE FROM device_token
    WHERE
        token_type IS NULL
        AND user_id = (SELECT id FROM user_config WHERE uuid = ${uuid} AND config_key = ${DEFAULT_CONFIG_KEY})
`;

# Query to delete an FCM token owned by a specific user.
#
# + uuid - The user UUID used to fetch the corresponding `user_id` from `user_config`
# + fcmToken - The FCM token to be deleted
# + return - Generated query to remove the matching FCM token of the given user from the `device_token` table
public isolated function deleteFcmTokenQuery(string uuid, string fcmToken) returns sql:ParameterizedQuery => `
    DELETE FROM device_token
    WHERE
        fcm_token = ${fcmToken}
        AND user_id = (SELECT id FROM user_config WHERE uuid = ${uuid} AND config_key = ${DEFAULT_CONFIG_KEY})
`;

# Query to retrieve all application configurations.
#
# + return - A query that selects the `ConfigKey`, `Value`, and `Type` fields from the `app_configs` table
public isolated function getAppConfigsQuery() returns sql:ParameterizedQuery => `
    SELECT 
        config_key, 
        value, 
        type
    FROM 
        app_configs
`;

# Query to get the count of notifications filtered by user groups and user ID.
#
# + groups - Array of user groups to match against target_roles
# + userId - User UUID to match against target_users
# + return - Generated query to count filtered notifications
public isolated function getNotificationsCountQuery(string[] groups, string userId) returns sql:ParameterizedQuery {
    sql:ParameterizedQuery usersFilter = generateTargetUsersFilter(userId);
    if groups.length() == 0 {
        return sql:queryConcat(`
            SELECT
                COUNT(*) as count
            FROM
                push_notification
            WHERE
                (`, usersFilter, `)
        `);
    }
    sql:ParameterizedQuery rolesFilter = generateTargetRolesFilters(groups);
    return sql:queryConcat(`
        SELECT
            COUNT(*) as count
        FROM
            push_notification
        WHERE
            (`, rolesFilter, ` OR `, usersFilter, `)
    `);
}

# Query to get notifications filtered by user groups and user ID.
#
# + groups - Array of user groups to match against target_roles
# + userId - User UUID to match against target_users
# + startIndex - Start index for pagination
# + itemsPerPage - Items per page
# + return - Generated query to retrieve filtered notifications
public isolated function getNotificationsQuery(string[] groups, string userId, int startIndex, int itemsPerPage)
    returns sql:ParameterizedQuery {

    sql:ParameterizedQuery usersFilter = generateTargetUsersFilter(userId);
    if groups.length() == 0 {
        return sql:queryConcat(`
            SELECT DISTINCT
                id,
                title,
                message,
                actions,
                created_by,
                created_at
            FROM
                push_notification
            WHERE
                (`, usersFilter, `)
            ORDER BY
                created_at DESC, id DESC
            LIMIT ${itemsPerPage} OFFSET ${startIndex}
        `);
    }
    sql:ParameterizedQuery rolesFilter = generateTargetRolesFilters(groups);
    return sql:queryConcat(`
        SELECT DISTINCT
            id,
            title,
            message,
            actions,
            created_by,
            created_at
        FROM
            push_notification
        WHERE
            (`, rolesFilter, ` OR `, usersFilter, `)
        ORDER BY
            created_at DESC, id DESC
        LIMIT ${itemsPerPage} OFFSET ${startIndex}
    `);
}

# Query to get a notification by ID, only if the user is one of its recipients.
#
# + notificationId - ID of the notification
# + groups - Array of user groups to match against target_roles
# + userId - User UUID to match against target_users
# + return - Generated query to retrieve the notification
public isolated function getRecipientNotificationQuery(int notificationId, string[] groups, string userId)
    returns sql:ParameterizedQuery {

    sql:ParameterizedQuery recipientFilter = generateTargetUsersFilter(userId);
    if groups.length() > 0 {
        recipientFilter = sql:queryConcat(generateTargetRolesFilters(groups), ` OR `, recipientFilter);
    }
    return sql:queryConcat(`
        SELECT
            id,
            title,
            message,
            actions,
            created_by,
            created_at
        FROM
            push_notification
        WHERE
            id = ${notificationId} AND (`, recipientFilter, `)
    `);
}

# Query to get the action states of a set of notifications.
#
# + notificationIds - IDs of the notifications, must not be empty
# + return - Generated query to retrieve the states
isolated function getActionStatesQuery(int[] notificationIds) returns sql:ParameterizedQuery =>
    sql:queryConcat(`
        SELECT
            notification_id,
            action_id,
            status,
            acted_by,
            UNIX_TIMESTAMP(acted_at) AS acted_at_epoch,
            result
        FROM
            push_notification_action_state
        WHERE
            notification_id IN (`, sql:arrayFlattenQuery(notificationIds), `)
    `);

# Query to get the state of one action.
#
# + notificationId - ID of the notification
# + actionId - ID of the action
# + return - Generated query to retrieve the state
isolated function getActionStateQuery(int notificationId, string actionId) returns sql:ParameterizedQuery => `
    SELECT
        notification_id,
        action_id,
        status,
        acted_by,
        UNIX_TIMESTAMP(acted_at) AS acted_at_epoch,
        result
    FROM
        push_notification_action_state
    WHERE
        notification_id = ${notificationId} AND action_id = ${actionId}
`;

# Query to insert the first state of an action. Fails with a duplicate key error if a state exists.
#
# + notificationId - ID of the notification
# + actionId - ID of the action
# + status - Status to record
# + actedBy - UUID of the user acting
# + actedAt - Time of the claim, a `TIMESTAMP` literal with a UTC offset
# + return - Generated query to insert the state
isolated function insertActionStateQuery(int notificationId, string actionId, string status, string actedBy,
        string actedAt) returns sql:ParameterizedQuery => `
    INSERT INTO push_notification_action_state (
        notification_id,
        action_id,
        status,
        acted_by,
        acted_at
    )
    VALUES (
        ${notificationId},
        ${actionId},
        ${status},
        ${actedBy},
        ${actedAt}
    )
`;

# Query to take over a failed action state for a retry. Matches no row unless it is still failed,
# so of two concurrent retries only one updates it.
#
# + notificationId - ID of the notification
# + actionId - ID of the action
# + status - Status to move to
# + actedBy - UUID of the user acting
# + actedAt - Time of the claim, a `TIMESTAMP` literal with a UTC offset
# + return - Generated query to update the state
isolated function reclaimFailedActionStateQuery(int notificationId, string actionId, string status,
        string actedBy, string actedAt) returns sql:ParameterizedQuery => `
    UPDATE push_notification_action_state
    SET
        status = ${status},
        acted_by = ${actedBy},
        acted_at = ${actedAt},
        result = NULL
    WHERE
        notification_id = ${notificationId} AND action_id = ${actionId} AND status = 'failed'
`;

# Query to take over a pending action state that has not been updated for `staleSeconds`. Matches
# no row unless it is still pending and stale, so of two concurrent reclaimers only one updates it.
#
# + notificationId - ID of the notification
# + actionId - ID of the action
# + status - Status to move to
# + actedBy - UUID of the user acting
# + actedAt - Time of the claim, a `TIMESTAMP` literal with a UTC offset
# + staleSeconds - How long the pending state must be untouched
# + return - Generated query to update the state
isolated function reclaimStalePendingActionStateQuery(int notificationId, string actionId, string status,
        string actedBy, string actedAt, int staleSeconds) returns sql:ParameterizedQuery => `
    UPDATE push_notification_action_state
    SET
        status = ${status},
        acted_by = ${actedBy},
        acted_at = ${actedAt},
        updated_at = CURRENT_TIMESTAMP,
        result = NULL
    WHERE
        notification_id = ${notificationId} AND action_id = ${actionId} AND status = 'pending'
        AND updated_at < NOW() - INTERVAL ${staleSeconds} SECOND
`;

# Query to record a handler outcome on a pending action state. Matches no row unless the state is
# still pending under the caller's claim, so a run whose claim was taken over cannot overwrite the
# outcome of the run that took it over. `acted_at` is compared as epoch seconds, which does not
# depend on the session time zone.
#
# + notificationId - ID of the notification
# + actionId - ID of the action
# + actedBy - UUID of the user who claimed the state
# + actedAt - Time of the claim, in seconds since the epoch
# + status - Final status
# + result - Handler output, serialized JSON
# + return - Generated query to update the state
isolated function completeActionStateQuery(int notificationId, string actionId, string actedBy, int actedAt,
        string status, string result) returns sql:ParameterizedQuery => `
    UPDATE push_notification_action_state
    SET
        status = ${status},
        result = ${result}
    WHERE
        notification_id = ${notificationId} AND action_id = ${actionId} AND status = 'pending'
        AND acted_by = ${actedBy} AND UNIX_TIMESTAMP(acted_at) = ${actedAt}
`;

# Query to append an entry to the audit log.
#
# + entry - Audit log entry to be recorded
# + return - Generated query to insert the entry into the `audit_log` table
isolated function addAuditLogQuery(AuditLogEntry entry) returns sql:ParameterizedQuery {
    json? metadata = entry.metadata;
    // A nil metadata has to stay a SQL NULL; serializing it would store the JSON literal null.
    string? serializedMetadata = metadata is () ? () : metadata.toJsonString();
    return `
        INSERT INTO audit_log (
            category,
            action,
            actor_id,
            actor_email,
            description,
            metadata
        )
        VALUES (
            ${entry.category},
            ${entry.action},
            ${entry.actorId},
            ${entry.actorEmail},
            ${entry.description},
            ${serializedMetadata}
        )
    `;
}
