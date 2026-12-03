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


-- Action definitions a notification carries (buttons on the notifications page). The push
-- service writes this once when it creates the row and never updates it. NULL means the
-- notification has no actions. Shape: a JSON array of
--   {"id", "kind": "server"|"route", "label", "type"?, "payload"?, "target"?, "expiresAt"?}
-- payload is server-only input for the action handler and is never returned to the app.
-- Rollback: ALTER TABLE push_notification DROP COLUMN actions; DELETE FROM schema_version WHERE version = 3;
ALTER TABLE push_notification
    ADD COLUMN actions JSON NULL DEFAULT NULL AFTER message;

INSERT INTO schema_version (version) VALUES (3);
