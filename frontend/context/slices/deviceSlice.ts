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

const parseTokens = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((token): token is string => typeof token === "string")
      : [];
  } catch {
    return [];
  }
};

// Reads, changes and writes PUSH_TOKENS_TO_REMOVE in one go, writing only on a change.
const updateTokensToRemove = async (update: (tokens: string[]) => string[]) => {
  try {
    const tokens = parseTokens(await getItemAsync(PUSH_TOKENS_TO_REMOVE));
    const next = update(tokens);
    if (next.length === tokens.length && next.every((t, i) => t === tokens[i])) {
      return;
    }
    if (next.length > 0) {
      await setItemAsync(PUSH_TOKENS_TO_REMOVE, JSON.stringify(next));
    } else {
      await deleteItemAsync(PUSH_TOKENS_TO_REMOVE);
    }
  } catch (error) {
    console.error("Error updating the push tokens to remove:", error);
  }
};

const addTokenToRemove = (token: string) =>
  updateTokensToRemove((tokens) =>
    tokens.includes(token) ? tokens : [...tokens, token]
  );

/**
 * Asks the backend to delete a token. True once it is gone: deleted (2xx) or not known
 * (404). Any other answer, or a request that never reached the server (offline, or no
 * session), is false, as the token may still be registered.
 */
const deleteFromBackend = async (
  token: string,
  label: string
): Promise<boolean> => {
  try {
    const response = await apiRequest({
      url: tokenUrl(token),
      method: "DELETE",
    });
    const gone = isSuccess(response?.status) || response?.status === 404;
    if (response && !gone) {
      console.warn(`Failed to delete the ${label}:`, response.status);
    }
    return gone;
  } catch (error: any) {
    console.warn(`Failed to delete the ${label}:`, error);
    return error?.response?.status === 404;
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
 * be registered. Sign-out keeps it too, for the next sign-in to retry.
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

    if (await deleteFromBackend(legacyToken, "legacy FCM token")) {
      try {
        await deleteItemAsync(LAST_SENT_FCM_TOKEN);
      } catch (error) {
        console.error("Error clearing the legacy FCM token:", error);
      }
    }
  }
);

/**
 * Deletes the tokens an earlier sign-out could not confirm it removed
 * (PUSH_TOKENS_TO_REMOVE), and forgets each once the server deleted it (2xx) or does not
 * know it (404). One equal to the token this device registers now is kept: deleting it
 * would drop a working registration, and the registration forgets it.
 *
 * @param currentToken - The raw token this device registers now.
 */
export const retryPushTokenRemovals = createAsyncThunk(
  "device/retryPushTokenRemovals",
  async ({ currentToken }: { currentToken: string }) => {
    let tokens: string[] = [];
    try {
      tokens = parseTokens(await getItemAsync(PUSH_TOKENS_TO_REMOVE));
    } catch (error) {
      console.error("Error reading the push tokens to remove:", error);
      return;
    }

    const removed = new Set<string>();
    for (const token of tokens) {
      if (token === currentToken) continue;
      if (await deleteFromBackend(token, "unconfirmed push token")) {
        removed.add(token);
      }
    }
    if (removed.size > 0) {
      await updateTokensToRemove((pending) =>
        pending.filter((token) => !removed.has(token))
      );
    }
  }
);

// Sign-out: the backend confirmed the token is gone, so it needs no retry. Only while it
// is still the recorded token, in case a newer registration replaced it meanwhile.
const forgetRemovedPushToken = async (token: string) => {
  try {
    if ((await getItemAsync(LAST_SENT_PUSH_TOKEN)) === token) {
      await deleteItemAsync(LAST_SENT_PUSH_TOKEN);
    }
  } catch (error) {
    console.error("Error clearing the removed push token:", error);
  }
};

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
 * it moves to PUSH_TOKENS_TO_REMOVE for the next sign-in to delete again, rather than
 * staying as LAST_SENT_PUSH_TOKEN, which would stop that sign-in from registering it
 * for the new user. A legacy FCM token stays where it is for the same retry.
 *
 * A registration still in flight can no longer record its token (see registerPushToken).
 */
export const clearLastSentPushToken = createAsyncThunk(
  "device/clearLastSentPushToken",
  async () => {
    latestRegistration = null;
    try {
      const token = await getItemAsync(LAST_SENT_PUSH_TOKEN);
      if (token) {
        await addTokenToRemove(token);
      }
      await deleteItemAsync(LAST_SENT_PUSH_TOKEN);
    } catch (error) {
      console.error(
        `Error occurred while clearing ${LAST_SENT_PUSH_TOKEN}:`,
        error
      );
    }
  }
);

// The token just registered with its type is recorded in LAST_SENT_PUSH_TOKEN now, so an
// older record of the same token, still waiting to be retired, can go. Android: the token
// an RNFirebase build registered. Either: a token a sign-out could not remove.
const forgetRetiringTokenIfSame = async (token: string) => {
  try {
    if ((await getItemAsync(LAST_SENT_FCM_TOKEN)) === token) {
      await deleteItemAsync(LAST_SENT_FCM_TOKEN);
    }
  } catch (error) {
    console.error("Error clearing the legacy FCM token:", error);
  }
  await updateTokensToRemove((tokens) => tokens.filter((t) => t !== token));
};

/**
 * Registers the raw push token, with its type, with the backend. Called when the user
 * is authenticated.
 *
 * Only the registration started last records its token. One that a newer registration
 * or a sign-out overtook is registered all the same, so unless the newer one is for the
 * same token it goes on PUSH_TOKENS_TO_REMOVE, for the next sync or sign-out to delete.
 */
export const registerPushToken = createAsyncThunk(
  "device/registerPushToken",
  async (pushToken: PushToken, { dispatch, rejectWithValue }) => {
    const registration = { token: pushToken.token };
    latestRegistration = registration;
    try {
      const response = await apiRequest({
        url: tokenUrl(pushToken.token),
        method: "POST",
        data: toRequestBody(pushToken),
      });

      if (isSuccess(response?.status)) {
        if (latestRegistration !== registration) {
          if (latestRegistration?.token !== pushToken.token) {
            await addTokenToRemove(pushToken.token);
          }
          return { data: response?.data, superseded: true };
        }
        await setItemAsync(LAST_SENT_PUSH_TOKEN, pushToken.token);
        await forgetRetiringTokenIfSame(pushToken.token);
        return { data: response?.data, superseded: false };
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
