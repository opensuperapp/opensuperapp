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
import { ChatSuggestionCategory } from "@/constants/enums/Chat";
import { ChatSuggestion } from "@/types/chat.types";
import { Platform } from "react-native";

// Environment flags
export const TRUE = "true";
export const FALSE = "false";

export const CLIENT_ID = process.env.EXPO_PUBLIC_CLIENT_ID ?? "";
export const REDIRECT_URI = process.env.EXPO_PUBLIC_REDIRECT_URI ?? "";
export const TOKEN_URL = process.env.EXPO_PUBLIC_TOKEN_URL ?? "";
export const LOGOUT_URL = process.env.EXPO_PUBLIC_LOGOUT_URL ?? "";
export const BASE_URL = process.env.EXPO_PUBLIC_BACKEND_BASE_URL ?? "";
// A half-dead connection can hold a request open until the OS gives up, which on mobile
// can be minutes. Token refresh has its own, shorter bound (tokenRefresh.ts).
export const API_REQUEST_TIMEOUT_MS = 30000;
export const MICRO_APP_STORAGE_DIR =
  process.env.EXPO_PUBLIC_MICRO_APP_STORAGE_DIR ?? "";
export const ARTICLE_BASE_URL = process.env.EXPO_PUBLIC_ARTICLE_BASE_URL ?? "";
export const LIBRARY_URL = process.env.EXPO_PUBLIC_LIBRARY_URL ?? "";
export const GOOGLE_IOS_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "";
export const GOOGLE_ANDROID_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? "";
export const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "";
export const GOOGLE_ACCESS_TOKEN_KEY =
  process.env.EXPO_PUBLIC_GOOGLE_ACCESS_TOKEN_KEY ?? "";
export const GOOGLE_REFRESH_TOKEN_KEY =
  process.env.EXPO_PUBLIC_GOOGLE_REFRESH_TOKEN_KEY ?? "";
export const GOOGLE_USER_INFO_KEY =
  process.env.EXPO_PUBLIC_GOOGLE_USER_INFO_KEY ?? "";
export const LIBRARY_ARTICLE_FALLBACK_IMAGE =
  process.env.EXPO_PUBLIC_LIBRARY_ARTICLE_FALLBACK_IMAGE ?? "";
// Please note that the developer app-related URL is required only for the Choreo Labs super app.
export const DEVELOPER_APP_IOS_DEFAULT_URL =
  process.env.EXPO_PUBLIC_DEVELOPER_APP_IOS_DEFAULT_URL ?? "";
export const DEVELOPER_APP_ANDROID_DEFAULT_URL =
  process.env.EXPO_PUBLIC_DEVELOPER_APP_ANDROID_DEFAULT_URL ?? "";
export const ENABLE_FIREBASE = process.env.EXPO_PUBLIC_ENABLE_FIREBASE === TRUE;
// Build-time switch; the per-OS remote config flags handle the runtime rollout.
export const ENABLE_WALLET_PASS =
  process.env.EXPO_PUBLIC_ENABLE_WALLET_PASS === TRUE;
// Gates dev-only features
export const SUPER_APP_DEVELOPER_GROUP =
  process.env.EXPO_PUBLIC_SUPER_APP_DEVELOPER_GROUP ?? "";

// Apple's pass type identifier, which together with the serial number is
// Wallet's identity key for a pass. The app needs it only to ask iOS whether
// the card is already installed and to open it there; the passes themselves
// are built and signed by the wallet service, which owns the matching
// certificate. It must be the same value as APPLE_PASS_TYPE_ID in the wallet
// service, or the lookup silently answers "not installed" forever. Left unset,
// the app simply never claims the card is already in Wallet.
export const APPLE_PASS_TYPE_ID =
  process.env.EXPO_PUBLIC_APPLE_PASS_TYPE_ID ?? "";

// Parses a comma-separated env list into trimmed, lowercased, non-empty
// entries, falling back to `defaultValue` when unset or empty so a blank
// override in `.env` doesn't silently lock the gate to nothing.
const parseAllowList = (
  raw: string | undefined,
  defaultValue: string[],
): string[] => {
  const parsed =
    raw
      ?.split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0) ?? [];
  return parsed.length > 0 ? parsed : defaultValue;
};

// Business card visibility gate (ANDed with the wallet-pass card/download
// gates above, not a replacement for them): the signed-in user's email
// domain must be in this list.
export const BUSINESS_CARD_ALLOWED_DOMAINS = parseAllowList(
  process.env.EXPO_PUBLIC_BUSINESS_CARD_ALLOWED_DOMAINS,
  ["wso2.com"],
);
// ...and the user must belong to at least one of these groups.
export const BUSINESS_CARD_ALLOWED_GROUPS = parseAllowList(
  process.env.EXPO_PUBLIC_BUSINESS_CARD_ALLOWED_GROUPS,
  ["wso2-employees"],
);
export const GOOGLE_SCOPES = [
  "openid",
  "profile",
  "email",
  "https://www.googleapis.com/auth/drive.appdata",
];
export const GOOGLE_USER_INFO_URL =
  process.env.EXPO_PUBLIC_GOOGLE_USER_INFO_URL ?? "";
export const GOOGLE_TOKEN_URL = process.env.EXPO_PUBLIC_GOOGLE_TOKEN_URL ?? "";
export const GOOGLE_DRIVE_UPLOAD_URL =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_UPLOAD_URL ?? "";
export const GOOGLE_DRIVE_LIST_FILES_URL =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_LIST_FILES_URL ?? "";
export const GOOGLE_DRIVE_FILE_DOWNLOAD_URL = (fileId: string) =>
  `${
    process.env.EXPO_PUBLIC_GOOGLE_DRIVE_FILE_DOWNLOAD_URL ?? ""
  }${fileId}?alt=media`;
export const GOOGLE_TOKEN_INFO_URL = (accessToken: string) =>
  `${process.env.EXPO_PUBLIC_GOOGLE_TOKEN_INFO_URL ?? ""}${accessToken}`;
export const EVENTS_URL = process.env.EXPO_PUBLIC_EVENTS_URL ?? "";
export const LOCAL_NOTIFICATIONS_KEY =
  process.env.EXPO_PUBLIC_LOCAL_NOTIFICATIONS_KEY ?? "";
export const NOTIFICATION_LEAD_TIME_MINUTES = 10;

export const SUCCESS = "success";
export const APPS = "apps";
export const AUTH_DATA = "authData";
export const DOWNLOADED = "downloaded";
export const NOT_DOWNLOADED = "not-downloaded";
export const USER_CONFIGURATIONS = "user-configurations";
export const APP_LIST_CONFIG_KEY = "superapp.apps.list";
export const USER_INFO = "user-info";
export const LAST_LOGGED_IN_USER_ID_KEY = "last-logged-in-user-id";
export const LAST_ACTIVE_PATH_KEY = "last-active-path";
export const LIBRARY_STORAGE_KEY = "cached_library_feed";
export const LIBRARY_TIMESTAMP_KEY = "cached_library_timestamp";
export const LIBRARY_ARTICLE_FETCH_LIMIT = 12;
export const EVENTS_STORAGE_KEY = "cached_events_feed";
export const EVENTS_TIMESTAMP_KEY = "cached_events_timestamp";
export const NEWS_URL = process.env.EXPO_PUBLIC_NEWS_URL ?? "";
export const NEWS_STORAGE_KEY = "cached_news_feed";
export const NEWS_TIMESTAMP_KEY = "cached_news_timestamp";
export const APP_UPDATE_CHECK_TIMESTAMP_KEY = "app_update_check_timestamp";
export const FULL_SCREEN_VIEWING_MODE = "fullscreen";
export const DEFAULT_VIEWING_MODE = "default";

// Keys for Secure Store
// The raw device push token (FCM on Android, APNs on iOS) last registered with the
// backend, with its type, through POST /users/fcm-tokens.
export const LAST_SENT_PUSH_TOKEN = "last_sent_device_push_token";
// Legacy: the FCM token RNFirebase-messaging builds registered without a type. Read
// once to retire it (deleted on iOS, re-registered with its type on Android).
export const LAST_SENT_FCM_TOKEN = "last_sent_fcm_token";
// Push tokens a sign-out could not confirm the backend removed (a JSON array): the next
// sign-in deletes them again, or drops one the device registers again.
export const PUSH_TOKENS_TO_REMOVE = "push_tokens_to_remove";
export const ACCESS_TOKEN = "secure_access_token";
export const REFRESH_TOKEN = "secure_refresh_token";
export const ID_TOKEN = "secure_id_token";
export const EXPIRES_AT_KEY = "secure_expires_at";
export const AUTH_EMAIL_KEY = "secure_auth_email";
export const USER_ID_KEY = "secure_userid";
// The whole token set lives here as one JSON blob, so a write is all-or-nothing.
// The six keys above are still read (and cleaned up) to migrate older installs.
export const AUTH_BUNDLE_KEY = "secure_auth_bundle";

// Keys for Async Storage
export const LAST_NOTIFICATION_OPENED_AT = "last_notification_opened_at";
export const ALARM_PERMISSION_PROMPTED_KEY = "alarm_permission_prompted";
// Legacy: builds on notifee stored a background tap here for the next launch.
// expo-notifications keeps the tap itself; a value left by such a build is still
// honoured once (see useNotificationNavigation).
export const PENDING_NOTIFICATION_NAVIGATION = "pending_notification_navigation";
export const REFRESH_INTERRUPTED_KEY = "auth-refresh-interrupted";

// Android Notification Configuration
export const NOTIFICATION_CHANNEL_ID =
  process.env.EXPO_PUBLIC_NOTIFICATION_CHANNEL_ID ??
  "default_superapp_notification_channel";
export const NOTIFICATION_CHANNEL_NAME =
  process.env.EXPO_PUBLIC_NOTIFICATION_CHANNEL_NAME ??
  "Default SuperApp Notification Channel";
export const ANDROID_NOTIFICATION_SMALL_ICON_ACCENT_COLOR =
  process.env.EXPO_PUBLIC_ANDROID_NOTIFICATION_SMALL_ICON_ACCENT_COLOR;

// Platform
export const isAndroid = Platform.OS === "android";
export const isIos = Platform.OS === "ios";
// Bottom clearance a tab screen needs beyond its own safe-area inset. Both platforms lay
// the screen out under the tab bar, but only iOS counts the bar in the inset; on Android
// (react-native-screens 4.16) the inset is just the system nav bar, so add the Material
// bar's height.
export const TAB_BAR_EXTRA_INSET = isIos ? 0 : 80;

// Query Keys
export const NOTIFICATIONS_QUERY_KEY = "notifications";

// Chat Agent
export const CHAT_AGENT_URL = process.env.EXPO_PUBLIC_CHAT_AGENT_URL ?? "";

export const CHAT_BRAND_NAME = "Super App AI";

export const CHAT_INPUT_PLACEHOLDER = "Type a message...";

export const CHAT_SEARCH_PLACEHOLDER = "Search chats";

export const CHAT_NEW_SESSION_LABEL = "New chat";

export const CHAT_RECENT_SECTION_LABEL = "Recent";

export const CHAT_EMPTY_HINT = "Or choose a quick action";

export const CHAT_EMPTY_DEFAULT_MESSAGE = "What can I help you with today?";

export const CHAT_EMPTY_SESSIONS_LABEL = "No chats yet";

export const CHAT_EMPTY_SEARCH_LABEL = "No chats match your search";

export const CHAT_RENAME_MODAL_TITLE = "Rename chat";

export const CHAT_RENAME_PLACEHOLDER = "Chat name";

export const CHAT_ERROR_STOPPED = "Stopped";
export const CHAT_THINKING = "Thinking…";

export const CHAT_ERROR_GENERIC = "Something went wrong";

export const CHAT_DEFAULT_SESSION_TITLE = "New Chat";

export const CHAT_SESSION_TITLE_MAX_LENGTH = 120;

export const CHAT_SCREEN_HORIZONTAL_PADDING = 12;

export const CHAT_HEADER_TOP_OFFSET = 6;

export const CHAT_HEADER_BOTTOM_PADDING = 8;

export const CHAT_MENU_ICON_SIZE = 28;

export const CHAT_MENU_BUTTON_SIZE = 44;

export const CHAT_SUGGESTIONS: ChatSuggestion[] = [
  {
    id: "menu-today",
    label: "Menu today",
    prompt: "What's on the menu today?",
    category: ChatSuggestionCategory.Meals,
  },
  {
    id: "wifi-create",
    label: "Create guest Wi-Fi account",
    prompt: "Create a guest Wi-Fi account for my visitor",
    category: ChatSuggestionCategory.Wifi,
  },
  {
    id: "wifi-delete",
    label: "Delete guest Wi-Fi account",
    prompt: "Delete my guest Wi-Fi account",
    category: ChatSuggestionCategory.Wifi,
  },
  {
    id: "add-leave",
    label: "Add leave",
    prompt: "I want to add leave",
    category: ChatSuggestionCategory.Leave,
  },
  {
    id: "cancel-leave",
    label: "Cancel leave",
    prompt: "I want to cancel a leave request",
    category: ChatSuggestionCategory.Leave,
  },
];

// Tab Names
export const FEED_TAB_NAME = "Feed";
export const LIBRARY_TAB_NAME = "Library";
export const MY_APPS_TAB_NAME = "My Apps";
export const CHAT_TAB_NAME = "Chat";
export const PROFILE_TAB_NAME = "Profile";
