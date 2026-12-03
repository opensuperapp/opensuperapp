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

import ballerina/sql;
import ballerinax/mysql;

# [Configurable] Superapp mobile database configs.
type DatabaseConfig record {|
    # Database hostname
    string host;
    # Database username
    string user;
    # Database password
    string password;
    # Database name
    string database;
    # Database port
    int port = 3306;
    # The `mysql:Options` configurations
    mysql:Options options?;
    # Database connection pool
    sql:ConnectionPool connectionPool?;
|};

# mysql:ConnectionPool parameter record with default optimized values 
type ConnectionPool record {|
    # The maximum open connections
    int maxOpenConnections = 10;
    # The maximum lifetime of a connection in seconds
    decimal maxConnectionLifeTime = 180;
    # The minimum idle connections in the pool
    int minIdleConnections = 5;
|};

# Record type to store the MicroApp ID during DB operations/DB Streams.
public type MicroAppId record {|
    # ID of the microapp
    string appId;
|};

# Record type to represent Microapp.
public type MicroApp record {|
    # Display Name
    string name;
    # Description
    string description;
    # Promotional text for the microapp
    @sql:Column {name: "promo_text"}
    string promoText;
    # Unique id for the microapp, example : com.wso2.supperapp.leaveapp
    @sql:Column {name: "micro_app_id"}
    string appId;
    # Display icon, in png format: 128x128
    @sql:Column {name: "icon_url"}
    string iconUrl;
    # Poster image, used in the mobile app store
    @sql:Column {name: "banner_image_url"}
    string bannerImageUrl;
    # If the microapp is mandatory to install or not, 1 - mandatory, 0 - optional
    @sql:Column {name: "mandatory"}
    int isMandatory;
    # List of versions available for the microapp
    MicroAppVersion[] versions = [];
|};

# Record type to represent each MicroApp versions.
public type MicroAppVersion record {|
    # Version
    string version;
    # Unique build number
    int build;
    # Release notes
    @sql:Column {name: "release_notes"}
    string releaseNotes;
    # Icon url
    @sql:Column {name: "icon_url"}
    string iconUrl;
    # Download url
    @sql:Column {name: "download_url"}
    string downloadUrl;
|};

# Record type to model Version of the SuperApp.
public type Version record {|
    # Version
    string version;
    # Unique build number
    int build;
    # Platform, ios or android
    string platform;
    # Release notes
    @sql:Column {name: "release_notes"}
    string releaseNotes;
    # Download url
    @sql:Column {name: "download_url"}
    string downloadUrl;
|};

# Record type to model configurations for the users of the SuperApp.
public type UserConfig record {|
    # User ID
    string? uuid;
    # Configuration key, unique key for the configuration
    @sql:Column {name: "config_key"}
    string configKey;
    # Configuration value, in a json format
    @sql:Column {name: "config_value"}
    json configValue;
    # Status of the configuration
    @sql:Column {name: "active"}
    int isActive;
|};

# Success API response for the Database update or create operations.
public type ExecutionSuccessResult record {|
    # Number of rows affected by the operation
    int? affectedRowCount;
    # ID of the last inserted row or sequence value
    string|int? lastInsertId?;
    # Unique id for the operation
    string uniqueId?;
|};

# Record type for count query results.
public type FcmTokenCount record {|
    # Count result from a SQL COUNT query
    int count;
|};

# Push provider a device token belongs to.
public type PushTokenType "fcm"|"apns";

# Record representing a device token row associated with a user.
public type FcmToken record {|
    # Device token, either an FCM registration token or an APNs device token
    @sql:Column {name: "fcm_token"}
    string fcmToken;
    # Push provider the token belongs to. Read as a string: the SQL connector cannot map an
    # ENUM column onto a singleton union, so `toPushToken` narrows it. `()` (NULL) marks an FCM
    # token from an app build older than token types
    @sql:Column {name: "token_type"}
    string? tokenType;
|};

# Request body for registering a device token.
public type PushTokenRequest record {|
    # Device token, either an FCM registration token or an APNs device token
    string token;
    # Push provider the token belongs to
    PushTokenType tokenType;
    # APNs environment the app reports. Accepted so current builds are not rejected, but not stored:
    # each deployment sends through one APNs environment (production goes through TestFlight)
    string environment?;
|};

# Device token along with the provider needed to deliver to it.
public type PushToken record {|
    # Device token, either an FCM registration token or an APNs device token
    string token;
    # Push provider the token belongs to
    PushTokenType tokenType;
|};

# Response type for paginated FCM tokens.
public type FcmTokenResponse record {|
    # FCM tokens in the page. APNs tokens are left out so FCM-only consumers never receive them
    string[] fcmTokens;
    # Every token in the page, FCM and APNs, with its type
    PushToken[] pushTokens;
    # Total token count across all types
    int totalResults;
    # Start index of response 
    int startIndex;
    # Total items per page
    int itemsPerPage;
|};

# Response type for app config response.
public type AppConfig record {|
    # Configuration key
    @sql:Column {name: "config_key"}
    string configKey;
    # Configuration value
    boolean|string|int value;
    # Type of configuration value
    string 'type?;
|};

# Record type for the notification count.
public type NotificationsCount record {|
    # Total number of notifications
    int count;
|};

# Record type for the DB notification record.
public type DbNotification record {|
    # Unique ID of the notification
    int id;
    # Title of the notification
    string title;
    # Message body
    string message;
    # Action definitions as stored, a JSON array, or nil when the notification has none
    string? actions;
    # Creator of the notification
    @sql:Column {name: "created_by"}
    string createdBy;
    # Creation timestamp
    @sql:Column {name: "created_at"}
    string createdAt;
|};

# Record type for the notification response item.
public type Notification record {|
    # Unique ID of the notification
    int id;
    # Title of the notification
    string title;
    # Message body
    string message;
    # Creation timestamp
    string createdAt;
    # Actions of the notification, without their payload, each with its state. [] when it has none.
    NotificationAction[] actions;
|};

# An action of a notification as returned to the app.
public type NotificationAction actions:NotificationAction;

# Outcome of a server action on a notification, shared by every recipient.
public type ActionState actions:ActionState;

# Record type for a `push_notification_action_state` row.
type DbActionState record {|
    # ID of the notification
    @sql:Column {name: "notification_id"}
    int notificationId;
    # ID of the action
    @sql:Column {name: "action_id"}
    string actionId;
    # Status of the action. Read as a string: the driver cannot map a MySQL ENUM onto a union of
    # string literals, so `toActionState` narrows it.
    string status;
    # UUID of the user who acted
    @sql:Column {name: "acted_by"}
    string actedBy;
    # When the user acted, in seconds since the epoch
    @sql:Column {name: "acted_at_epoch"}
    int actedAtEpoch;
    # Handler output as stored, a JSON document, or nil
    string? result;
|};

# Record type for the notification response.
public type NotificationResponse record {|
    # Array of notifications
    Notification[] notifications;
    # Total number of notifications
    int totalResults;
    # Start index of the response
    int startIndex;
    # Items per page
    int itemsPerPage;
|};

# Request type for FCM token search queries.
public type FcmTokenRequest record {|
    # Array of user emails
    string[] emails;
    # Start index of the response
    int startIndex = 1;
    # Limit of items to return
    int itemsPerPage = 'limit;
|};

# Record type for a row to be appended to the `audit_log` table.
public type AuditLogEntry record {|
    # Feature the action belongs to
    string category;
    # What happened within that feature
    string action;
    # UUID of the user who performed the action
    @sql:Column {name: "actor_id"}
    string actorId;
    # Email of the user who performed the action
    @sql:Column {name: "actor_email"}
    string? actorEmail;
    # Human readable description of the action
    string? description;
    # Extra context for the action, kept small and free of PII
    json? metadata;
|};
