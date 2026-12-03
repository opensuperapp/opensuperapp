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


-- Outcome of each server action on a notification. One row per (notification, action): a
-- notification is broadcast once to all its recipients, so the first recipient to act closes the
-- action for everyone and later taps read the same outcome. The row is inserted as 'pending'
-- before the handler runs, then updated to 'done' or 'failed'; 'expired' records a tap after the
-- action's expiresAt.
-- Rollback: DROP TABLE push_notification_action_state; DELETE FROM schema_version WHERE version = 4;
CREATE TABLE push_notification_action_state (
    id INT NOT NULL AUTO_INCREMENT,
    notification_id INT NOT NULL,
    action_id VARCHAR(64) NOT NULL,
    status ENUM('pending', 'done', 'failed', 'expired') NOT NULL DEFAULT 'pending',
    -- UUID of the user who acted
    acted_by VARCHAR(255) NOT NULL,
    acted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    -- Handler output shown to the app, e.g. {"acknowledgedBy": "..."}
    result JSON NULL DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_action_state_notification_action (notification_id, action_id),
    CONSTRAINT fk_action_state_notification FOREIGN KEY (notification_id)
        REFERENCES push_notification (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO schema_version (version) VALUES (4);
