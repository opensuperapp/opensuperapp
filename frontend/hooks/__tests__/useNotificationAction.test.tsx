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
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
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

const ok = (status: string) =>
  ({ status: 200, data: { actionId: "acknowledge", status } }) as never;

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

  // Nothing is marked done locally: until the refetch lands, the action is in flight.
  it("stays in flight until the refetch has finished", async () => {
    mockApiRequest.mockResolvedValue(ok("done"));
    let finishRefetch!: () => void;
    mockInvalidate.mockReturnValue(
      new Promise<void>((resolve) => {
        finishRefetch = resolve;
      })
    );
    await mount();

    let done!: Promise<void>;
    await act(async () => {
      done = hook.perform("acknowledge");
    });
    expect(hook.inFlightActionId).toBe("acknowledge");

    await act(async () => {
      finishRefetch();
      await done;
    });
    expect(hook.inFlightActionId).toBeNull();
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

  it("409 (another tap in flight): refetches and shows no error", async () => {
    mockApiRequest.mockRejectedValue(httpError(409));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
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

  it("a failed refetch does not throw out of perform", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    mockApiRequest.mockResolvedValue(ok("done"));
    mockInvalidate.mockRejectedValue(new Error("refetch failed"));
    await mount();

    await act(async () => {
      await hook.perform("acknowledge");
    });

    expect(hook.inFlightActionId).toBeNull();
    expect(hook.error).toBeNull();
  });
});
