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
-- service reads `token_type` to decide whether to send through FCM or straight to Apple. There is
-- no APNs environment column: each deployment sends through one APNs environment (production
-- builds all go through TestFlight and use production APNs).
--
-- Before running this, check the live schema with `SHOW CREATE TABLE device_token;` on
-- production. The statement below places the new column after `fcm_token`.
--
-- The column is nullable and existing rows are left NULL: do not backfill it. NULL marks a token
-- an app build older than token types registered. On Android that is the FCM token the upgraded
-- app registers again, which then gets its type. On iOS it is an FCM token the upgraded app
-- replaces with an APNs token, so registering an APNs token deletes that user's NULL rows;
-- otherwise the iPhone would get every push twice. The push service sends NULL rows through FCM.
ALTER TABLE device_token
    -- Provider the token belongs to; NULL for a token registered before token types
    ADD COLUMN token_type ENUM('fcm', 'apns') NULL DEFAULT NULL AFTER fcm_token;
