// Copyright (c) 2025 WSO2 LLC. (https://www.wso2.com).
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
  BASE_URL,
  LAST_SENT_FCM_TOKEN,
  LAST_SENT_PUSH_TOKEN,
  PUSH_TOKENS_TO_REMOVE,
} from "@/constants/Constants";
import { enqueueForReconnect } from "@/utils/offlineQueue";
import {
  getDevicePushToken,
  PushToken,
  requestNotificationPermission,
} from "@/utils/push-notification";
import { apiRequest } from "@/utils/requestHandler";
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";

interface DeviceState {
  isPushingToken: boolean;
  pushTokenError: string | null;
  lastSentPushToken: string | null;
}

const initialState: DeviceState = {
  isPushingToken: false,
  pushTokenError: null,
  lastSentPushToken: null,
};

const isSuccess = (status?: number) =>
  status !== undefined && status >= 200 && status < 300;

// The token as the fcmToken query parameter: DELETE takes it there, and so does the
// current backend's POST, which answers 400 without it.
const tokenUrl = (token: string) =>
  `${BASE_URL}/users/fcm-tokens?fcmToken=${encodeURIComponent(token)}`;

// The registration body the next backend reads the token type from (and prefers over
// the query parameter): environment only for APNs tokens.
const toRequestBody = (pushToken: PushToken) =>
  pushToken.tokenType === "apns"
    ? {
        token: pushToken.token,
        tokenType: pushToken.tokenType,
        environment: pushToken.environment,
      }
    : { token: pushToken.token, tokenType: pushToken.tokenType };

// The registration started last, or null once sign-out started: only it may record its
// token, so a response that arrives late cannot replace a newer token's record. A fresh
// object per registration, as the offline queue replays the same PushToken.
let latestRegistration: { token: string } | null = null;

// Every read-modify-write of the push-token record (LAST_SENT_PUSH_TOKEN and
// PUSH_TOKENS_TO_REMOVE) runs as one step of this queue, alone and from what the step
// before it stored. A step must not wait on the queue itself.
let recordQueue: Promise<unknown> = Promise.resolve();
const withRecord = <T>(step: () => Promise<T>): Promise<T> => {
  const result = recordQueue.then(step);
  recordQueue = result.catch(() => undefined);
  return result;
};

// A token waiting to be deleted, with the user it was registered for: the backend only
// deletes a token for its owner, and answers anyone else with a 500. attempts counts the
// answers that were not a deletion; the backend also answers 500 for a token it no
// longer holds, so after MAX_REMOVAL_ATTEMPTS the token is dropped.
interface TokenToRemove {
  token: string;
  userId: string | null;
  attempts?: number;
}
const MAX_REMOVAL_ATTEMPTS = 3;
// Tokens of users who never sign in here again would otherwise stay forever.
const MAX_TOKENS_TO_REMOVE = 10;

const parseTokens = (raw: string | null): TokenToRemove[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.flatMap((entry): TokenToRemove[] =>
          typeof entry?.token === "string"
            ? [
                {
                  token: entry.token,
                  userId: typeof entry.userId === "string" ? entry.userId : null,
                  attempts:
                    typeof entry.attempts === "number" ? entry.attempts : 0,
                },
              ]
            : []
        )
      : [];
  } catch {
    return [];
  }
};

// Within a withRecord step only. Writes only on a change, and throws when the list
// cannot be read or written, so a caller can keep what it was about to drop.
const updateTokensToRemove = async (
  update: (tokens: TokenToRemove[]) => TokenToRemove[]
) => {
  const tokens = parseTokens(await getItemAsync(PUSH_TOKENS_TO_REMOVE));
  const next = update(tokens).slice(-MAX_TOKENS_TO_REMOVE);
  if (JSON.stringify(next) === JSON.stringify(tokens)) return;
  if (next.length > 0) {
    await setItemAsync(PUSH_TOKENS_TO_REMOVE, JSON.stringify(next));
  } else {
    await deleteItemAsync(PUSH_TOKENS_TO_REMOVE);
  }
};

const withTokensToRemove =
  (userId: string | null, ...added: string[]) =>
  (tokens: TokenToRemove[]) =>
    added.reduce(
      (list, token) =>
        list.some((t) => t.token === token && t.userId === userId)
          ? list
          : [...list, { token, userId, attempts: 0 }],
      tokens
    );

// The signed-in user's id (the userid claim the backend scopes tokens by), if any.
const currentUserId = (getState: () => unknown): string | null =>
  (getState() as { auth?: { userId?: string | null } }).auth?.userId ?? null;

type DeleteOutcome = "gone" | "refused" | "unsent";

/**
 * Asks the backend to delete a token. "gone" once it is: deleted (2xx) or not known
 * (404). "refused" for any other answer, as the token may still be registered.
 * "unsent" when the request never reached the server (offline, or no session).
 */
const deleteFromBackend = async (
  token: string,
  label: string
): Promise<DeleteOutcome> => {
  try {
    const response = await apiRequest({
      url: tokenUrl(token),
      method: "DELETE",
    });
    if (!response) return "unsent";
    if (isSuccess(response.status) || response.status === 404) return "gone";
    console.warn(`Failed to delete the ${label}:`, response.status);
    return "refused";
  } catch (error: any) {
    console.warn(`Failed to delete the ${label}:`, error);
    if (!error?.response) return "unsent";
    return error.response.status === 404 ? "gone" : "refused";
  }
};

// Hydrate the last sent push token
export const loadLastSentPushToken = createAsyncThunk(
  "device/loadLastSentPushToken",
  async () => {
    try {
      return await getItemAsync(LAST_SENT_PUSH_TOKEN);
    } catch (error) {
      console.error("Error loading last sent push token:", error);
      return null;
    }
  }
);

/**
 * Retires the token a pre-expo-notifications (RNFirebase messaging) build registered,
 * once per device.
 *
 * On Android that token is the FCM token expo-notifications reports too: it stays
 * registered and stored here. The following registration adds its type and only then
 * drops the stored copy (see registerPushToken), so a failed registration leaves sign-out
 * a token to delete. On iOS it is an FCM token where the device now registers its APNs
 * token, so it is deleted, or the device would get every push twice.
 *
 * The stored token is forgotten once the server deleted it (2xx) or does not know it
 * (404). Any other answer (5xx, 401, 403), or a request that never reached the server
 * (offline, or no session yet), leaves it for the next attempt, as the token may still
 * be registered. Sign-out moves it to PUSH_TOKENS_TO_REMOVE, for its owner's next
 * sign-in to retry.
 *
 * @param currentToken - The raw token this device registers now.
 */
export const cleanupLegacyFcmToken = createAsyncThunk(
  "device/cleanupLegacyFcmToken",
  async ({ currentToken }: { currentToken: string }) => {
    let legacyToken: string | null = null;
    try {
      legacyToken = await getItemAsync(LAST_SENT_FCM_TOKEN);
    } catch (error) {
      console.error("Error reading the legacy FCM token:", error);
      return;
    }
    if (!legacyToken || legacyToken === currentToken) return;

    if ((await deleteFromBackend(legacyToken, "legacy FCM token")) === "gone") {
      try {
        await deleteItemAsync(LAST_SENT_FCM_TOKEN);
      } catch (error) {
        console.error("Error clearing the legacy FCM token:", error);
      }
    }
  }
);

/**
 * Deletes the signed-in user's tokens on PUSH_TOKENS_TO_REMOVE: ones a sign-out could
 * not confirm it removed, or a registration replaced. Each is forgotten once the server
 * deleted it (2xx) or does not know it (404), or after MAX_REMOVAL_ATTEMPTS other
 * answers; a request that never reached the server does not count. Other users' tokens
 * wait for their owner, as only the owner can delete them. One equal to the token this
 * device registers now is kept: deleting it would drop a working registration, and the
 * registration forgets it.
 *
 * @param currentToken - The raw token this device registers now.
 */
export const retryPushTokenRemovals = createAsyncThunk(
  "device/retryPushTokenRemovals",
  async ({ currentToken }: { currentToken: string }, { getState }) => {
    const userId = currentUserId(getState);
    if (!userId) return;
    try {
      const tokens = await withRecord(async () =>
        parseTokens(await getItemAsync(PUSH_TOKENS_TO_REMOVE))
      );

      const outcomes = new Map<string, DeleteOutcome>();
      for (const { token, userId: owner } of tokens) {
        if (owner !== userId || token === currentToken || outcomes.has(token)) {
          continue;
        }
        outcomes.set(
          token,
          await deleteFromBackend(token, "unconfirmed push token")
        );
      }
      if (![...outcomes.values()].some((outcome) => outcome !== "unsent")) {
        return;
      }

      await withRecord(() =>
        updateTokensToRemove((pending) =>
          pending.flatMap((entry) => {
            const outcome =
              entry.userId === userId ? outcomes.get(entry.token) : undefined;
            if (outcome === "gone") return [];
            if (outcome !== "refused") return [entry];
            const attempts = (entry.attempts ?? 0) + 1;
            return attempts >= MAX_REMOVAL_ATTEMPTS
              ? []
              : [{ ...entry, attempts }];
          })
        )
      );
    } catch (error) {
      console.error("Error retrying the push token removals:", error);
    }
  }
);

// Sign-out: the backend confirmed the token is gone, so it needs no retry. Only while it
// is still the recorded token, in case a newer registration replaced it meanwhile.
const forgetRemovedPushToken = (token: string) =>
  withRecord(async () => {
    if ((await getItemAsync(LAST_SENT_PUSH_TOKEN)) === token) {
      await deleteItemAsync(LAST_SENT_PUSH_TOKEN);
    }
  }).catch((error) => {
    console.error("Error clearing the removed push token:", error);
  });

/**
 * Unregisters this device's push token from the backend, on sign-out. Also deletes a
 * legacy FCM token still on record that differs from it, so a user who signs out
 * before the one-time cleanup ran is not left subscribed through it, and retries the
 * tokens an earlier sign-out could not remove. All start at once: signOut only waits so
 * long before endSession clears the access token they need.
 *
 * The token is forgotten once the server deleted it (2xx) or does not know it (404);
 * otherwise clearLastSentPushToken keeps it for the next sign-in to retry.
 */
export const disablePushToken = createAsyncThunk(
  "device/disablePushToken",
  async (_, { dispatch, rejectWithValue }) => {
    let token: string | null = null;
    try {
      token = await getItemAsync(LAST_SENT_PUSH_TOKEN);
      const retiring = Promise.all([
        dispatch(cleanupLegacyFcmToken({ currentToken: token ?? "" })),
        dispatch(retryPushTokenRemovals({ currentToken: token ?? "" })),
      ]);
      if (!token) {
        await retiring;
        return rejectWithValue("No push token found");
      }
      const [response] = await Promise.all([
        apiRequest({ url: tokenUrl(token), method: "DELETE" }),
        retiring,
      ]);

      if (isSuccess(response?.status) || response?.status === 404) {
        await forgetRemovedPushToken(token);
      }
      if (isSuccess(response?.status)) {
        return response?.data;
      } else {
        console.warn("Failed to delete push token");
        return rejectWithValue("Failed to delete push token");
      }
    } catch (error: any) {
      console.error("Error occurred while deleting push token:", error);
      if (token && error?.response?.status === 404) {
        await forgetRemovedPushToken(token);
      }
      return rejectWithValue(error);
    }
  }
);

/**
 * Ends the session's record of its push token, on sign-out. A token still recorded is
 * one disablePushToken could not confirm it removed (it failed, timed out or never ran):
 * it moves to PUSH_TOKENS_TO_REMOVE, with the signed-in user as its owner, for that
 * user's next sign-in to delete again, rather than staying as LAST_SENT_PUSH_TOKEN,
 * which would stop the next sign-in from registering it for a new user. A legacy FCM
 * token still on record moves with it.
 *
 * The records are deleted only once the list holds them: should that write fail, they
 * stay where they are rather than be lost. A registration still in flight can no longer
 * record its token (see registerPushToken).
 */
export const clearLastSentPushToken = createAsyncThunk(
  "device/clearLastSentPushToken",
  async (_, { getState }) => {
    latestRegistration = null;
    const userId = currentUserId(getState);
    try {
      await withRecord(async () => {
        const recorded: string[] = [];
        for (const key of [LAST_SENT_PUSH_TOKEN, LAST_SENT_FCM_TOKEN]) {
          const token = await getItemAsync(key);
          if (token) recorded.push(token);
        }
        await updateTokensToRemove(withTokensToRemove(userId, ...recorded));
        await deleteItemAsync(LAST_SENT_PUSH_TOKEN);
        await deleteItemAsync(LAST_SENT_FCM_TOKEN);
      });
    } catch (error) {
      console.error("Error occurred while clearing the push token record:", error);
    }
  }
);

// Within a withRecord step. The token just registered with its type is recorded in
// LAST_SENT_PUSH_TOKEN now, so an older record of the same token, still waiting to be
// retired, can go. Android: the token an RNFirebase build registered. Either: one this
// user's sign-out could not remove (another user's record stays for that user).
const forgetRetiringTokenIfSame = async (token: string, userId: string | null) => {
  try {
    if ((await getItemAsync(LAST_SENT_FCM_TOKEN)) === token) {
      await deleteItemAsync(LAST_SENT_FCM_TOKEN);
    }
    await updateTokensToRemove((tokens) =>
      tokens.filter((t) => t.token !== token || t.userId !== userId)
    );
  } catch (error) {
    console.error("Error clearing an older record of the push token:", error);
  }
};

// Records a registered token as LAST_SENT_PUSH_TOKEN, in one withRecord step so no other
// registration or sign-out can come between the check and the writes. False when a newer
// registration or a sign-out overtook it: the token is registered all the same, so unless
// the newer one is for the same token it goes on PUSH_TOKENS_TO_REMOVE. A different token
// it replaces goes there too, as the backend can hold both.
const recordRegistration = (
  registration: { token: string },
  userId: string | null
) =>
  withRecord(async () => {
    const { token } = registration;
    if (latestRegistration !== registration) {
      if (latestRegistration?.token !== token) {
        await updateTokensToRemove(withTokensToRemove(userId, token));
      }
      return false;
    }
    const previous = await getItemAsync(LAST_SENT_PUSH_TOKEN);
    if (previous && previous !== token) {
      await updateTokensToRemove(withTokensToRemove(userId, previous));
    }
    await setItemAsync(LAST_SENT_PUSH_TOKEN, token);
    await forgetRetiringTokenIfSame(token, userId);
    return true;
  });

/**
 * Registers the raw push token, with its type, with the backend. Called when the user
 * is authenticated.
 *
 * Only the registration started last records its token (see recordRegistration).
 */
export const registerPushToken = createAsyncThunk(
  "device/registerPushToken",
  async (pushToken: PushToken, { dispatch, getState, rejectWithValue }) => {
    const registration = { token: pushToken.token };
    latestRegistration = registration;
    // Read now: by the time the answer arrives, a sign-out may have cleared it.
    const userId = currentUserId(getState);
    try {
      const response = await apiRequest({
        url: tokenUrl(pushToken.token),
        method: "POST",
        data: toRequestBody(pushToken),
      });

      if (isSuccess(response?.status)) {
        let recorded: boolean;
        try {
          recorded = await recordRegistration(registration, userId);
        } catch (storageError) {
          // Registered, but not recorded: the next sync registers it again.
          console.error("Error recording the push token:", storageError);
          return rejectWithValue("Failed to record push token");
        }
        return { data: response?.data, superseded: !recorded };
      } else {
        console.warn("Failed to register push token");
        return rejectWithValue("Failed to register push token");
      }
    } catch (error: any) {
      console.error("Failed to register push token:", error);
      // It never reached the backend, and nothing else retries it before the next launch:
      // the push hook only runs again when the access token or the push token changes.
      // Safe to repeat, as the backend upserts on the token.
      if (!error?.response) {
        enqueueForReconnect("registerPushToken", () =>
          dispatch(registerPushToken(pushToken))
        );
      }
      return rejectWithValue(error);
    }
  }
);

/**
 * Brings the backend's record of this device up to date: gets the raw push token,
 * retires a legacy FCM registration once, retries the removals a sign-out could not
 * confirm and registers the token if it changed since the last successful registration.
 * Safe to call on every launch and on token rotation.
 *
 * @param prompt - Whether to ask for notification permission first (sign-in), or only
 *   use what was already granted (token rotation).
 * @param pushToken - The rotated token addPushTokenListener delivered; fetched when absent.
 */
export const syncPushToken = createAsyncThunk(
  "device/syncPushToken",
  async (
    { prompt, pushToken }: { prompt: boolean; pushToken?: PushToken },
    { dispatch }
  ) => {
    let current = pushToken ?? null;
    if (!current) {
      if (prompt) {
        await requestNotificationPermission();
      }
      current = await getDevicePushToken();
    }
    // No token (permission denied, fetch failed): nothing to compare a legacy token
    // with, so the cleanup waits for a launch that has one.
    if (!current) return;

    await Promise.all([
      dispatch(cleanupLegacyFcmToken({ currentToken: current.token })),
      dispatch(retryPushTokenRemovals({ currentToken: current.token })),
    ]);

    let lastSent: string | null = null;
    try {
      lastSent = await getItemAsync(LAST_SENT_PUSH_TOKEN);
    } catch (error) {
      console.error("Error reading the last sent push token:", error);
    }
    if (current.token === lastSent) return;

    await dispatch(registerPushToken(current));
  }
);
// Redux slice
const deviceSlice = createSlice({
  name: "device",
  initialState,
  reducers: {
    clearDeviceState: (state) => {
      state.isPushingToken = false;
      state.pushTokenError = null;
      state.lastSentPushToken = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(disablePushToken.fulfilled, (state) => {
        state.lastSentPushToken = null;
      })
      .addCase(loadLastSentPushToken.fulfilled, (state, action) => {
        state.lastSentPushToken = action.payload;
      })
      .addCase(registerPushToken.pending, (state) => {
        state.isPushingToken = true;
        state.pushTokenError = null;
      })
      .addCase(registerPushToken.fulfilled, (state, action) => {
        state.isPushingToken = false;
        if (!action.payload.superseded) {
          state.lastSentPushToken = action.meta.arg.token;
        }
      })
      .addCase(registerPushToken.rejected, (state, action) => {
        state.isPushingToken = false;
        state.pushTokenError = action.payload as string;
      });
  },
});

export const { clearDeviceState } = deviceSlice.actions;
export default deviceSlice.reducer;
