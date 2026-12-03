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
import {
  actionTestID,
  FAILED_FALLBACK_MESSAGE,
  getActionView,
  NotificationActions,
} from "@/components/notifications/NotificationActions";
import { ScreenPaths } from "@/constants/ScreenPaths";
import type {
  NotificationAction,
  NotificationActionState,
} from "@/hooks/useNotifications";
import React from "react";
import { ActivityIndicator, Alert, Text } from "react-native";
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

const route = (target: NotificationAction["target"]): NotificationAction => ({
  id: "open",
  kind: "route",
  label: "Open",
  target,
  state: null,
});

let tree: ReactTestRenderer;
const render = (actions: NotificationAction[], id = 42) => {
  act(() => {
    tree = create(<NotificationActions notification={{ id, actions }} />);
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

  it("an unparseable expiresAt does not expire the action", () => {
    expect(getActionView(acknowledge(null, { expiresAt: "soon" }), { now: NOW }).phase).toBe("idle");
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
    expect(button("acknowledge").findAllByType(ActivityIndicator)).toHaveLength(1);
  });

  it("in flight locally: disabled with a spinner", () => {
    mockInFlight = "acknowledge";
    render([acknowledge()]);

    expect(button("acknowledge").props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(button("acknowledge").findAllByType(ActivityIndicator)).toHaveLength(1);
  });

  it("done: disabled, Acknowledged by …", () => {
    render([acknowledge(state("done", { acknowledgedBy: "alice@example.com", incidentState: "acknowledged" }))]);

    expect(buttonText("acknowledge")).toBe("Acknowledged by alice@example.com");
    expect(button("acknowledge").props.accessibilityLabel).toBe("Acknowledged by alice@example.com");
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(true);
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
  ])("%s: disabled, Expired", (_, action) => {
    render([action]);

    expect(buttonText("acknowledge")).toBe("Expired");
    expect(button("acknowledge").props.accessibilityState.disabled).toBe(true);
  });

  it.each([
    ["an unknown server type", [acknowledge(null, { type: "launch-missiles" })]],
    ["a server action with no type", [acknowledge(null, { type: null })]],
    ["an unknown kind", [acknowledge(null, { kind: "webhook" })]],
    ["a route action without a micro app", [route(null)]],
    ["no actions", []],
  ])("renders nothing for %s", (_, actions) => {
    render(actions);

    expect(tree.toJSON()).toBeNull();
  });

  it("hides only the unknown action next to a known one", () => {
    render([acknowledge(), { ...acknowledge(null, { type: "launch-missiles" }), id: "other" }]);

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
  });
});
