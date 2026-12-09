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
import { MIN_LABEL_FONT_SIZE } from "@/components/ActionButton";
import {
  ACTION_MAX_FONT_SIZE_MULTIPLIER,
  actionTestID,
  actionVariant,
  FAILED_FALLBACK_MESSAGE,
  getActionView,
  getRouteActionView,
  NotificationActions,
} from "@/components/notifications/NotificationActions";
import { themes } from "@/constants/brand";
import { ScreenPaths } from "@/constants/ScreenPaths";
import type {
  NotificationAction,
  NotificationActionState,
} from "@/hooks/useNotifications";
import React from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  type AlertButton,
  Platform,
  StyleSheet,
  Text,
} from "react-native";
import { act, create, ReactTestInstance, ReactTestRenderer } from "react-test-renderer";

const mockPerform = jest.fn();
let mockInFlight: string | null = null;
let mockError: { actionId: string; message: string } | null = null;
jest.mock("@/hooks/useNotificationAction", () => ({
  useNotificationAction: () => ({
    perform: mockPerform,
    inFlightActionId: mockInFlight,
    error: mockError,
  }),
}));

const APP_ID = "com.example.microapp.events";
let mockApps: unknown[] = [];
jest.mock("react-redux", () => ({
  useSelector: (select: (state: unknown) => unknown) => select({ apps: { apps: mockApps } }),
}));

const mockRouter = {
  push: jest.fn(),
  canDismiss: jest.fn(() => false),
  dismissAll: jest.fn(),
};
// Light scheme, so colours can be checked against the light theme's tokens.
jest.mock("@/hooks/useColorScheme", () => ({ useColorScheme: () => "light" }));
const colors = themes.light;

jest.mock("expo-router", () => ({
  get router() {
    return mockRouter;
  },
}));

const NOW = Date.parse("2026-12-03T10:00:00Z");
const FUTURE = "2026-12-03T11:00:00Z";
const PAST = "2026-12-03T09:00:00Z";

const acknowledge = (
  state: NotificationActionState | null = null,
  extra: Partial<NotificationAction> = {}
): NotificationAction => ({
  id: "acknowledge",
  kind: "server",
  label: "Acknowledge",
  type: "sre-acknowledge",
  expiresAt: null,
  target: null,
  state,
  ...extra,
});

const state = (
  status: NotificationActionState["status"],
  result: Record<string, unknown> | null = null
): NotificationActionState => ({
  status,
  actedBy: status === "pending" ? null : "00000000-0000-0000-0000-000000000001",
  actedAt: "2026-12-03T10:00:00Z",
  result,
});

const route = (
  target: NotificationAction["target"],
  extra: Partial<NotificationAction> = {}
): NotificationAction => ({
  id: "open",
  kind: "route",
  label: "Open",
  target,
  state: null,
  ...extra,
});

const TITLE = "INC-0001: checkout latency";

let tree: ReactTestRenderer;
const render = (actions: NotificationAction[], id = 42) => {
  act(() => {
    tree = create(<NotificationActions notification={{ id, title: TITLE, actions }} />);
  });
  return tree;
};

const button = (actionId: string, id = 42): ReactTestInstance =>
  tree.root.find(
    (node) =>
      node.props.testID === actionTestID(id, actionId) &&
      node.props.accessibilityRole === "button"
  );
const buttonText = (actionId: string) =>
  button(actionId)
    .findAllByType(Text)
    .map((node) => node.props.children)
    .join("");
const buttonStyle = (actionId: string) => StyleSheet.flatten(button(actionId).props.style);
const label = (actionId: string) => button(actionId).findByType(Text);
const labelColor = (actionId: string) => StyleSheet.flatten(label(actionId).props.style).color;
const errorText = (actionId: string, id = 42) =>
  tree.root
    .findAll((node) => node.props.testID === `${actionTestID(id, actionId)}-error` && node.type === Text)
    .map((node) => node.props.children)
    .join("");

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW });
  mockInFlight = null;
  mockError = null;
  mockApps = [];
});

afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks(); // Alert spies and Platform.OS
});

describe("getActionView", () => {
  it("state null: enabled, with the action's label", () => {
    expect(getActionView(acknowledge(), { now: NOW })).toEqual({
      phase: "idle",
      label: "Acknowledge",
      disabled: false,
      busy: false,
      errorText: undefined,
    });
  });

  it("pending: disabled and busy", () => {
    expect(getActionView(acknowledge(state("pending")), { now: NOW })).toMatchObject({
      phase: "pending",
      disabled: true,
      busy: true,
    });
  });

  it("a tap in flight reads as pending, whatever the last state", () => {
    expect(getActionView(acknowledge(state("failed")), { inFlight: true, now: NOW })).toMatchObject({
      phase: "pending",
      disabled: true,
    });
  });

  it("done (sre-acknowledge): names who acknowledged", () => {
    const view = getActionView(
      acknowledge(state("done", { acknowledgedBy: "alice@example.com", incidentState: "acknowledged" })),
      { now: NOW }
    );
    expect(view).toMatchObject({
      phase: "done",
      label: "Acknowledged by alice@example.com",
      disabled: true,
    });
  });

  it("done (sre-acknowledge) without acknowledgedBy: Acknowledged", () => {
    expect(getActionView(acknowledge(state("done")), { now: NOW }).label).toBe("Acknowledged");
  });

  it("done with a message: the backend's words, whatever the type", () => {
    for (const type of ["sre-acknowledge", "csm-assign"]) {
      const view = getActionView(
        acknowledge(state("done", { message: "Assigned to alice@example.com", acknowledgedBy: "bob@example.com" }), { type }),
        { now: NOW }
      );
      expect(view).toMatchObject({ phase: "done", label: "Assigned to alice@example.com", disabled: true });
    }
  });

  it.each([["blank", "  "], ["not a string", 42]])(
    "done with a %s message: falls back to the old text",
    (_, message) => {
      const view = getActionView(acknowledge(state("done", { message, acknowledgedBy: "alice@example.com" })), { now: NOW });
      expect(view.label).toBe("Acknowledged by alice@example.com");
    }
  );

  it("done (another type): Done", () => {
    const view = getActionView(acknowledge(state("done"), { type: "other-type" }), { now: NOW });
    expect(view).toMatchObject({ phase: "done", label: "Done", disabled: true });
  });

  it("done outranks a past expiresAt", () => {
    const action = acknowledge(state("done", { acknowledgedBy: "alice@example.com" }), { expiresAt: PAST });
    expect(getActionView(action, { now: NOW }).phase).toBe("done");
  });

  it("failed: the server's error, enabled to retry", () => {
    expect(getActionView(acknowledge(state("failed", { error: "incident API unavailable" })), { now: NOW })).toEqual({
      phase: "failed",
      label: "Acknowledge",
      disabled: false,
      busy: false,
      errorText: "incident API unavailable",
    });
  });

  it("failed without an error message: a fallback", () => {
    expect(getActionView(acknowledge(state("failed")), { now: NOW }).errorText).toBe(FAILED_FALLBACK_MESSAGE);
  });

  it("expired: disabled, Expired", () => {
    expect(getActionView(acknowledge(state("expired")), { now: NOW })).toMatchObject({
      phase: "expired",
      label: "Expired",
      disabled: true,
    });
  });

  it("state null and expiresAt past: Expired", () => {
    expect(getActionView(acknowledge(null, { expiresAt: PAST }), { now: NOW }).phase).toBe("expired");
  });

  it("state null and expiresAt ahead: enabled", () => {
    expect(getActionView(acknowledge(null, { expiresAt: FUTURE }), { now: NOW }).phase).toBe("idle");
  });

  // Matches the backend's isExpired, which treats an expiry it can't parse as passed.
  it.each(["soon", ""])("an unparseable expiresAt (%p) counts as expired", (expiresAt) => {
    expect(getActionView(acknowledge(null, { expiresAt }), { now: NOW }).phase).toBe("expired");
  });

  // The backend records a retry after expiry as expired without running the handler.
  it.each([PAST, "soon"])("failed with expiresAt %p passed: Expired, no retry", (expiresAt) => {
    const action = acknowledge(state("failed", { error: "incident API unavailable" }), { expiresAt });
    expect(getActionView(action, { localError: "offline", now: NOW })).toEqual({
      phase: "expired",
      label: "Expired",
      disabled: true,
      busy: false,
    });
  });

  it("failed with expiresAt ahead: still enabled to retry", () => {
    expect(getActionView(acknowledge(state("failed"), { expiresAt: FUTURE }), { now: NOW }).phase).toBe("failed");
  });

  it("pending outranks a past expiresAt", () => {
    expect(getActionView(acknowledge(state("pending"), { expiresAt: PAST }), { now: NOW }).phase).toBe("pending");
  });

  it("a local error shows under an enabled button", () => {
    expect(getActionView(acknowledge(), { localError: "offline", now: NOW })).toMatchObject({
      phase: "idle",
      disabled: false,
      errorText: "offline",
    });
  });
});

describe("NotificationActions", () => {
  it("state null: an enabled Acknowledge button that POSTs on press", () => {
    render([acknowledge()]);

    expect(buttonText("acknowledge")).toBe("Acknowledge");
    expect(button("acknowledge").props.accessibilityLabel).toBe("Acknowledge");
    expect(button("acknowledge").props.accessibilityState).toEqual({ disabled: false, busy: false });

    act(() => {
      button("acknowledge").props.onPress();
    });
    expect(mockPerform).toHaveBeenCalledWith("acknowledge");
  });

  it("pending: disabled with a spinner", () => {
    render([acknowledge(state("pending"))]);

    expect(button("acknowledge").props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(button("acknowledge").props.disabled).toBe(true);
    expect(button("acknowledge").findAllByType(ActivityIndicator)).toHaveLength(1);
  });

  it("in flight locally: disabled with a spinner", () => {
    mockInFlight = "acknowledge";
    render([acknowledge()]);

    expect(button("acknowledge").props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(button("acknowledge").props.disabled).toBe(true);
    expect(button("acknowledge").findAllByType(ActivityIndicator)).toHaveLength(1);
  });

  it("done: disabled, Acknowledged by …", () => {
    render([acknowledge(state("done", { acknowledgedBy: "alice@example.com", incidentState: "acknowledged" }))]);

    expect(buttonText("acknowledge")).toBe("Acknowledged by alice@example.com");
    // The visible copy stays the status; the label also names the action.
    expect(button("acknowledge").props.accessibilityLabel).toBe(
      "Acknowledge, Acknowledged by alice@example.com"
    );
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(true);
    expect(button("acknowledge").props.disabled).toBe(true);
  });

  it("failed: shows the error and stays enabled to retry", () => {
    render([acknowledge(state("failed", { error: "incident API unavailable" }))]);

    expect(errorText("acknowledge")).toBe("incident API unavailable");
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(false);
    act(() => {
      button("acknowledge").props.onPress();
    });
    expect(mockPerform).toHaveBeenCalledWith("acknowledge");
  });

  it("a network error from the last tap: shown, button enabled", () => {
    mockError = { actionId: "acknowledge", message: "Couldn't reach the server." };
    render([acknowledge()]);

    expect(errorText("acknowledge")).toBe("Couldn't reach the server.");
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(false);
  });

  it.each([
    ["state expired", acknowledge(state("expired"))],
    ["expiresAt in the past", acknowledge(null, { expiresAt: PAST })],
    ["failed, expiresAt in the past", acknowledge(state("failed", { error: "incident API unavailable" }), { expiresAt: PAST })],
  ])("%s: disabled, Expired", (_, action) => {
    render([action]);

    expect(buttonText("acknowledge")).toBe("Expired");
    expect(button("acknowledge").props.accessibilityLabel).toBe("Acknowledge, Expired");
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(true);
    expect(button("acknowledge").props.disabled).toBe(true);
    expect(errorText("acknowledge")).toBe("");
  });

  it("an idle or failed button's accessibility label is just the action", () => {
    render([acknowledge(state("failed"))]);

    expect(button("acknowledge").props.accessibilityLabel).toBe("Acknowledge");
  });

  it("labels follow the system text size, capped", () => {
    render([acknowledge()]);

    expect(label("acknowledge").props.allowFontScaling).toBe(true);
    expect(label("acknowledge").props.maxFontSizeMultiplier).toBe(ACTION_MAX_FONT_SIZE_MULTIPLIER);
  });

  it("the touch target reaches past the pill vertically", () => {
    render([acknowledge()]);

    expect(button("acknowledge").props.hitSlop).toEqual({ top: 6, bottom: 6 });
  });

  describe("error announcements", () => {
    let announce: jest.SpyInstance;
    const rerender = (actions: NotificationAction[]) =>
      act(() => {
        tree.update(<NotificationActions notification={{ id: 42, title: TITLE, actions }} />);
      });

    beforeEach(() => {
      jest.replaceProperty(Platform, "OS", "ios");
      announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    });

    it("the error text is a polite live region (Android)", () => {
      render([acknowledge(state("failed", { error: "incident API unavailable" }))]);

      const text = tree.root.find(
        (node) => node.props.testID === `${actionTestID(42, "acknowledge")}-error` && node.type === Text
      );
      expect(text.props.accessibilityLiveRegion).toBe("polite");
    });

    it("iOS: announces an error once when it appears, again only when it changes", () => {
      render([acknowledge()]);
      expect(announce).not.toHaveBeenCalled();

      rerender([acknowledge(state("failed", { error: "incident API unavailable" }))]);
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith("incident API unavailable");

      rerender([acknowledge(state("failed", { error: "incident API unavailable" }))]);
      expect(announce).toHaveBeenCalledTimes(1);

      rerender([acknowledge(state("failed", { error: "still unavailable" }))]);
      expect(announce).toHaveBeenCalledTimes(2);
      expect(announce).toHaveBeenLastCalledWith("still unavailable");
    });

    it("iOS: announces an error present on first render", () => {
      render([acknowledge(state("failed", { error: "incident API unavailable" }))]);

      expect(announce).toHaveBeenCalledWith("incident API unavailable");
    });

    it("iOS: the same error coming back after it cleared is announced again", () => {
      render([acknowledge(state("failed", { error: "incident API unavailable" }))]);
      rerender([acknowledge(state("pending"))]);
      rerender([acknowledge(state("failed", { error: "incident API unavailable" }))]);

      expect(announce).toHaveBeenCalledTimes(2);
    });

    it("Android: relies on the live region, no explicit announcement", () => {
      jest.replaceProperty(Platform, "OS", "android");
      render([acknowledge(state("failed", { error: "incident API unavailable" }))]);

      expect(announce).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["an unknown kind", [acknowledge(null, { kind: "webhook" })]],
    ["a route action without a micro app", [route(null)]],
    ["no actions", []],
  ])("renders nothing for %s", (_, actions) => {
    render(actions);

    expect(tree.toJSON()).toBeNull();
  });

  it.each([
    ["a type this build has never seen", { type: "csm-assign" }],
    ["no type", { type: null }],
  ])("shows a server action with %s: the type is the backend's", (_, overrides) => {
    render([acknowledge(null, { ...overrides, label: "Assign to me" })]);

    expect(buttonText("acknowledge")).toBe("Assign to me");
  });

  it("hides only the unknown action next to a known one", () => {
    render([acknowledge(), { ...acknowledge(null, { kind: "webhook" }), id: "other" }]);

    expect(buttonText("acknowledge")).toBe("Acknowledge");
    expect(
      tree.root.findAll((node) => node.props.testID === actionTestID(42, "other"))
    ).toHaveLength(0);
  });

  describe("route actions", () => {
    const events = {
      appId: APP_ID,
      name: "Events",
      status: "downloaded",
      webViewUri: "events/index.html",
      clientId: "events-client",
      exchangedToken: "test-exchanged-token",
      exchangedIdToken: "test-exchanged-id-token",
      displayMode: "default",
    };

    it("opens the micro app with its launch data", () => {
      mockApps = [events];
      render([route({ microAppId: APP_ID, launchData: '{"eventId":"e1"}' })]);

      act(() => {
        button("open").props.onPress();
      });

      expect(mockPerform).not.toHaveBeenCalled();
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: ScreenPaths.MICRO_APP,
        params: expect.objectContaining({ appId: APP_ID, launchData: '{"eventId":"e1"}' }),
      });
    });

    it("stringifies launch data sent as an object", () => {
      mockApps = [events];
      render([route({ microAppId: APP_ID, launchData: { eventId: "e1" } as unknown as string })]);

      act(() => {
        button("open").props.onPress();
      });

      expect(mockRouter.push.mock.calls[0][0].params.launchData).toBe('{"eventId":"e1"}');
    });

    it("says so when the micro app is not installed", () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      render([route({ microAppId: APP_ID })]);

      act(() => {
        button("open").props.onPress();
      });

      expect(mockRouter.push).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledWith("App not available", expect.any(String));
    });

    // Route actions never reach the backend, so the app is what holds them to expiresAt.
    it.each([PAST, "soon"])("expiresAt %p passed: disabled, Expired", (expiresAt) => {
      mockApps = [events];
      render([route({ microAppId: APP_ID }, { expiresAt })]);

      expect(buttonText("open")).toBe("Expired");
      expect(button("open").props.accessibilityLabel).toBe("Open, Expired");
      expect(button("open").props.disabled).toBe(true);
    });

    it("expiresAt ahead: enabled and opens the micro app", () => {
      mockApps = [events];
      render([route({ microAppId: APP_ID }, { expiresAt: FUTURE })]);

      expect(buttonText("open")).toBe("Open");
      expect(button("open").props.disabled).toBe(false);
      act(() => {
        button("open").props.onPress();
      });
      expect(mockRouter.push).toHaveBeenCalledTimes(1);
    });

    it("getRouteActionView: idle without an expiry, expired past it", () => {
      expect(getRouteActionView(route({ microAppId: APP_ID }), NOW)).toEqual({
        phase: "idle",
        label: "Open",
        disabled: false,
        busy: false,
      });
      expect(getRouteActionView(route({ microAppId: APP_ID }, { expiresAt: PAST }), NOW).phase).toBe("expired");
    });
  });

  describe("styles", () => {
    it.each([
      [undefined, "secondary"],
      [null, "secondary"],
      ["primary", "primary"],
      ["secondary", "secondary"],
      ["destructive", "destructive"],
      ["plain", "plain"],
      ["neon", "secondary"],
    ])("style %p renders as %s", (style, variant) => {
      expect(actionVariant(acknowledge(null, { style }))).toBe(variant);
    });

    it("primary: filled with the accent, primary text", () => {
      render([acknowledge(null, { style: "primary" })]);

      expect(buttonStyle("acknowledge").backgroundColor).toBe(colors.primaryFill);
      expect(labelColor("acknowledge")).toBe(colors.primaryText);
    });

    it.each([undefined, "secondary", "neon"])("%p: today's tinted look", (style) => {
      render([acknowledge(null, { style })]);

      expect(buttonStyle("acknowledge").backgroundColor).toBe(`${colors.cobalt}26`);
      expect(labelColor("acknowledge")).toBe(colors.cobalt);
    });

    it("destructive: tinted with the theme's danger colour", () => {
      render([acknowledge(null, { style: "destructive" })]);

      expect(buttonStyle("acknowledge").backgroundColor).toBe(`${colors.error}26`);
      expect(labelColor("acknowledge")).toBe(colors.error);
    });

    it("plain: text only, no fill", () => {
      render([acknowledge(null, { style: "plain" })]);

      expect(buttonStyle("acknowledge").backgroundColor).toBe("transparent");
      expect(labelColor("acknowledge")).toBe(colors.cobalt);
    });

    it("done primary: drops the fill and reads in secondary text", () => {
      render([acknowledge(state("done", { acknowledgedBy: "alice@example.com" }), { style: "primary" })]);

      expect(buttonStyle("acknowledge").backgroundColor).toBe(`${colors.text2}26`);
      expect(labelColor("acknowledge")).toBe(colors.text2);
    });

    // text2 already reads as inert; the disabled opacity on top would drop contrast to ~2.3:1.
    it.each([
      ["done", acknowledge(state("done", { acknowledgedBy: "alice@example.com" }))],
      ["expired", acknowledge(state("expired"))],
      ["done, another action in flight", acknowledge(state("done"))],
    ])("%s: text2 at full opacity, not dimmed twice", (name, action) => {
      if (name.includes("in flight")) mockInFlight = "other";
      render([action]);

      expect(button("acknowledge").props.disabled).toBe(true);
      expect(labelColor("acknowledge")).toBe(colors.text2);
      expect(buttonStyle("acknowledge").opacity).toBeUndefined();
    });

    it("pending: still dimmed", () => {
      render([acknowledge(state("pending"))]);

      expect(buttonStyle("acknowledge").opacity).toBe(0.6);
    });

    it("plain keeps its own minWidth over the fixed-size one", () => {
      render([acknowledge(null, { style: "plain" })]);

      expect(buttonStyle("acknowledge").minWidth).toBe(0);
    });

    it("other styles keep the fixed-size minWidth", () => {
      render([acknowledge(null, { style: "primary" })]);

      expect(buttonStyle("acknowledge").minWidth).toBe(84);
    });

    it("disabled (another action in flight): dimmed, not hidden", () => {
      mockInFlight = "other";
      render([acknowledge(null, { style: "destructive" })]);

      expect(button("acknowledge").props.accessibilityState.disabled).toBe(true);
      expect(button("acknowledge").props.disabled).toBe(true);
      expect(buttonStyle("acknowledge").opacity).toBe(0.6);
      expect(labelColor("acknowledge")).toBe(colors.error);
    });
  });

  describe("confirm", () => {
    let alert: jest.SpyInstance;
    const dialogButtons = (): AlertButton[] => alert.mock.calls[0][2];
    const press = (text: string) => {
      const target = dialogButtons().find((b) => b.text === text);
      expect(target).toBeDefined();
      act(() => {
        target!.onPress?.();
      });
    };

    beforeEach(() => {
      alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    });

    it.each([undefined, null, "none"])("confirm %p: acts on tap, no dialog", (confirm) => {
      render([acknowledge(null, { confirm })]);

      act(() => button("acknowledge").props.onPress());

      expect(alert).not.toHaveBeenCalled();
      expect(mockPerform).toHaveBeenCalledWith("acknowledge");
    });

    it("tap: asks first, with the label and the notification title", () => {
      render([acknowledge(null, { confirm: "tap" })]);

      act(() => button("acknowledge").props.onPress());

      expect(mockPerform).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledWith("Acknowledge?", TITLE, [
        { text: "Cancel", style: "cancel" },
        { text: "Acknowledge", style: "default", onPress: expect.any(Function) },
      ], { cancelable: true });
    });

    it("tap: the dialog can be dismissed (Android back button / outside tap) without a POST", () => {
      render([acknowledge(null, { confirm: "tap" })]);

      act(() => button("acknowledge").props.onPress());

      expect(alert.mock.calls[0][3]).toEqual({ cancelable: true });
      expect(mockPerform).not.toHaveBeenCalled();
    });

    it("tap, confirmed: POSTs", () => {
      render([acknowledge(null, { confirm: "tap" })]);

      act(() => button("acknowledge").props.onPress());
      press("Acknowledge");

      expect(mockPerform).toHaveBeenCalledTimes(1);
      expect(mockPerform).toHaveBeenCalledWith("acknowledge");
    });

    it("tap, cancelled: no POST", () => {
      render([acknowledge(null, { confirm: "tap" })]);

      act(() => button("acknowledge").props.onPress());
      press("Cancel");

      expect(mockPerform).not.toHaveBeenCalled();
    });

    it("tap on a destructive action: the confirm button is destructive", () => {
      render([acknowledge(null, { confirm: "tap", style: "destructive" })]);

      act(() => button("acknowledge").props.onPress());

      expect(dialogButtons()[1].style).toBe("destructive");
    });

    it("tap on a route action: opens the micro app only once confirmed", () => {
      mockApps = [{ appId: APP_ID, name: "Events", status: "downloaded", webViewUri: "events/index.html", displayMode: "default" }];
      render([{ ...route({ microAppId: APP_ID }), confirm: "tap" }]);

      act(() => button("open").props.onPress());
      expect(alert).toHaveBeenCalledWith("Open?", TITLE, expect.any(Array), { cancelable: true });
      expect(mockRouter.push).not.toHaveBeenCalled();

      press("Open");
      expect(mockRouter.push).toHaveBeenCalledTimes(1);
      expect(mockPerform).not.toHaveBeenCalled();
    });

    it.each(["auth", "face-id"])("confirm %p: the action is hidden", (confirm) => {
      render([acknowledge(null, { confirm })]);

      expect(tree.toJSON()).toBeNull();
    });

    it("hides only the action whose confirmation can't be given", () => {
      render([acknowledge(null, { confirm: "tap" }), { ...route({ microAppId: APP_ID }), confirm: "auth" }]);

      expect(buttonText("acknowledge")).toBe("Acknowledge");
      expect(tree.root.findAll((node) => node.props.testID === actionTestID(42, "open"))).toHaveLength(0);
    });
  });

  describe("long labels", () => {
    const LONG = "Acknowledged by a.very.long.name.for.an.on-call.engineer@example.com";
    const renderLong = () =>
      render([acknowledge(state("done", { acknowledgedBy: LONG.replace("Acknowledged by ", "") }))]);

    it("iOS: wraps to two lines and may shrink, never below the floor", () => {
      jest.replaceProperty(Platform, "OS", "ios");
      renderLong();

      const text = label("acknowledge");
      expect(text.props.children).toBe(LONG);
      expect(text.props.numberOfLines).toBe(2);
      expect(text.props.adjustsFontSizeToFit).toBe(true);
      const fontSize = StyleSheet.flatten(text.props.style).fontSize as number;
      expect(fontSize * text.props.minimumFontScale).toBeGreaterThanOrEqual(MIN_LABEL_FONT_SIZE);
      expect(button("acknowledge").props.accessibilityLabel).toBe(`Acknowledge, ${LONG}`);
    });

    it("Android: wraps to three lines and never shrinks (no font floor there)", () => {
      jest.replaceProperty(Platform, "OS", "android");
      renderLong();

      const text = label("acknowledge");
      expect(text.props.children).toBe(LONG);
      expect(text.props.numberOfLines).toBe(3);
      expect(text.props.adjustsFontSizeToFit).toBe(false);
      expect(text.props.minimumFontScale).toBeUndefined();
      expect(StyleSheet.flatten(text.props.style).fontSize).toBeGreaterThanOrEqual(MIN_LABEL_FONT_SIZE);
      expect(button("acknowledge").props.accessibilityLabel).toBe(`Acknowledge, ${LONG}`);
    });

    it("the pill grows with the label instead of clipping it", () => {
      renderLong();

      const style = buttonStyle("acknowledge");
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBe(36);
      expect(style.maxWidth).toBe("100%");
    });
  });
  describe("button row", () => {
    const row = () =>
      tree.root.find(
        (node) => node.props.testID === "notification-action-row" && node.props.horizontal
      );
    const layOut = (box: number, content: number) =>
      act(() => {
        row().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: box, height: 36 } } });
        row().props.onContentSizeChange(content, 36);
      });

    it("does not scroll before it is measured", () => {
      render([acknowledge(null), route({ microAppId: APP_ID })]);

      expect(row().props.scrollEnabled).toBe(false);
      expect(row().props.showsHorizontalScrollIndicator).toBe(false);
    });

    it("does not scroll when the buttons fit", () => {
      render([acknowledge(null), route({ microAppId: APP_ID })]);
      layOut(300, 300);

      expect(row().props.scrollEnabled).toBe(false);
      expect(row().props.bounces).toBe(false);
    });

    it("ignores sub-point rounding", () => {
      render([acknowledge(null), route({ microAppId: APP_ID })]);
      layOut(300, 300.4);

      expect(row().props.scrollEnabled).toBe(false);
    });

    it("scrolls sideways only when the buttons are wider than the cell", () => {
      render([acknowledge(null), route({ microAppId: APP_ID })]);
      layOut(300, 420);

      expect(row().props.scrollEnabled).toBe(true);
      expect(row().props.showsHorizontalScrollIndicator).toBe(true);
      expect(row().props.bounces).toBe(true);
    });

    it("stops scrolling once the buttons fit again", () => {
      render([acknowledge(null), route({ microAppId: APP_ID })]);
      layOut(300, 420);
      layOut(300, 200);

      expect(row().props.scrollEnabled).toBe(false);
    });
  });
});
