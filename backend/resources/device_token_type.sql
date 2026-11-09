-- Copyright (c) 2026 WSO2 LLC. (https://www.wso2.com).
--
-- WSO2 LLC. licenses this file to you under the Apache License,
-- Version 2.0 (the "License"); you may not use this file except
-- in compliance with the License.
-- You may obtain a copy of the License at
--
-- http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing,
-- software distributed under the License is distributed on an
-- "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
-- KIND, either express or implied.  See the License for the
-- specific language governing permissions and limitations
-- under the License.


-- Records which push provider each device token belongs to. Android devices register an FCM
-- token, iOS devices register a raw APNs device token, and both live in `fcm_token`. The push
-- service reads `token_type` to decide whether to send through FCM or straight to Apple.
--
-- Before running this, check the live schema with `SHOW CREATE TABLE device_token;` on
-- production. The statement below assumes the staging layout (id, user_id, fcm_token,
-- created_at with UNIQUE KEY uq_device_token (user_id, fcm_token)) and places the new
-- columns after `fcm_token`.
--
-- Existing rows default to `fcm`. iOS rows registered before this change were stored as `fcm`
-- too; they are corrected the next time the app registers, since the upsert overwrites both
-- columns.
ALTER TABLE device_token
    -- Provider the token belongs to
    ADD COLUMN token_type       ENUM('fcm', 'apns')               NOT NULL DEFAULT 'fcm' AFTER fcm_token,
    -- APNs host the token is valid for. NULL for FCM tokens
    ADD COLUMN apns_environment ENUM('development', 'production') NULL AFTER token_type;
