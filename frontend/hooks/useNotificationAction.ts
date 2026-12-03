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
import { apiRequest } from "@/utils/requestHandler";
import { useQueryClient } from "@tanstack/react-query";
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
  if (status === 404) return ACTION_ERROR_MESSAGES.notFound;
  if (status === 400) return ACTION_ERROR_MESSAGES.refused;
  return ACTION_ERROR_MESSAGES.server;
};

/**
 * Takes a server action on a notification:
 * POST /user/notifications/{id}/actions/{actionId}, then refetches the notifications
 * list, whose `state` is the only record of the outcome. Nothing is marked done
 * locally: the button shows done once the refetched list says so.
 *
 * - 200: the state (done, failed, expired) arrives with the refetch.
 * - 409: someone else's tap is in flight; the refetch shows it as pending.
 * - No response (offline, timeout), no session, 4xx or 5xx: `error` is set for that
 *   action and the button stays available to retry. The list is still refetched
 *   when the backend answered, since it may have recorded the attempt.
 *
 * @param notificationId - The server notification's id.
 * @returns `perform(actionId)`; `inFlightActionId` while a POST and its refetch run
 *   (one at a time per notification); `error` from the last attempt, if any.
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
        }
      } catch (caught: unknown) {
        const status = (caught as { response?: { status?: number } })?.response
          ?.status;
        if (status !== 409) failure = messageFor(status);
        // Without an answer the list would only fail the same way.
        if (status === undefined) shouldRefetch = false;
      }

      if (shouldRefetch) {
        try {
          await queryClient.invalidateQueries({
            queryKey: [NOTIFICATIONS_QUERY_KEY],
          });
        } catch (refetchError) {
          console.warn("Refetching notifications after an action failed:", refetchError);
        }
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
