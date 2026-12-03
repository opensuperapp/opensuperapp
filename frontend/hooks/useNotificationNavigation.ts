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
import { PENDING_NOTIFICATION_NAVIGATION } from "@/constants/Constants";
import { ScreenPaths } from "@/constants/ScreenPaths";
import {
  selectIsSignedIn,
  selectSessionStatus,
} from "@/context/slices/authSlice";
import type { RootState } from "@/context/store";
import {
  getMicroAppTarget,
  getNotificationId,
  MicroAppTarget,
} from "@/utils/notificationPayload";
import { openMicroApp } from "@/utils/openMicroApp";
import { useIsStartupRouteSettled } from "@/utils/startupRoute";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";

/**
 * How long a tap that names a micro app waits for the installed apps list (restored
 * from storage at startup) before giving up and opening Notifications instead.
 */
export const APPS_LIST_WAIT_MS = 5000;

// A tap, identified so the same one is never handled twice: the response that
// launched the app can arrive both from getLastNotificationResponseAsync and from
// the listener, as the same serialized response. The identifier alone is not one
// notification (Android uses data.tag, iOS the apns-collapse-id, a local reminder
// the id its micro app chose), so a later notification can reuse it; its date tells
// them apart. `notificationId` names the server notification the push stands for, so
// Notifications can scroll to and highlight it.
type Tap = {
  key: string;
  target: MicroAppTarget | null;
  notificationId: number | null;
};

const toTap = (response: Notifications.NotificationResponse): Tap | null =>
  response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
    ? {
        key: `${response.notification.request.identifier}:${response.notification.date}`,
        target: getMicroAppTarget(response),
        notificationId: getNotificationId(response),
      }
    : null;

// A tap can arrive while a root-level screen (a micro app) is on top of the tabs.
// Pushing the tab route from there stacked a second (tabs) and the follow-up push
// landed on Feed, so close those screens first, then switch tab and push.
// `notificationId`, when the push named one, tells the screen which item to scroll to
// and highlight.
const openNotifications = (notificationId: number | null = null) => {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(ScreenPaths.MY_APPS);
  if (notificationId === null) {
    router.push(ScreenPaths.NOTIFICATIONS);
  } else {
    router.push({
      pathname: ScreenPaths.NOTIFICATIONS,
      params: { notificationId: String(notificationId) },
    });
  }
};

/**
 * Handles a tap on a notification: in the foreground or background (response
 * listener) or one that launched the app (last notification response).
 *
 * - A notification naming a micro app (`microAppId`, optional `launchData`) opens it
 *   the way the bridge's OPEN_MICRO_APP does, once the installed apps list is
 *   loaded, and only when signed in. Signed out, not installed or not downloaded, or
 *   no list within APPS_LIST_WAIT_MS: Notifications instead, without asking anything.
 *   The apps list outlives a sign-out in storage, so it alone does not mean the app
 *   may open; a tap waits for a session still being restored at startup.
 * - Any other notification opens Notifications (under My Apps). When it names a
 *   server notification (`notificationId`), that item is scrolled to and highlighted;
 *   so is a micro app's notification that falls back to Notifications.
 *
 * Nothing navigates before the tab bar has restored the last tab, which would
 * otherwise replace the screen a launching tap opened; the restore leaves the first
 * screen to a pending tap.
 */
export const useNotificationNavigation = () => {
  const isStartupRouteSettled = useIsStartupRouteSettled();
  const apps = useSelector((state: RootState) => state.apps.apps);
  const isSessionKnown = useSelector(selectSessionStatus) !== "restoring";
  const isSignedIn = useSelector(selectIsSignedIn);
  const [pendingTap, setPendingTap] = useState<Tap | null>(null);
  const [hasWaitedForApps, setHasWaitedForApps] = useState(false);
  const handled = useRef(new Set<string>());
  // Whether expo-notifications delivered a tap, which outranks a legacy one.
  const hasExpoTap = useRef(false);

  useEffect(() => {
    let isMounted = true;
    const queue = (response: Notifications.NotificationResponse | null) => {
      const tap = response ? toTap(response) : null;
      if (isMounted && tap) hasExpoTap.current = true;
      if (isMounted && tap && !handled.current.has(tap.key)) {
        setHasWaitedForApps(false);
        setPendingTap(tap);
      }
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(queue);

    Notifications.getLastNotificationResponseAsync()
      .then(queue)
      .catch((error) =>
        console.error("Error reading the last notification response:", error)
      );

    // A tap stored by a pre-expo-notifications (notifee) build before this update.
    // It is dropped when a current tap arrived first: it would open Notifications
    // over the micro app that tap opened.
    AsyncStorage.getItem(PENDING_NOTIFICATION_NAVIGATION)
      .then(async (pending) => {
        if (!pending) return;
        await AsyncStorage.removeItem(PENDING_NOTIFICATION_NAVIGATION);
        if (isMounted && !hasExpoTap.current)
          setPendingTap({
            key: `legacy:${pending}`,
            target: null,
            notificationId: null,
          });
      })
      .catch((error) =>
        console.error("Error reading pending notification navigation:", error)
      );

    return () => {
      isMounted = false;
      subscription.remove();
    };
  }, []);

  const namesMicroApp = pendingTap?.target != null;
  const needsSession = namesMicroApp && !isSessionKnown;
  const needsApps =
    namesMicroApp && isSignedIn && apps.length === 0 && !hasWaitedForApps;
  const pendingTapKey = pendingTap?.key;

  // Bounded wait for the apps list; started only once navigation may happen, and
  // again for each new tap so a tap that replaces another gets its full wait.
  useEffect(() => {
    if (!isStartupRouteSettled || !needsApps) return;
    const timer = setTimeout(() => {
      console.warn(
        `Notification tap: no installed apps list after ${APPS_LIST_WAIT_MS} ms; opening Notifications instead.`
      );
      setHasWaitedForApps(true);
    }, APPS_LIST_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isStartupRouteSettled, needsApps, pendingTapKey]);

  useEffect(() => {
    if (!isStartupRouteSettled || !pendingTap || needsSession || needsApps)
      return;
    if (handled.current.has(pendingTap.key)) return;
    handled.current.add(pendingTap.key);

    const { target, notificationId } = pendingTap;
    const opened =
      target !== null &&
      isSignedIn &&
      openMicroApp({
        router,
        apps,
        appId: target.microAppId,
        launchData: target.launchData,
        // A micro app already open would stay mounted under this one and still
        // receive what the shared QR scanner emits.
        dismissAll: true,
      });
    if (target && !opened) {
      console.warn(
        isSignedIn
          ? `Notification tap: micro app ${target.microAppId} is not installed; opening Notifications instead.`
          : `Notification tap: not signed in, so micro app ${target.microAppId} is not opened; opening Notifications instead.`
      );
    }
    if (!opened) openNotifications(notificationId);

    setPendingTap(null);
    // Otherwise a remount of the root layout would replay the launching tap.
    Notifications.clearLastNotificationResponseAsync().catch((error) =>
      console.error("Error clearing the last notification response:", error)
    );
  }, [
    pendingTap,
    isStartupRouteSettled,
    needsSession,
    needsApps,
    isSignedIn,
    apps,
  ]);
};
