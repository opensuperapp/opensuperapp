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
import EmptyState from "@/components/apps/EmptyState";
import { NotificationItem } from "@/components/notifications/NotificationItem";
import { NotificationsFooter } from "@/components/notifications/NotificationsFooter";
import { spacing } from "@/constants/brand";
import { ScreenPaths } from "@/constants/ScreenPaths";
import { useBrandTheme } from "@/hooks/useBrandTheme";
import { useLeaveWhenSessionEnds } from "@/hooks/useLeaveWhenSessionEnds";
import { useLocalNotifications } from "@/hooks/useLocalNotifications";
import { Notification, useNotifications } from "@/hooks/useNotifications";
import { convertToUtc } from "@/utils/date";
import { useIsFocused } from "expo-router/react-navigation";
import {
  router,
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, View } from "react-native";

/** How long the notification a tapped push named stays highlighted. */
const FOCUS_HIGHLIGHT_MS = 2500;
/** How many times a failed scroll to that notification is retried. */
const MAX_SCROLL_RETRIES = 2;

export default function Notifications() {
  const { colors } = useBrandTheme();
  // Set by a push tap (useNotificationNavigation): the server notification to scroll
  // to and highlight.
  const { notificationId: focusParam } = useLocalSearchParams<{
    notificationId?: string;
  }>();

  // Notifications are fetched only with a session; My Apps has the Sign In for it.
  useLeaveWhenSessionEnds(() => router.navigate(ScreenPaths.MY_APPS));

  const {
    notifications: serverNotifications,
    isLoading,
    refresh,
    loadMore,
    hasMore,
    isRefetching,
    isFetchingNextPage,
    lastOpenedAt,
    markAsRead,
  } = useNotifications();

  const { localNotifications } = useLocalNotifications();

  const allNotifications = useMemo(() => {
    const localMapped: Notification[] = localNotifications.map((ln, index) => ({
      id: -(index + 1),
      title: ln.title,
      message: ln.body,
      createdAt: ln.triggeredAt.slice(0, 19).replace("T", " "),
    }));
    return [...serverNotifications, ...localMapped].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [serverNotifications, localNotifications]);

  const [highlightTime, setHighlightTime] = useState<number | null>(null);
  const processedRef = useRef(false);
  const isFocused = useIsFocused();

  useEffect(() => {
    if (isFocused && lastOpenedAt !== null && !processedRef.current) {
      setHighlightTime(lastOpenedAt);
      markAsRead();
      processedRef.current = true;
    }
  }, [isFocused, lastOpenedAt, markAsRead]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        processedRef.current = false;
        setHighlightTime(null);
      };
    }, [])
  );

  // Scroll to the notification a push tap named, then highlight it briefly. A push is
  // usually newer than the cached list, so a miss refetches once before giving up.
  // Resolved only while this screen is focused, and the param is cleared on this
  // screen's own route: the global router.setParams writes to whichever route is
  // focused.
  const navigation = useNavigation<{
    setParams(params: { notificationId?: string }): void;
  }>();
  const clearFocusParam = useCallback(
    () => navigation.setParams({ notificationId: undefined }),
    [navigation]
  );
  const listRef = useRef<FlatList<Notification>>(null);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [refetchedFor, setRefetchedFor] = useState<string | null>(null);
  const isRefetchingForFocus = useRef(false);
  // refresh is a new function every render; a ref keeps it out of the deps so a
  // re-render (or returning to the screen) does not resolve the param again.
  const refreshRef = useRef(refresh);
  // What a delayed scroll reads, so it targets the item's row at the time it runs.
  const notificationsRef = useRef(allNotifications);
  const focusedIdRef = useRef<number | null>(null);
  const scrollRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetries = useRef(0);

  useEffect(() => {
    refreshRef.current = refresh;
    notificationsRef.current = allNotifications;
  });

  useEffect(() => {
    if (!isFocused || !focusParam || isLoading || isRefetchingForFocus.current)
      return;
    const id = Number(focusParam);
    const index = allNotifications.findIndex((note) => note.id === id);
    if (index === -1) {
      if (refetchedFor !== focusParam) {
        isRefetchingForFocus.current = true;
        refreshRef.current().finally(() => {
          isRefetchingForFocus.current = false;
          setRefetchedFor(focusParam);
        });
      } else {
        // A later tap on the same notification gets its own refetch.
        setRefetchedFor(null);
        clearFocusParam();
      }
      return;
    }
    setFocusedId(id);
    clearFocusParam();
  }, [
    isFocused,
    focusParam,
    allNotifications,
    isLoading,
    refetchedFor,
    clearFocusParam,
  ]);

  // Scrolls to the focused notification's current row, if it is still listed.
  const scrollToFocused = useCallback(() => {
    const id = focusedIdRef.current;
    if (id === null) return;
    const index = notificationsRef.current.findIndex((note) => note.id === id);
    if (index === -1) return;
    listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.3 });
  }, []);

  const clearScrollRetry = () => {
    if (scrollRetry.current !== null) clearTimeout(scrollRetry.current);
    scrollRetry.current = null;
  };

  useEffect(() => {
    focusedIdRef.current = focusedId;
    if (focusedId === null) return;
    scrollRetries.current = 0;
    // After the list has laid out the rows it just received.
    const scroll = setTimeout(scrollToFocused, 100);
    const unhighlight = setTimeout(() => setFocusedId(null), FOCUS_HIGHLIGHT_MS);
    return () => {
      clearTimeout(scroll);
      clearTimeout(unhighlight);
      clearScrollRetry();
    };
  }, [focusedId, scrollToFocused]);

  // Rows vary in height, so a row past the rendered window is reached by estimate
  // first, then exactly; at most MAX_SCROLL_RETRIES times, and only while an item is
  // focused, so a failing scroll cannot keep pulling the list back.
  const onScrollToIndexFailed = ({
    index,
    averageItemLength,
  }: {
    index: number;
    averageItemLength: number;
  }) => {
    if (
      focusedIdRef.current === null ||
      scrollRetries.current >= MAX_SCROLL_RETRIES
    )
      return;
    scrollRetries.current += 1;
    listRef.current?.scrollToOffset({
      offset: averageItemLength * index,
      animated: true,
    });
    clearScrollRetry();
    scrollRetry.current = setTimeout(() => {
      scrollRetry.current = null;
      scrollToFocused();
    }, 250);
  };

  const renderItem = ({ item }: { item: Notification }) => {
    const itemTime = convertToUtc(item.createdAt)?.getTime() ?? 0;
    return (
      <NotificationItem
        item={item}
        isNew={highlightTime !== null && itemTime > highlightTime}
        isHighlighted={item.id === focusedId}
      />
    );
  };

  return (
    // The list is the screen root so the native bar insets and blurs over it
    allNotifications.length > 0 ? (
      <FlatList
        ref={listRef}
        testID="notifications-list"
        data={allNotifications}
        renderItem={renderItem}
        extraData={focusedId}
        onScrollToIndexFailed={onScrollToIndexFailed}
        keyExtractor={(item) => item.id.toString()}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching || isLoading}
            onRefresh={refresh}
            tintColor={colors.text2}
            colors={[colors.text2]}
            progressBackgroundColor={colors.card}
          />
        }
        onEndReached={() => hasMore && loadMore()}
        ListFooterComponent={
          <NotificationsFooter
            isFetchingNextPage={isFetchingNextPage}
            hasMore={hasMore}
          />
        }
        ListFooterComponentStyle={{ backgroundColor: colors.bg }}
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: colors.bg }}
        contentContainerStyle={{
          paddingHorizontal: spacing.screen,
          paddingTop: spacing.screen,
          gap: 10,
          paddingBottom: spacing.screen,
        }}
      />
    ) : (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        {isLoading ? (
          <ActivityIndicator size="large" color={colors.text2} />
        ) : (
          <EmptyState
            icon="bell"
            title="You're all caught up"
            description="New notifications from your apps will appear here."
          />
        )}
      </View>
    )
  );
}
