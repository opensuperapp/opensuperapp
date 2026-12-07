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
import { NotificationItem } from "@/components/notifications/NotificationItem";
import type { Notification } from "@/hooks/useNotifications";
import React from "react";
import { FlatList } from "react-native";
import { act, create, ReactTestRenderer } from "react-test-renderer";
import Notifications from "../notifications";

// Mirrors the screen's constants, which a route file does not export.
const FOCUS_HIGHLIGHT_MS = 2500;
const MAX_SCROLL_RETRIES = 2;
const MAX_FOCUS_PAGES = 5;

// The route's params; the screen's own navigation.setParams writes them and
// re-renders the screen, as expo-router does for the route it belongs to.
let mockParams: { notificationId?: string } = {};
const mockRerenders = new Set<() => void>();
const mockSetParams = jest.fn((params: { notificationId?: string }) => {
  mockParams = { ...mockParams, ...params };
  mockRerenders.forEach((rerender) => rerender());
});
const mockNavigation = { setParams: mockSetParams };
const mockGlobalSetParams = jest.fn();
jest.mock("expo-router", () => {
  const { useReducer, useEffect } = jest.requireActual("react");
  return {
    router: {
      navigate: jest.fn(),
      setParams: (...args: unknown[]) => mockGlobalSetParams(...args),
    },
    useFocusEffect: jest.fn(),
    useNavigation: () => mockNavigation,
    useLocalSearchParams: () => {
      const [, rerender] = useReducer((n: number) => n + 1, 0);
      useEffect(() => {
        mockRerenders.add(rerender);
        return () => {
          mockRerenders.delete(rerender);
        };
      }, []);
      return mockParams;
    },
  };
});

let mockIsFocused = true;
jest.mock("expo-router/react-navigation", () => ({
  useIsFocused: () => mockIsFocused,
}));

// The server list as useNotifications returns it. refresh and loadMore are new
// functions on every render, as the real hook's are.
let mockServerNotifications: Notification[] = [];
let mockHasMore = false;
let mockIsFetchingNextPage = false;
const mockRefresh = jest.fn(async () => {});
const mockLoadMore = jest.fn();
jest.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({
    notifications: mockServerNotifications,
    isLoading: false,
    refresh: () => mockRefresh(),
    loadMore: () => mockLoadMore(),
    hasMore: mockHasMore,
    isRefetching: false,
    isFetchingNextPage: mockIsFetchingNextPage,
    lastOpenedAt: null,
    markAsRead: jest.fn(),
  }),
}));
const mockLocalNotifications: unknown[] = [];
jest.mock("@/hooks/useLocalNotifications", () => ({
  useLocalNotifications: () => ({ localNotifications: mockLocalNotifications }),
}));
jest.mock("@/hooks/useLeaveWhenSessionEnds", () => ({
  useLeaveWhenSessionEnds: jest.fn(),
}));
jest.mock("@/components/notifications/NotificationItem", () => ({
  NotificationItem: () => null,
}));
jest.mock("@/components/notifications/NotificationsFooter", () => ({
  NotificationsFooter: () => null,
}));
jest.mock("@/components/apps/EmptyState", () => () => null);

const note = (id: number, minute: number): Notification => ({
  id,
  title: `Notification ${id}`,
  message: "Message",
  createdAt: `2026-01-01 10:${String(minute).padStart(2, "0")}:00`,
});
const LIST = [note(41, 3), note(42, 2), note(43, 1)];

// Re-renders the screen with the hook's current mock state, as a query update does.
const mockHookUpdate = () => mockRerenders.forEach((rerender) => rerender());
// Serves pages after the first, the way the real hook's fetchNextPage does: in
// flight for PAGE_FETCH_MS, then the page appended (or the fetch failed) and hasMore
// updated.
const PAGE_FETCH_MS = 50;
const servePages = (pages: Notification[][], { fail = false } = {}) => {
  let served = 0;
  mockLoadMore.mockImplementation(() => {
    if (!mockHasMore || mockIsFetchingNextPage) return;
    mockIsFetchingNextPage = true;
    setTimeout(mockHookUpdate, 0);
    setTimeout(() => {
      mockIsFetchingNextPage = false;
      if (!fail) {
        mockServerNotifications = [
          ...mockServerNotifications,
          ...(pages[served] ?? []),
        ];
        served += 1;
        mockHasMore = served < pages.length;
      }
      mockHookUpdate();
    }, PAGE_FETCH_MS);
  });
};
// Lets every page request this test makes come back (more than the cap needs), in
// steps short enough that the in-flight render and the settled one stay separate.
const settlePages = async () => {
  for (let i = 0; i < (MAX_FOCUS_PAGES + 2) * 10; i++)
    await advance(PAGE_FETCH_MS / 5);
};
const pageOf = (first: number) =>
  Array.from({ length: 3 }, (_, i) => note(first + i, 0));

let root: ReactTestRenderer;
const render = async () => {
  await act(async () => {
    root = create(<Notifications />);
  });
};
const rerender = async () => {
  await act(async () => {
    root.update(<Notifications />);
  });
};
const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};
const isHighlighted = (id: number) =>
  root.root
    .findAllByType(NotificationItem)
    .find((item) => item.props.item.id === id)?.props.isHighlighted;
const highlighted = () =>
  root.root
    .findAllByType(NotificationItem)
    .filter((item) => item.props.isHighlighted)
    .map((item) => item.props.item.id);

let scrollToIndex: jest.SpyInstance;
let scrollToOffset: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockParams = {};
  mockIsFocused = true;
  mockServerNotifications = LIST;
  mockHasMore = false;
  mockIsFetchingNextPage = false;
  scrollToIndex = jest
    .spyOn(FlatList.prototype, "scrollToIndex")
    .mockImplementation(() => {});
  scrollToOffset = jest
    .spyOn(FlatList.prototype, "scrollToOffset")
    .mockImplementation(() => {});
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("Notifications screen: focus on the notification a push named", () => {
  it("highlights the named notification, scrolls to it and clears the param on its own route", async () => {
    mockParams = { notificationId: "42" };
    await render();

    expect(highlighted()).toEqual([42]);
    expect(mockSetParams).toHaveBeenCalledWith({ notificationId: undefined });
    expect(mockGlobalSetParams).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();

    await advance(100);
    expect(scrollToIndex).toHaveBeenCalledWith({
      index: 1,
      animated: true,
      viewPosition: 0.3,
    });
  });

  it("removes the highlight after FOCUS_HIGHLIGHT_MS", async () => {
    mockParams = { notificationId: "42" };
    await render();

    await advance(FOCUS_HIGHLIGHT_MS - 1);
    expect(isHighlighted(42)).toBe(true);

    await advance(1);
    expect(highlighted()).toEqual([]);
  });

  it("refetches exactly once for a notification not in the list, then clears the param", async () => {
    mockParams = { notificationId: "99" };
    await render();
    // Re-renders hand the screen a new refresh each time; none may refetch again.
    await rerender();
    await rerender();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockLoadMore).not.toHaveBeenCalled();
    expect(mockSetParams).toHaveBeenCalledTimes(1);
    expect(mockSetParams).toHaveBeenCalledWith({ notificationId: undefined });
    expect(mockParams.notificationId).toBeUndefined();
    expect(highlighted()).toEqual([]);

    await rerender();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("highlights a notification the refetch brought in", async () => {
    mockParams = { notificationId: "44" };
    mockRefresh.mockImplementationOnce(async () => {
      mockServerNotifications = [note(44, 4), ...LIST];
    });
    await render();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(highlighted()).toEqual([44]);
    expect(mockSetParams).toHaveBeenCalledWith({ notificationId: undefined });
  });

  it("loads later pages after the refetch, then highlights the notification there", async () => {
    mockParams = { notificationId: "202" };
    mockHasMore = true;
    servePages([pageOf(101), pageOf(201), pageOf(301)]);
    await render();
    expect(mockLoadMore).toHaveBeenCalledTimes(1);
    expect(highlighted()).toEqual([]);
    expect(mockSetParams).not.toHaveBeenCalled();

    await settlePages();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh.mock.invocationCallOrder[0]).toBeLessThan(
      mockLoadMore.mock.invocationCallOrder[0]
    );
    // Two pages, one request each, and none after the notification turned up.
    expect(mockLoadMore).toHaveBeenCalledTimes(2);
    expect(highlighted()).toEqual([202]);
    expect(mockSetParams).toHaveBeenCalledTimes(1);
    expect(mockSetParams).toHaveBeenCalledWith({ notificationId: undefined });

    expect(scrollToIndex).toHaveBeenCalledWith({
      index: LIST.length + 4,
      animated: true,
      viewPosition: 0.3,
    });
  });

  it(`stops after ${MAX_FOCUS_PAGES} pages for a notification it never finds, then clears the param`, async () => {
    mockParams = { notificationId: "99" };
    mockHasMore = true;
    servePages(
      Array.from({ length: MAX_FOCUS_PAGES + 3 }, (_, i) =>
        pageOf(1000 + i * 10)
      )
    );
    await render();
    await settlePages();
    await rerender();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockLoadMore).toHaveBeenCalledTimes(MAX_FOCUS_PAGES);
    expect(mockHasMore).toBe(true);
    expect(mockSetParams).toHaveBeenCalledTimes(1);
    expect(mockParams.notificationId).toBeUndefined();
    expect(highlighted()).toEqual([]);
  });

  it("stops when there are no more pages, then clears the param", async () => {
    mockParams = { notificationId: "99" };
    mockHasMore = true;
    servePages([pageOf(101)]);
    await render();
    await settlePages();

    expect(mockLoadMore).toHaveBeenCalledTimes(1);
    expect(mockHasMore).toBe(false);
    expect(mockSetParams).toHaveBeenCalledTimes(1);
    expect(mockParams.notificationId).toBeUndefined();
    expect(highlighted()).toEqual([]);
  });

  it(`counts failed page loads toward the ${MAX_FOCUS_PAGES}-page cap`, async () => {
    mockParams = { notificationId: "99" };
    mockHasMore = true;
    servePages([pageOf(101)], { fail: true });
    await render();
    await settlePages();

    expect(mockLoadMore).toHaveBeenCalledTimes(MAX_FOCUS_PAGES);
    expect(mockSetParams).toHaveBeenCalledTimes(1);
    expect(mockParams.notificationId).toBeUndefined();
  });

  it("does nothing while unfocused, then resolves the param once focused", async () => {
    mockIsFocused = false;
    mockParams = { notificationId: "42" };
    await render();
    await rerender();

    expect(highlighted()).toEqual([]);
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockGlobalSetParams).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();

    mockIsFocused = true;
    await rerender();

    expect(highlighted()).toEqual([42]);
    expect(mockSetParams).toHaveBeenCalledTimes(1);
  });

  it("does not refetch for a missing notification while unfocused", async () => {
    mockIsFocused = false;
    mockParams = { notificationId: "99" };
    await render();

    expect(mockRefresh).not.toHaveBeenCalled();

    mockIsFocused = true;
    await rerender();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockSetParams).toHaveBeenCalledWith({ notificationId: undefined });
  });

  it(`retries a failed scroll at most ${MAX_SCROLL_RETRIES} times`, async () => {
    mockParams = { notificationId: "43" };
    await render();
    await advance(100);
    expect(scrollToIndex).toHaveBeenCalledTimes(1);

    const fail = () =>
      act(() => {
        root.root.findByType(FlatList).props.onScrollToIndexFailed({
          index: 2,
          averageItemLength: 80,
          highestMeasuredFrameIndex: 0,
        });
      });
    for (let attempt = 0; attempt < MAX_SCROLL_RETRIES + 2; attempt++) {
      fail();
      await advance(250);
    }

    expect(scrollToOffset).toHaveBeenCalledTimes(MAX_SCROLL_RETRIES);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 160, animated: true });
    expect(scrollToIndex).toHaveBeenCalledTimes(1 + MAX_SCROLL_RETRIES);
  });

  it("does not retry a scroll once the highlight is gone", async () => {
    mockParams = { notificationId: "43" };
    await render();
    await advance(FOCUS_HIGHLIGHT_MS);
    scrollToIndex.mockClear();

    act(() => {
      root.root.findByType(FlatList).props.onScrollToIndexFailed({
        index: 2,
        averageItemLength: 80,
        highestMeasuredFrameIndex: 0,
      });
    });
    await advance(250);

    expect(scrollToOffset).not.toHaveBeenCalled();
    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it("cancels a pending scroll retry on unmount", async () => {
    mockParams = { notificationId: "43" };
    await render();
    await advance(100);
    scrollToIndex.mockClear();

    act(() => {
      root.root.findByType(FlatList).props.onScrollToIndexFailed({
        index: 2,
        averageItemLength: 80,
        highestMeasuredFrameIndex: 0,
      });
    });
    act(() => {
      root.unmount();
    });
    await advance(250);

    expect(scrollToIndex).not.toHaveBeenCalled();
  });
});
