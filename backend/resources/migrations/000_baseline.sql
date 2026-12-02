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

-- Baseline schema of the superapp database, taken from production on 2026-12-02: structure
-- only, no data. Run it on an empty database, then every later migration in this folder in
-- number order. See "Database migrations" in backend/README.md.
--
-- `schema_version` records which migrations a database has run. An environment that already had
-- these tables before migrations were numbered gets only `schema_version` and its baseline row.

-- One row per migration a database has run; `SELECT MAX(version)` is where the database is.
CREATE TABLE IF NOT EXISTS `schema_version` (
  `version` int NOT NULL,
  `applied_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Per-user settings, such as the micro apps a user has installed. Other tables reference its id.
CREATE TABLE IF NOT EXISTS `user_config` (
  `id` int NOT NULL AUTO_INCREMENT,
  `email` varchar(319) DEFAULT NULL,
  `uuid` char(50) NOT NULL,
  `config_key` varchar(45) NOT NULL,
  `config_value` longtext NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` varchar(319) NOT NULL,
  `updated_by` varchar(319) NOT NULL,
  `active` tinyint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_config_unique` (`uuid`),
  UNIQUE KEY `uniq_user_config_uuid_key` (`uuid`,`config_key`),
  UNIQUE KEY `email_key_unique` (`email`,`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Global key/value settings the app reads at runtime.
CREATE TABLE IF NOT EXISTS `app_configs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `config_key` varchar(255) NOT NULL,
  `value` varchar(255) NOT NULL,
  `type` varchar(100) NOT NULL DEFAULT 'string',
  `created_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_app_configs_key` (`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Content blocks for the home and explore screens: banners, videos, links.
CREATE TABLE IF NOT EXISTS `content` (
  `id` int NOT NULL AUTO_INCREMENT,
  `content_type` varchar(50) DEFAULT NULL,
  `position` int DEFAULT '0',
  `is_active` tinyint(1) DEFAULT '1',
  `title` varchar(255) DEFAULT NULL,
  `sub_title` varchar(512) DEFAULT NULL,
  `description` text,
  `video_url` varchar(512) DEFAULT NULL,
  `banner_image_url` varchar(512) DEFAULT NULL,
  `banner_text` varchar(512) DEFAULT NULL,
  `website_url` varchar(512) DEFAULT NULL,
  `image_url` json DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Items shown inside a content block, such as a carousel card.
CREATE TABLE IF NOT EXISTS `content_item` (
  `id` int NOT NULL AUTO_INCREMENT,
  `content_id` int NOT NULL,
  `image_url` varchar(512) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `description` text,
  `website_url` varchar(512) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `content_id` (`content_id`),
  CONSTRAINT `content_item_ibfk_1` FOREIGN KEY (`content_id`) REFERENCES `content` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Push tokens registered by each user's devices.
CREATE TABLE IF NOT EXISTS `device_token` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `fcm_token` varchar(255) NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_device_token_fcm_token` (`fcm_token`),
  KEY `idx_device_token_user_id` (`user_id`),
  CONSTRAINT `fk_device_token_user` FOREIGN KEY (`user_id`) REFERENCES `user_config` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Catalogue of micro apps the superapp can install and open.
CREATE TABLE IF NOT EXISTS `micro_app` (
  `id` int NOT NULL AUTO_INCREMENT,
  `micro_app_id` varchar(255) NOT NULL,
  `name` varchar(1024) NOT NULL,
  `description` text NOT NULL,
  `promo_text` varchar(1024) NOT NULL,
  `icon_url` varchar(2083) NOT NULL,
  `banner_image_url` varchar(2083) NOT NULL,
  `created_by` varchar(319) NOT NULL,
  `updated_by` varchar(319) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `active` tinyint NOT NULL,
  `mandatory` tinyint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `id_UNIQUE` (`id`),
  UNIQUE KEY `micro_app_id_UNIQUE` (`micro_app_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Roles a user needs to see a given micro app.
CREATE TABLE IF NOT EXISTS `micro_app_role` (
  `id` int NOT NULL AUTO_INCREMENT,
  `micro_app_id` varchar(255) NOT NULL,
  `role` varchar(255) NOT NULL,
  `active` tinyint NOT NULL,
  `created_by` varchar(319) NOT NULL,
  `updated_by` varchar(319) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Released bundles of each micro app, with download URL and notes.
CREATE TABLE IF NOT EXISTS `micro_app_version` (
  `id` int NOT NULL AUTO_INCREMENT,
  `version` varchar(32) NOT NULL,
  `build` int NOT NULL,
  `release_notes` text NOT NULL,
  `created_by` varchar(319) NOT NULL,
  `updated_by` varchar(319) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `active` tinyint NOT NULL,
  `icon_url` varchar(2083) NOT NULL,
  `download_url` varchar(2083) NOT NULL,
  `micro_app_id` varchar(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Push notifications sent from the admin portal, with their target roles or users.
CREATE TABLE IF NOT EXISTS `push_notification` (
  `id` int NOT NULL AUTO_INCREMENT,
  `title` varchar(255) NOT NULL,
  `message` text NOT NULL,
  `target_roles` varchar(1000) DEFAULT NULL,
  `target_users` text,
  `created_by` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Role-based audiences an admin can pick when sending a push notification.
CREATE TABLE IF NOT EXISTS `push_notification_audience` (
  `id` int NOT NULL AUTO_INCREMENT,
  `role` varchar(255) NOT NULL,
  `label` varchar(255) NOT NULL,
  `description` text,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_by` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_by` varchar(255) NOT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Released versions of the superapp per platform, used for update prompts.
CREATE TABLE IF NOT EXISTS `superapp_version` (
  `id` int NOT NULL AUTO_INCREMENT,
  `version` varchar(32) NOT NULL,
  `build` int NOT NULL,
  `platform` varchar(45) NOT NULL,
  `release_notes` text NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` varchar(319) NOT NULL,
  `updated_by` varchar(319) NOT NULL,
  `download_url` varchar(2083) NOT NULL,
  `active` tinyint NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Wallet passes the backend has issued, with their update state.
CREATE TABLE IF NOT EXISTS `wallet_pass` (
  `serial_number` varchar(64) NOT NULL,
  `last_updated` bigint NOT NULL,
  `content_hash` char(64) NOT NULL,
  `voided` tinyint(1) NOT NULL DEFAULT '0',
  `google_object_id` varchar(128) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`serial_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Devices registered for updates to a wallet pass.
CREATE TABLE IF NOT EXISTS `wallet_pass_registration` (
  `device_library_id` varchar(128) NOT NULL,
  `serial_number` varchar(64) NOT NULL,
  `push_token` varchar(255) NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`device_library_id`,`serial_number`),
  KEY `idx_serial` (`serial_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO schema_version (version) VALUES (0);
