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
import { BASE_URL, NOTIFICATIONS_QUERY_KEY } from "@/constants/Constants";
import { useNotificationsContext } from "@/context/NotificationsContext";
import { selectIsSignedIn } from "@/context/slices/authSlice";
import { apiRequest } from "@/utils/requestHandler";
import { InfiniteData, useInfiniteQuery } from "@tanstack/react-query";
import { useIsFocused } from "expo-router/react-navigation";
import { useCallback, useMemo } from "react";
import { useSelector } from "react-redux";

/** Where an action is at, as the backend records it (one row per notification + action). */
export type NotificationActionStatus = "pending" | "done" | "failed" | "expired";

/** The backend's record of the first (and, once done, only) attempt at an action. */
export interface NotificationActionState {
  status: NotificationActionStatus;
  /** The acting user's UUID. */
  actedBy: string | null;
  actedAt: string | null;
  /**
   * Handler output. When done, `message` is the button's text (e.g. "Acknowledged by
   * alice@example.com"); sre-acknowledge also carries `{acknowledgedBy, incidentState}`.
   * When failed, `{error}`, shown under the button.
   */
  result: Record<string, unknown> | null;
}

/** The micro app a route action opens. */
export interface NotificationActionTarget {
  microAppId: string;
  /** Any JSON value, as stored; the app stringifies a non-string before launch. */
  launchData?: unknown;
}

/** A button a notification offers. A server action's payload never reaches the app. */
export interface NotificationAction {
  id: string;
  kind: "server" | "route" | (string & {});
  label: string;
  /** Server actions only. Which handler runs is the backend's; the app shows any type. */
  type?: string | null;
  /** Route actions only. */
  target?: NotificationActionTarget | null;
  /** RFC 3339; past it the action can no longer be taken. */
  expiresAt?: string | null;
  /** null until someone acts. */
  state?: NotificationActionState | null;
  /**
   * "primary" | "secondary" | "destructive" | "plain"; absent or unknown reads as
   * secondary. Passed through by the backend as sent.
   */
  style?: NotificationActionStyle | (string & {}) | null;
  /**
   * "none" | "tap" | "auth"; absent means none. The app hides an action whose
   * confirmation it can't give ("auth" today), so a confirmation is never skipped.
   */
  confirm?: NotificationActionConfirm | (string & {}) | null;
}

export type NotificationActionStyle = "primary" | "secondary" | "destructive" | "plain";
export type NotificationActionConfirm = "none" | "tap" | "auth";

export interface Notification {
  id: number;
  title: string;
  message: string;
  createdAt: string;
  /** Empty when the notification offers none; absent on local notifications. */
  actions?: NotificationAction[];
}

export interface NotificationResponse {
  notifications: Notification[];
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
}

// Number of notifications to fetch per page
export const NOTIFICATIONS_PER_PAGE = 20;

/** How often the list is refetched while an action in it is `pending`. */
export const PENDING_ACTION_REFETCH_MS = 4000;

/** Whether any loaded notification has an action someone is taking right now. */
const hasPendingAction = (data: InfiniteData<NotificationResponse | undefined> | undefined) =>
  !!data?.pages.some((page) =>
    page?.notifications.some((note) =>
      note.actions?.some((action) => action.state?.status === "pending")
    )
  );

export const useNotifications = () => {
  const isSignedIn = useSelector(selectIsSignedIn);
  const { lastOpenedAt, markAsRead } = useNotificationsContext();
  const isFocused = useIsFocused();

  const fetchNotifications = useCallback(
    async ({
      pageParam,
    }: {
      pageParam: number;
    }): Promise<NotificationResponse | undefined> => {
      const response = await apiRequest({
        url: `${BASE_URL}/user/notifications`,
        method: "GET",
        params: {
          startIndex: pageParam,
          itemsPerPage: NOTIFICATIONS_PER_PAGE,
        },
      });
      return response?.data;
    },
    []
  );

  const {
    data,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isRefetching,
  } = useInfiniteQuery({
    queryKey: [NOTIFICATIONS_QUERY_KEY],
    queryFn: fetchNotifications,
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      if (!lastPage) return undefined;
      const nextIndex = lastPage.startIndex + lastPage.itemsPerPage;
      return nextIndex < lastPage.totalResults ? nextIndex : undefined;
    },
    staleTime: 1000 * 60 * 5, // Cache for 5 minutes
    gcTime: 1000 * 60 * 30, // Keep in cache for 30 minutes
    // Not gated on a token in Redux: a session restored while degraded has none, and
    // this query, refetched on every return to the foreground, is what retries it.
    enabled: isSignedIn,
    // A `pending` action is someone's tap in flight; the list is refetched until it
    // settles, so its spinner doesn't outlive it. Only while the screen using this is
    // focused, and it stops once nothing is pending: the backend reports a `pending`
    // older than its stale limit as `failed`. A refetch reloads every loaded page.
    refetchInterval: (query) =>
      isFocused && hasPendingAction(query.state.data) ? PENDING_ACTION_REFETCH_MS : false,
  });

  const notifications = useMemo(() => {
    if (!data?.pages || data.pages.length === 0) return [];

    return data.pages
      .flatMap((page) => page?.notifications || [])
      .map((note) => {
        return {
          ...note,
        };
      });
  }, [data?.pages]);

  const hasUnread = useMemo(() => {
    if (!notifications.length || lastOpenedAt === null) return false;

    const latestNotification = notifications[0];
    if (!latestNotification) return false;

    const latestTime = new Date(
      latestNotification.createdAt.replace(" ", "T") + "Z"
    ).getTime();
    return latestTime > lastOpenedAt;
  }, [notifications, lastOpenedAt]);

  const refresh = async () => {
    await refetch();
  };

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  };

  return {
    notifications,
    totalResults: data?.pages[0]?.totalResults || 0,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    error,
    refresh,
    loadMore,
    hasMore: hasNextPage,
    markAsRead,
    hasUnread,
    lastOpenedAt,
  };
};
