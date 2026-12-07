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
import type {
  NotificationActionState,
  NotificationResponse,
} from "@/hooks/useNotifications";
import { apiRequest } from "@/utils/requestHandler";
import { InfiniteData, QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

/** An attempt that did not reach a verdict, shown under its button until the next try. */
export interface NotificationActionError {
  actionId: string;
  message: string;
}

export const ACTION_ERROR_MESSAGES = {
  offline: "Couldn't reach the server. Check your connection and try again.",
  signedOut: "Sign in again to take this action.",
  notFound: "This action is no longer available.",
  refused: "This action can't be taken from the app.",
  server: "Something went wrong. Try again.",
} as const;

const messageFor = (status: number | undefined): string => {
  if (status === undefined) return ACTION_ERROR_MESSAGES.offline;
  if (status === 401) return ACTION_ERROR_MESSAGES.signedOut;
  if (status === 404) return ACTION_ERROR_MESSAGES.notFound;
  if (status === 400) return ACTION_ERROR_MESSAGES.refused;
  return ACTION_ERROR_MESSAGES.server;
};

const STATUSES: readonly string[] = ["pending", "done", "failed", "expired"];

/** The action state in a 200 or 409 body, or null when the body isn't one. */
const toActionState = (body: unknown): NotificationActionState | null => {
  if (typeof body !== "object" || body === null) return null;
  const { status, actedBy, actedAt, result } = body as Record<string, unknown>;
  if (typeof status !== "string" || !STATUSES.includes(status)) return null;
  return {
    status: status as NotificationActionState["status"],
    actedBy: typeof actedBy === "string" ? actedBy : null,
    actedAt: typeof actedAt === "string" ? actedAt : null,
    result:
      typeof result === "object" && result !== null && !Array.isArray(result)
        ? (result as Record<string, unknown>)
        : null,
  };
};

/** `done` and `expired` close an action on the server for good; nothing replaces them. */
const isFinal = (state: NotificationActionState | null | undefined) =>
  state?.status === "done" || state?.status === "expired";

/**
 * Writes the server's answer into the cached notifications list, where the button reads it.
 * A cached `done` or `expired` is kept: the server never leaves either, so an answer that
 * disagrees is older than it (say a `failed` that landed after a refresh showed someone
 * else's `done`).
 */
const writeActionState = (
  queryClient: QueryClient,
  notificationId: number,
  actionId: string,
  state: NotificationActionState
) => {
  queryClient.setQueryData<InfiniteData<NotificationResponse | undefined>>(
    [NOTIFICATIONS_QUERY_KEY],
    (data) =>
      data && {
        ...data,
        pages: data.pages.map(
          (page) =>
            page && {
              ...page,
              notifications: page.notifications.map((note) =>
                note.id !== notificationId || !note.actions
                  ? note
                  : {
                      ...note,
                      actions: note.actions.map((action) =>
                        action.id === actionId && !isFinal(action.state)
                          ? { ...action, state }
                          : action
                      ),
                    }
              ),
            }
        ),
      }
  );
};

/**
 * Takes a server action on a notification:
 * POST /user/notifications/{id}/actions/{actionId}. The server is the only source of
 * state: the button shows what the server answered, never a guess made in the app.
 *
 * - 200: the body is the action's state (done, failed, expired); 409: the body is the
 *   current state of someone else's tap in flight (pending). Either is written into
 *   the cached notification right away, so the outcome shows without waiting for a
 *   refetch, and can't be lost when one fails.
 * - No response (offline, timeout), no session (no token or 401), 4xx or 5xx: `error`
 *   is set for that action and the button stays available to retry.
 *
 * Whenever the backend answered with anything but 401, the notifications list is
 * then refetched in the background (not awaited), since it may have recorded the
 * attempt and other actions may have changed.
 *
 * @param notificationId - The server notification's id.
 * @returns `perform(actionId)`; `inFlightActionId` while the POST runs (one at a time
 *   per notification); `error` from the last attempt, if any.
 */
export const useNotificationAction = (notificationId: number) => {
  const queryClient = useQueryClient();
  const [inFlightActionId, setInFlightActionId] = useState<string | null>(null);
  const [error, setError] = useState<NotificationActionError | null>(null);
  const isMounted = useRef(true);
  const isBusy = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const perform = useCallback(
    async (actionId: string) => {
      if (isBusy.current) return;
      isBusy.current = true;
      setInFlightActionId(actionId);
      setError(null);

      let failure: string | null = null;
      let answer: unknown;
      let shouldRefetch = true;
      try {
        const response = await apiRequest({
          url: `${BASE_URL}/user/notifications/${notificationId}/actions/${encodeURIComponent(actionId)}`,
          method: "POST",
        });
        // apiRequest resolves with nothing when there is no usable session.
        if (!response) {
          failure = ACTION_ERROR_MESSAGES.signedOut;
          shouldRefetch = false;
        } else {
          answer = response.data;
        }
      } catch (caught: unknown) {
        const response = (caught as { response?: { status?: number; data?: unknown } })
          ?.response;
        const status = response?.status;
        if (status === 409) answer = response?.data;
        else failure = messageFor(status);
        // Without an answer, or without a session, the list would only fail the same way.
        if (status === undefined || status === 401) shouldRefetch = false;
      }

      const state = toActionState(answer);
      if (state) writeActionState(queryClient, notificationId, actionId, state);

      if (shouldRefetch) {
        queryClient
          .invalidateQueries({ queryKey: [NOTIFICATIONS_QUERY_KEY] })
          .catch((refetchError: unknown) => {
            console.warn("Refetching notifications after an action failed:", refetchError);
          });
      }

      isBusy.current = false;
      if (!isMounted.current) return;
      setInFlightActionId(null);
      if (failure) setError({ actionId, message: failure });
    },
    [notificationId, queryClient]
  );

  return { perform, inFlightActionId, error };
};
