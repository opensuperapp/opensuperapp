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
import { NOTIFICATIONS_QUERY_KEY } from "@/constants/Constants";
import {
  ACTION_ERROR_MESSAGES,
  useNotificationAction,
} from "@/hooks/useNotificationAction";
import { apiRequest } from "@/utils/requestHandler";
import React from "react";
import { act, create, ReactTestRenderer } from "react-test-renderer";

jest.mock("@/constants/Constants", () => ({
  BASE_URL: "https://api.example.com",
  NOTIFICATIONS_QUERY_KEY: "notifications",
}));
jest.mock("@/utils/requestHandler", () => ({ apiRequest: jest.fn() }));
const mockInvalidate = jest.fn();
const mockSetQueryData = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    invalidateQueries: mockInvalidate,
    setQueryData: mockSetQueryData,
  }),
}));

const mockApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;

let hook: ReturnType<typeof useNotificationAction>;
let tree: ReactTestRenderer | undefined;

function TestHost({ id }: { id: number }) {
  hook = useNotificationAction(id);
  return null;
}

const mount = async (id = 42) => {
  await act(async () => {
    tree = create(<TestHost id={id} />);
  });
};

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

const stateBody = (status: string) => ({
  actionId: "acknowledge",
  status,
  actedBy: "user-1",
  actedAt: "2026-01-01T00:00:00Z",
  result: status === "done" ? { acknowledgedBy: "a@example.com" } : null,
});

const ok = (status: string) => ({ status: 200, data: stateBody(status) }) as never;

const conflict = () =>
  Object.assign(new Error("HTTP 409"), {
    response: { status: 409, data: stateBody("pending") },
  });

/** A cached notifications list: notification 42 (acknowledge, open) and 43 on two pages. */
const cachedList = () => ({
  pageParams: [0, 20],
  pages: [
    {
      notifications: [
        {
          id: 42,
          title: "Incident",
          message: "m",
          createdAt: "2026-01-01 00:00:00",
          actions: [
            { id: "acknowledge", kind: "server", label: "Ack", state: null },
            { id: "open", kind: "route", label: "Open", state: null },
          ],
        },
      ],
      totalResults: 2,
      startIndex: 0,
      itemsPerPage: 20,
    },
    {
      notifications: [
        {
          id: 43,
          title: "Other",
          message: "m",
          createdAt: "2026-01-01 00:00:00",
          actions: [{ id: "acknowledge", kind: "server", label: "Ack", state: null }],
        },
      ],
      totalResults: 2,
      startIndex: 20,
      itemsPerPage: 20,
    },
  ],
});

/** The list as the last setQueryData call would leave it. */
const cacheAfterWrite = () => {
  expect(mockSetQueryData).toHaveBeenCalledTimes(1);
  const [key, updater] = mockSetQueryData.mock.calls[0];
  expect(key).toEqual([NOTIFICATIONS_QUERY_KEY]);
  return updater(cachedList());
};

beforeEach(() => {
  jest.clearAllMocks();
  mockInvalidate.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
});

describe("useNotificationAction", () => {
  it("POSTs to the action endpoint, then refetches the notifications list", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(mockApiRequest).toHaveBeenCalledWith({
      url: "https://api.example.com/user/notifications/42/actions/acknowledge",
      method: "POST",
    });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
    expect(mockApiRequest.mock.invocationCallOrder[0]).toBeLessThan(
      mockInvalidate.mock.invocationCallOrder[0]
    );
    expect(hook.error).toBeNull();
    expect(hook.inFlightActionId).toBeNull();
  });

  it("encodes the action id", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    await mount(7);

    await act(async () => {
      await hook.perform("a/b c");
    });

    expect(mockApiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.example.com/user/notifications/7/actions/a%2Fb%20c",
      })
    );
  });

  // The answer is in the cache already; the refetch runs in the background.
  it("finishes when the POST answers, without waiting for the refetch", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    mockInvalidate.mockReturnValue(new Promise<void>(() => {}));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(hook.inFlightActionId).toBeNull();
    expect(hook.error).toBeNull();
  });

  it("stays in flight until the POST answers", async () => {
    let answer!: (value: unknown) => void;
    mockApiRequest.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }) as never
    );
    await mount();

    let done!: Promise<void>;
    await act(async () => {
      done = hook.perform("acknowledge");
    });
    expect(hook.inFlightActionId).toBe("acknowledge");

    await act(async () => {
      answer(ok("done"));
      await done;
    });
    expect(hook.inFlightActionId).toBeNull();
  });

  it("200: writes the returned state into the cached notification only", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    const list = cacheAfterWrite();
    expect(list.pageParams).toEqual([0, 20]);
    expect(list.pages[0].notifications[0].actions).toEqual([
      {
        id: "acknowledge",
        kind: "server",
        label: "Ack",
        state: {
          status: "done",
          actedBy: "user-1",
          actedAt: "2026-01-01T00:00:00Z",
          result: { acknowledgedBy: "a@example.com" },
        },
      },
      { id: "open", kind: "route", label: "Open", state: null },
    ]);
    // Same action id on another notification: untouched.
    expect(list.pages[1]).toEqual(cachedList().pages[1]);
  });

  /** cachedList() with notification 42's acknowledge already in `status`. */
  const cachedWith = (status: string) => {
    const list = cachedList();
    list.pages[0].notifications[0].actions[0].state = {
      status,
      actedBy: "user-2",
      actedAt: "2026-01-01T00:01:00Z",
      result: null,
    } as never;
    return list;
  };

  // A late answer is older than a final state a refresh cached meanwhile.
  it.each([
    ["done", "failed", ok("failed")],
    ["expired", "failed", ok("failed")],
    ["done", "pending", conflict()],
    ["expired", "done", ok("done")],
  ])("keeps a cached %s over a later %s answer", async (cached, _answer, response) => {
    if (response instanceof Error) mockApiRequest.mockRejectedValue(response);
    else mockApiRequest.mockResolvedValue(response);
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    const [, updater] = mockSetQueryData.mock.calls[0];
    const before = cachedWith(cached);
    const after = updater(before);
    expect(after.pages[0].notifications[0].actions[0].state).toEqual(
      before.pages[0].notifications[0].actions[0].state
    );
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", "done"],
    ["pending", "done"],
    ["pending", "failed"],
  ])("replaces a cached %s with a %s answer", async (cached, answer) => {
    mockApiRequest.mockResolvedValue(ok(answer));
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    const [, updater] = mockSetQueryData.mock.calls[0];
    expect(updater(cachedWith(cached)).pages[0].notifications[0].actions[0].state.status).toBe(
      answer
    );
  });

  it("leaves an empty cache empty", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    const [, updater] = mockSetQueryData.mock.calls[0];
    expect(updater(undefined)).toBeUndefined();
  });

  it("does not write a body that isn't an action state", async () => {
    mockApiRequest.mockResolvedValue({ status: 200, data: { message: "?" } } as never);
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(mockSetQueryData).not.toHaveBeenCalled();
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
  });

  it("ignores a second tap while one is in flight", async () => {
    let answer!: (value: unknown) => void;
    mockApiRequest.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }) as never
    );
    await mount();

    let first!: Promise<void>;
    await act(async () => {
      first = hook.perform("acknowledge");
    });
    await act(async () => {
      await hook.perform("acknowledge");
    });
    await act(async () => {
      answer(ok("done"));
      await first;
    });

    expect(mockApiRequest).toHaveBeenCalledTimes(1);
  });

  it("409 (another tap in flight): writes the pending state, refetches, shows no error", async () => {
    mockApiRequest.mockRejectedValue(conflict());
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(cacheAfterWrite().pages[0].notifications[0].actions[0].state).toEqual({
      status: "pending",
      actedBy: "user-1",
      actedAt: "2026-01-01T00:00:00Z",
      result: null,
    });
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(hook.error).toBeNull();
  });

  it.each([
    [500, ACTION_ERROR_MESSAGES.server],
    [503, ACTION_ERROR_MESSAGES.server],
    [404, ACTION_ERROR_MESSAGES.notFound],
    [400, ACTION_ERROR_MESSAGES.refused],
  ])("%i: shows an error, refetches, and allows a retry", async (status, message) => {
    mockApiRequest.mockRejectedValueOnce(httpError(status));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(hook.error).toEqual({ actionId: "acknowledge", message });
    expect(hook.inFlightActionId).toBeNull();
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockSetQueryData).not.toHaveBeenCalled();

    mockApiRequest.mockResolvedValueOnce(ok("done"));
    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(hook.error).toBeNull();
  });

  it("network failure: shows the offline error without refetching, and allows a retry", async () => {
    mockApiRequest.mockRejectedValueOnce(new Error("Network Error"));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(hook.error).toEqual({
      actionId: "acknowledge",
      message: ACTION_ERROR_MESSAGES.offline,
    });
    expect(mockInvalidate).not.toHaveBeenCalled();

    mockApiRequest.mockResolvedValueOnce(ok("done"));
    await act(async () => {
      await hook.perform("acknowledge");
    });
    expect(hook.error).toBeNull();
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
  });

  it("no session (apiRequest resolves with nothing): shows the sign-in error", async () => {
    mockApiRequest.mockResolvedValue(undefined);
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(hook.error).toEqual({
      actionId: "acknowledge",
      message: ACTION_ERROR_MESSAGES.signedOut,
    });
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it("401: shows the sign-in error without refetching", async () => {
    mockApiRequest.mockRejectedValue(httpError(401));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(hook.error).toEqual({
      actionId: "acknowledge",
      message: ACTION_ERROR_MESSAGES.signedOut,
    });
    expect(hook.inFlightActionId).toBeNull();
    expect(mockInvalidate).not.toHaveBeenCalled();
    expect(mockSetQueryData).not.toHaveBeenCalled();
  });

  it("a failed refetch keeps the result and shows no error", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockApiRequest.mockResolvedValue(ok("done"));
    mockInvalidate.mockRejectedValue(new Error("refetch failed"));
    await mount(42);

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(cacheAfterWrite().pages[0].notifications[0].actions[0].state.status).toBe("done");
    expect(hook.inFlightActionId).toBeNull();
    expect(hook.error).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("unmounted mid-request: updates the cache and refetches, without touching state", async () => {
    const consoleError = jest.spyOn(console, "error");
    let answer!: (value: unknown) => void;
    mockApiRequest.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }) as never
    );
    await mount(42);

    let done!: Promise<void>;
    await act(async () => {
      done = hook.perform("acknowledge");
    });
    act(() => tree?.unmount());
    tree = undefined;

    await act(async () => {
      answer(ok("done"));
      await expect(done).resolves.toBeUndefined();
    });

    expect(cacheAfterWrite().pages[0].notifications[0].actions[0].state.status).toBe("done");
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: [NOTIFICATIONS_QUERY_KEY] });
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
