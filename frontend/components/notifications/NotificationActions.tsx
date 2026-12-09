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
import ActionButton, { type ActionButtonVariant } from "@/components/ActionButton";
import { soraFamily, type ThemeColors } from "@/constants/brand";
import type { RootState } from "@/context/store";
import { useBrandTheme } from "@/hooks/useBrandTheme";
import { useNotificationAction } from "@/hooks/useNotificationAction";
import type {
  Notification,
  NotificationAction,
} from "@/hooks/useNotifications";
import { openMicroApp } from "@/utils/openMicroApp";
import { router } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSelector } from "react-redux";

/**
 * The buttons on one line. It scrolls sideways if, and only if, it is wider than the cell:
 * a row that fits stays put, with no bounce and no scroll bar.
 */
function ButtonRow({ children }: { children: ReactNode }) {
  const [boxWidth, setBoxWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  // Half a point of slack: layout rounding must not turn a row that fits into one that scrolls.
  const overflows = boxWidth > 0 && contentWidth > boxWidth + 0.5;
  return (
    <ScrollView
      testID="notification-action-row"
      horizontal
      scrollEnabled={overflows}
      showsHorizontalScrollIndicator={overflows}
      bounces={overflows}
      onLayout={(event) => setBoxWidth(event.nativeEvent.layout.width)}
      onContentSizeChange={(width) => setContentWidth(width)}
      contentContainerStyle={ROW_CONTENT}
      style={ROW}
    >
      {children}
    </ScrollView>
  );
}

const ROW = { flexGrow: 0 } as const;
const ROW_CONTENT = { flexDirection: "row", gap: 8 } as const;

/** Confirmations this build can give; an action asking for any other is hidden. */
export const SUPPORTED_CONFIRMS = ["none", "tap"] as const;

const STYLES: readonly ActionButtonVariant[] = [
  "primary",
  "secondary",
  "destructive",
  "plain",
];

/** The button style an action asks for; absent or unknown reads as secondary. */
export const actionVariant = (action: NotificationAction): ActionButtonVariant =>
  STYLES.find((style) => style === action.style) ?? "secondary";

/** How one action's button reads, derived from the backend's state for it. */
export interface ActionView {
  /** idle and failed can be tapped; the rest are disabled. */
  phase: "idle" | "pending" | "done" | "failed" | "expired";
  label: string;
  disabled: boolean;
  busy: boolean;
  /** Shown under the buttons. */
  errorText?: string;
}

export const FAILED_FALLBACK_MESSAGE = "The action didn't go through. Try again.";

/**
 * Whether this build can show the action at all: a known kind, a usable target, and a
 * confirmation it can give. A server action's type is the backend's business: the app
 * POSTs every server action the same way, so a new or renamed type needs no app change.
 */
export const isActionSupported = (action: NotificationAction): boolean => {
  const confirm = action.confirm ?? "none";
  if (!(SUPPORTED_CONFIRMS as readonly string[]).includes(confirm)) return false;
  if (action.kind === "server") return true;
  if (action.kind === "route") {
    const appId = action.target?.microAppId;
    return typeof appId === "string" && appId.trim() !== "";
  }
  return false;
};

// Like the backend's isExpired: no expiry never expires, an unparseable one counts as passed.
const isPast = (timestamp: string | null | undefined, now: number) => {
  if (timestamp === null || timestamp === undefined) return false;
  const time = Date.parse(timestamp);
  return Number.isNaN(time) || time <= now;
};

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * A done action's button text. The backend words it in `result.message` (e.g. "Assigned
 * to alice@example.com"), so changing it needs no app release. Older backends don't send
 * one; for those, sre-acknowledge keeps its "Acknowledged by …" and anything else reads Done.
 */
const doneLabel = (action: NotificationAction): string => {
  const message = action.state?.result?.message;
  if (nonEmpty(message)) return message;
  if (action.type !== "sre-acknowledge") return "Done";
  const by = action.state?.result?.acknowledgedBy;
  return typeof by === "string" && by.trim()
    ? `Acknowledged by ${by}`
    : "Acknowledged";
};

/**
 * The button for an action, from the backend's state alone (a tap in flight shows as
 * pending until the refetch brings the verdict). `localError` is an attempt that got
 * no verdict (offline, 5xx); it only shows while the backend still allows a retry.
 */
export const getActionView = (
  action: NotificationAction,
  {
    inFlight = false,
    localError,
    now = Date.now(),
  }: { inFlight?: boolean; localError?: string; now?: number } = {}
): ActionView => {
  const status = action.state?.status ?? null;
  if (inFlight || status === "pending") {
    return { phase: "pending", label: action.label, disabled: true, busy: true };
  }
  if (status === "done") {
    return { phase: "done", label: doneLabel(action), disabled: true, busy: false };
  }
  // Past expiry the backend records any attempt, a retry of a failed one included, as expired.
  if (status === "expired" || isPast(action.expiresAt, now)) {
    return { phase: "expired", label: "Expired", disabled: true, busy: false };
  }
  if (status === "failed") {
    const serverError = action.state?.result?.error;
    return {
      phase: "failed",
      label: action.label,
      disabled: false,
      busy: false,
      errorText:
        localError ??
        (typeof serverError === "string" && serverError.trim()
          ? serverError
          : FAILED_FALLBACK_MESSAGE),
    };
  }
  return {
    phase: "idle",
    label: action.label,
    disabled: false,
    busy: false,
    errorText: localError,
  };
};

/**
 * A route action's button. It never reaches the backend, so only its expiresAt can
 * close it; past that it reads Expired like a server action.
 */
export const getRouteActionView = (
  action: NotificationAction,
  now = Date.now()
): ActionView =>
  isPast(action.expiresAt, now)
    ? { phase: "expired", label: "Expired", disabled: true, busy: false }
    : { phase: "idle", label: action.label, disabled: false, busy: false };

const toLaunchData = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return undefined;
  return JSON.stringify(value);
};

/** testID of an action's button; `-error` suffixed for its error text. */
export const actionTestID = (notificationId: number, actionId: string) =>
  `notification-action-${notificationId}-${actionId}`;

/** Lets a status label grow with the system text size, up to this much. */
export const ACTION_MAX_FONT_SIZE_MULTIPLIER = 1.5;

/** Keeps the touch target near 48pt tall without growing the pill. */
const HIT_SLOP = { top: 6, bottom: 6 };

interface Props {
  /** The title words a tap confirmation. */
  notification: Pick<Notification, "id" | "title" | "actions">;
}

/**
 * A notification's action buttons. Server actions POST through useNotificationAction
 * and show what the refetched list says; route actions open their micro app the way
 * a notification tap does. An action with confirm "tap" acts only once the user
 * confirms in a native dialog. Actions of an unknown kind, type or confirm are not shown.
 */
export function NotificationActions({ notification }: Props) {
  const { colors } = useBrandTheme();
  const styles = createStyles(colors);
  const apps = useSelector((state: RootState) => state.apps.apps);
  const { perform, inFlightActionId, error } = useNotificationAction(
    notification.id
  );

  const actions = (notification.actions ?? []).filter(isActionSupported);

  const openRoute = (action: NotificationAction) => {
    const appId = action.target!.microAppId;
    const opened = openMicroApp({
      router,
      apps,
      appId,
      launchData: toLaunchData(action.target?.launchData),
      dismissAll: true,
    });
    if (!opened) {
      Alert.alert(
        "App not available",
        "Install this app from the Store to open it."
      );
    }
  };

  const runAction = (action: NotificationAction) =>
    action.kind === "route" ? openRoute(action) : perform(action.id);

  const onPress = (action: NotificationAction) => {
    if (action.confirm !== "tap") {
      runAction(action);
      return;
    }
    // Android shows the buttons in its own colours (no red destructive); that's fine.
    Alert.alert(`${action.label}?`, notification.title, [
      { text: "Cancel", style: "cancel" },
      {
        text: action.label,
        style: actionVariant(action) === "destructive" ? "destructive" : "default",
        onPress: () => runAction(action),
      },
    ],
    // Android: let the back button or a tap outside dismiss it, like Cancel.
    { cancelable: true });
  };

  const now = Date.now();
  const views = actions.map((action) => ({
    action,
    view:
      action.kind === "route"
        ? getRouteActionView(action, now)
        : getActionView(action, {
            inFlight: inFlightActionId === action.id,
            localError:
              error?.actionId === action.id ? error.message : undefined,
            now,
          }),
  }));

  // accessibilityLiveRegion is Android only; VoiceOver has to be told. Each action's error
  // is said once when it appears or changes, not again on every re-render.
  const errors = views.map(({ action, view }) => [action.id, view.errorText ?? ""]);
  const errorsKey = JSON.stringify(errors);
  const announced = useRef(new Map<string, string>());
  useEffect(() => {
    const previous = announced.current;
    const current = new Map<string, string>(JSON.parse(errorsKey));
    if (Platform.OS === "ios") {
      current.forEach((text, actionId) => {
        if (text && text !== previous.get(actionId)) {
          AccessibilityInfo.announceForAccessibility(text);
        }
      });
    }
    announced.current = current;
  }, [errorsKey]);

  if (actions.length === 0) return null;

  return (
    <View style={styles.container}>
      <ButtonRow>
        {views.map(({ action, view }) => {
          // Done and expired are statuses, not calls to act: a grey tint (text2) whatever the style.
          const muted = view.phase === "done" || view.phase === "expired";
          const variant = actionVariant(action);
          return (
            <ActionButton
              key={action.id}
              testID={actionTestID(notification.id, action.id)}
              label={view.label}
              // The status alone ("Expired") doesn't say what expired.
              accessibilityLabel={
                muted ? `${action.label}, ${view.label}` : view.label
              }
              accessibilityHint={
                view.phase === "failed"
                  ? "The last attempt failed. Double tap to try again."
                  : view.phase === "pending"
                    ? "In progress."
                    : undefined
              }
              variant={
                muted && variant !== "plain" ? "secondary" : variant
              }
              textColor={muted ? colors.text2 : undefined}
              disabled={view.disabled || inFlightActionId !== null}
              muted={muted}
              downloading={view.busy}
              fixedSize
              allowFontScaling
              maxFontSizeMultiplier={ACTION_MAX_FONT_SIZE_MULTIPLIER}
              hitSlop={HIT_SLOP}
              onPress={() => onPress(action)}
            />
          );
        })}
      </ButtonRow>
      {views
        .filter(({ view }) => view.errorText)
        .map(({ action, view }) => (
          <Text
            key={action.id}
            testID={`${actionTestID(notification.id, action.id)}-error`}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={styles.error}
          >
            {view.errorText}
          </Text>
        ))}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      marginTop: 8,
      gap: 6,
    },
    error: {
      fontFamily: soraFamily[400],
      fontSize: 13,
      lineHeight: 18,
      color: colors.error,
    },
  });
