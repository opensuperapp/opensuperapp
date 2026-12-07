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
  NotificationActionStatus,
  NotificationResponse,
  PENDING_ACTION_REFETCH_MS,
  useNotifications,
} from "@/hooks/useNotifications";
import { apiRequest } from "@/utils/requestHandler";
import { InfiniteData, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { act, create, ReactTestRenderer } from "react-test-renderer";

jest.mock("@/constants/Constants", () => ({
  BASE_URL: "https://api.example.com",
  NOTIFICATIONS_QUERY_KEY: "notifications",
}));
jest.mock("@/utils/requestHandler", () => ({ apiRequest: jest.fn() }));
jest.mock("@/context/NotificationsContext", () => ({
  useNotificationsContext: () => ({ lastOpenedAt: null, markAsRead: jest.fn() }),
}));
jest.mock("@/context/slices/authSlice", () => ({ selectIsSignedIn: jest.fn() }));
jest.mock("react-redux", () => ({ useSelector: () => true }));
let mockIsFocused = true;
jest.mock("expo-router/react-navigation", () => ({
  useIsFocused: () => mockIsFocused,
}));

const mockApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;

let tree: ReactTestRenderer | undefined;
let queryClient: QueryClient;

function TestHost() {
  useNotifications();
  return null;
}

const page = (status: NotificationActionStatus | null) =>
  ({
    status: 200,
    data: {
      notifications: [
        {
          id: 42,
          title: "Incident",
          message: "m",
          createdAt: "2026-01-01 00:00:00",
          actions: [
            {
              id: "acknowledge",
              kind: "server",
              label: "Ack",
              state: status && {
                status,
                actedBy: "user-1",
                actedAt: "2026-01-01T00:00:00Z",
                result: null,
              },
            },
          ],
        },
      ],
      totalResults: 1,
      startIndex: 0,
      itemsPerPage: 20,
    },
  }) as never;

const render = () => (
  <QueryClientProvider client={queryClient}>
    <TestHost />
  </QueryClientProvider>
);

/** Runs what is due now: the query's fetch and its batched notifications. */
const settle = async () => {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
  }
};

const mount = async () => {
  await act(async () => {
    tree = create(render());
  });
  await settle();
};

/** Moves the clock one poll interval on and lets the refetch settle. */
const tick = async () => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(PENDING_ACTION_REFETCH_MS);
  });
  await settle();
};

/**
 * The acknowledge action's status in the cached list, which the polling reads and
 * writes. (The test renderer doesn't re-render on the query's background updates.)
 */
const actionStatus = () =>
  queryClient.getQueryData<InfiniteData<NotificationResponse | undefined>>(["notifications"])
    ?.pages[0]?.notifications[0]?.actions?.[0]?.state?.status ?? null;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockIsFocused = true;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  queryClient.clear();
  jest.useRealTimers();
});

describe("useNotifications", () => {
  it("refetches while an action is pending, and stops once it settles", async () => {
    mockApiRequest
      .mockResolvedValueOnce(page("pending"))
      .mockResolvedValueOnce(page("pending"))
      .mockResolvedValueOnce(page("done"));
    await mount();
    expect(actionStatus()).toBe("pending");
    expect(mockApiRequest).toHaveBeenCalledTimes(1);

    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(actionStatus()).toBe("pending");

    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(3);
    expect(actionStatus()).toBe("done");

    await tick();
    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(3);
  });

  it.each(["done", "failed", "expired", null] as const)(
    "does not poll when nothing is pending (%s)",
    async (status) => {
      mockApiRequest.mockResolvedValue(page(status));
      await mount();

      await tick();
      await tick();
      expect(mockApiRequest).toHaveBeenCalledTimes(1);
    }
  );

  it("starts polling when a pending state is written into the cache", async () => {
    mockApiRequest.mockResolvedValueOnce(page(null)).mockResolvedValue(page("done"));
    await mount();

    await act(async () => {
      queryClient.setQueryData(["notifications"], {
        pages: [(page("pending") as unknown as { data: unknown }).data],
        pageParams: [0],
      });
    });
    await settle();
    expect(actionStatus()).toBe("pending");

    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(actionStatus()).toBe("done");
  });

  it("does not poll while the screen is out of focus, and resumes on focus", async () => {
    mockIsFocused = false;
    mockApiRequest.mockResolvedValue(page("pending"));
    await mount();

    await tick();
    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(1);

    mockIsFocused = true;
    await act(async () => {
      tree?.update(render());
    });
    await settle();
    await tick();
    expect(mockApiRequest).toHaveBeenCalledTimes(2);
  });
});
