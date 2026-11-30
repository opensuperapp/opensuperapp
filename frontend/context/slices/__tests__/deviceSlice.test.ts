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
  cleanupLegacyFcmToken,
  clearLastSentPushToken,
  disablePushToken,
  registerPushToken,
  retryPushTokenRemovals,
  syncPushToken,
} from "@/context/slices/deviceSlice";

// @reduxjs/toolkit pulls in immer as ESM, which this project's Jest transform does not
// handle (see microAppCacheStore.test.ts). This stand-in runs a thunk's payload creator
// directly, which is all these tests exercise.
jest.mock("@reduxjs/toolkit", () => ({
  createAsyncThunk:
    (
      _type: string,
      payloadCreator: (arg: unknown, api: unknown) => Promise<unknown>
    ) =>
    (arg: unknown) =>
    (dispatch: unknown) =>
      payloadCreator(arg, {
        dispatch,
        getState: () => mockState,
        rejectWithValue: (value: unknown) => ({ rejected: value }),
      }),
  createSlice: () => ({ actions: {}, reducer: () => ({}) }),
}));

jest.mock("@/constants/Constants", () => ({
  BASE_URL: "https://api.example.com",
  LAST_SENT_PUSH_TOKEN: "last-sent-push-token",
  LAST_SENT_FCM_TOKEN: "last-sent-fcm-token",
  PUSH_TOKENS_TO_REMOVE: "push-tokens-to-remove",
}));

// The signed-in user, whom the backend deletes a token for only if it is theirs.
const USER_A = "user-a";
const USER_B = "user-b";
let mockState: { auth: { userId: string | null } } = { auth: { userId: USER_A } };

// A stand-in secure store: key -> value.
let mockStore: Record<string, string> = {};
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore[key] ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore[key] = value;
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    delete mockStore[key];
  }),
}));

const mockApiRequest = jest.fn();
jest.mock("@/utils/requestHandler", () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

const mockEnqueueForReconnect = jest.fn();
jest.mock("@/utils/offlineQueue", () => ({
  enqueueForReconnect: (...args: unknown[]) => mockEnqueueForReconnect(...args),
}));

const mockGetDevicePushToken = jest.fn();
const mockRequestPermission = jest.fn();
jest.mock("@/utils/push-notification", () => ({
  getDevicePushToken: () => mockGetDevicePushToken(),
  requestNotificationPermission: () => mockRequestPermission(),
}));

type Thunk = (dispatch: (action: unknown) => unknown) => Promise<unknown>;

const dispatch: jest.Mock = jest.fn((action: unknown): unknown =>
  typeof action === "function" ? (action as Thunk)(dispatch) : action
);
const run = (thunk: unknown) => (thunk as Thunk)(dispatch);

const FCM_1 = { token: "test-fcm-token:1", tokenType: "fcm" } as const;
const FCM_2 = { token: "test-fcm-token:2", tokenType: "fcm" } as const;
const APNS = {
  token: "0123456789abcdef",
  tokenType: "apns",
  environment: "production",
} as const;
const LEGACY_FCM = "test-fcm-token:legacy";
const TOKENS_URL = "https://api.example.com/users/fcm-tokens";
const deleteCall = (token: string) => ({
  url: `${TOKENS_URL}?fcmToken=${encodeURIComponent(token)}`,
  method: "DELETE",
});
// The registration keeps the fcmToken query parameter the current backend requires,
// and adds the body the next backend reads the token type (and APNs environment) from.
const postUrl = (token: string) =>
  `${TOKENS_URL}?fcmToken=${encodeURIComponent(token)}`;
const register = (pushToken: typeof FCM_1 | typeof FCM_2 | typeof APNS) =>
  run(registerPushToken(pushToken));

// What axios throws when the request never reached the server.
const networkError = () =>
  Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
const serverError = (status = 500) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status },
  });

// A request whose answer the test hands out later.
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const flush = () => new Promise((r) => setImmediate(r));
type Entry = { token: string; userId: string | null; attempts: number };
const entries = (): Entry[] =>
  JSON.parse(mockStore["push-tokens-to-remove"] ?? "[]");
// The tokens waiting to be deleted, all of them the signed-in user's.
const tokensToRemove = (): string[] => {
  const list = entries();
  expect(list.every((e) => e.userId === USER_A)).toBe(true);
  return list.map((e) => e.token);
};
const storeTokensToRemove = (...tokens: (string | Partial<Entry>)[]) => {
  mockStore["push-tokens-to-remove"] = JSON.stringify(
    tokens.map((t) =>
      typeof t === "string"
        ? { token: t, userId: USER_A, attempts: 0 }
        : { userId: USER_A, attempts: 0, ...t }
    )
  );
};

beforeEach(() => {
  mockStore = {};
  mockState = { auth: { userId: USER_A } };
  mockApiRequest.mockReset();
  mockEnqueueForReconnect.mockReset();
  mockGetDevicePushToken.mockReset();
  mockRequestPermission.mockReset();
  dispatch.mockClear();
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("registerPushToken", () => {
  it("POSTs an FCM token with its type and no environment, and remembers it", async () => {
    mockApiRequest.mockResolvedValueOnce({ status: 200, data: {} });

    await register(FCM_1);

    expect(mockApiRequest).toHaveBeenCalledWith({
      url: postUrl(FCM_1.token),
      method: "POST",
      data: { token: FCM_1.token, tokenType: "fcm" },
    });
    expect(mockStore["last-sent-push-token"]).toBe(FCM_1.token);
  });

  it("POSTs an APNs token with its type and environment", async () => {
    mockApiRequest.mockResolvedValueOnce({ status: 200, data: {} });

    await register(APNS);

    expect(mockApiRequest).toHaveBeenCalledWith({
      url: postUrl(APNS.token),
      method: "POST",
      data: { token: APNS.token, tokenType: "apns", environment: "production" },
    });
  });

  // The current backend takes the token only as a required query parameter and answers
  // 400 without it; the next one prefers the body when both are present.
  it("sends the token both as the URL-encoded fcmToken query parameter and in the body", async () => {
    mockApiRequest.mockResolvedValueOnce({ status: 200, data: {} });

    await register(FCM_1);

    const [{ url, data }] = mockApiRequest.mock.calls[0];
    expect(url).toBe(`${TOKENS_URL}?fcmToken=test-fcm-token%3A1`);
    expect(data).toEqual({ token: FCM_1.token, tokenType: "fcm" });
  });

  it("does not remember a token the server refused", async () => {
    mockApiRequest.mockResolvedValueOnce({ status: 400, data: {} });

    await register(FCM_1);

    expect(mockStore["last-sent-push-token"]).toBeUndefined();
  });

  it("queues the same push for the next reconnect when it never reached the server", async () => {
    mockApiRequest.mockRejectedValueOnce(networkError());

    await register(APNS);

    expect(mockEnqueueForReconnect).toHaveBeenCalledTimes(1);
    const [, replay] = mockEnqueueForReconnect.mock.calls[0];

    mockApiRequest.mockResolvedValueOnce({ status: 200, data: {} });
    await replay();

    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(mockApiRequest.mock.calls[1][0]).toEqual(
      mockApiRequest.mock.calls[0][0]
    );
  });

  // Keyed by the push, not the token: a token that rotates while offline replaces
  // the one waiting, rather than queueing both.
  it("queues every token under one key", async () => {
    mockApiRequest.mockRejectedValue(networkError());

    await register(FCM_1);
    await register(FCM_2);

    const keys = mockEnqueueForReconnect.mock.calls.map(([key]) => key);
    expect(new Set(keys).size).toBe(1);
  });

  describe("overlapping registrations", () => {
    // A rotation starts a second sync while the first registration is still pending.
    it("does not let a late answer for an older token replace the newer token's record", async () => {
      const first = deferred<{ status: number; data: object }>();
      mockApiRequest
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({ status: 200, data: {} });

      const older = register(FCM_1);
      await register(FCM_2);
      first.resolve({ status: 200, data: {} });
      const result = await older;

      expect(mockStore["last-sent-push-token"]).toBe(FCM_2.token);
      expect(result).toEqual({ data: {}, superseded: true });
      // Registered all the same, so the next sync or sign-out deletes it.
      expect(tokensToRemove()).toEqual([FCM_1.token]);
    });

    it("records the newer token when the older answer arrives first", async () => {
      const second = deferred<{ status: number; data: object }>();
      mockApiRequest
        .mockReturnValueOnce(Promise.resolve({ status: 200, data: {} }))
        .mockReturnValueOnce(second.promise);

      const older = register(FCM_1);
      const newer = register(FCM_2);
      await older;
      second.resolve({ status: 200, data: {} });
      await newer;

      expect(mockStore["last-sent-push-token"]).toBe(FCM_2.token);
    });

    it("does not mark a token for removal when the newer registration is for the same token", async () => {
      const first = deferred<{ status: number; data: object }>();
      mockApiRequest
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({ status: 200, data: {} });

      const older = register(FCM_1);
      await register(FCM_1);
      first.resolve({ status: 200, data: {} });
      await older;

      expect(mockStore["last-sent-push-token"]).toBe(FCM_1.token);
      expect(mockStore["push-tokens-to-remove"]).toBeUndefined();
    });

    // Recorded after sign-out, it would stop the next user's sign-in from registering it.
    it("does not record a token whose answer arrives after sign-out started, and marks it for removal", async () => {
      const pending = deferred<{ status: number; data: object }>();
      mockApiRequest.mockReturnValueOnce(pending.promise);

      const registration = register(FCM_1);
      await run(clearLastSentPushToken());
      pending.resolve({ status: 200, data: {} });
      await registration;

      expect(mockStore["last-sent-push-token"]).toBeUndefined();
      expect(tokensToRemove()).toEqual([FCM_1.token]);
    });

    // The backend can hold both, and only the record says which tokens to delete.
    it("marks the token it replaces for removal", async () => {
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });

      await register(FCM_1);
      await register(FCM_2);

      expect(mockStore["last-sent-push-token"]).toBe(FCM_2.token);
      expect(tokensToRemove()).toEqual([FCM_1.token]);
    });

    it("deletes a replaced token and the current one at the next sign-out and sign-in", async () => {
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      await register(FCM_1);
      await register(FCM_2);

      mockApiRequest.mockReset();
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      await run(disablePushToken());
      await run(clearLastSentPushToken());

      expect(mockApiRequest.mock.calls.map(([c]) => c.url).sort()).toEqual(
        [deleteCall(FCM_1.token).url, deleteCall(FCM_2.token).url].sort()
      );
      expect(mockStore).toEqual({});
    });

    // An older registration that passed its check, then waited on storage while a
    // newer one completed, must not write over it: the record step runs alone.
    it("does not let an older registration paused mid-record write over a newer one", async () => {
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      const write = deferred<void>();
      const { setItemAsync } = jest.requireMock("expo-secure-store");
      (setItemAsync as jest.Mock).mockImplementationOnce(
        async (key: string, value: string) => {
          await write.promise;
          mockStore[key] = value;
        }
      );
      const finished: string[] = [];

      const older = register(FCM_1).then((r) => {
        finished.push(FCM_1.token);
        return r;
      });
      await flush();
      const newer = register(FCM_2).then((r) => {
        finished.push(FCM_2.token);
        return r;
      });
      await flush();
      write.resolve();
      const [olderResult, newerResult] = await Promise.all([older, newer]);

      expect(mockStore["last-sent-push-token"]).toBe(FCM_2.token);
      expect(tokensToRemove()).toEqual([FCM_1.token]);
      // The reducer applies them in this order, so it ends on the newer token.
      expect(finished).toEqual([FCM_1.token, FCM_2.token]);
      expect(newerResult).toEqual({ data: {}, superseded: false });
      expect(olderResult).toEqual({ data: {}, superseded: false });
    });

    it("does not let a registration paused mid-record write after sign-out cleared the record", async () => {
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      const write = deferred<void>();
      const { setItemAsync } = jest.requireMock("expo-secure-store");
      (setItemAsync as jest.Mock).mockImplementationOnce(
        async (key: string, value: string) => {
          await write.promise;
          mockStore[key] = value;
        }
      );

      const registration = register(FCM_1);
      await flush();
      const signOut = run(clearLastSentPushToken());
      await flush();
      write.resolve();
      await Promise.all([registration, signOut]);

      expect(mockStore["last-sent-push-token"]).toBeUndefined();
      expect(tokensToRemove()).toEqual([FCM_1.token]);
    });

    // The owner is the user who registered it, even when sign-out cleared it meanwhile.
    it("marks a token answered after sign-out as the registering user's", async () => {
      const pending = deferred<{ status: number; data: object }>();
      mockApiRequest.mockReturnValueOnce(pending.promise);

      const registration = register(FCM_1);
      await run(clearLastSentPushToken());
      mockState = { auth: { userId: null } };
      pending.resolve({ status: 200, data: {} });
      await registration;

      expect(entries()).toEqual([{ token: FCM_1.token, userId: USER_A, attempts: 0 }]);
    });

    it("rejects without queueing a retry when the token cannot be recorded", async () => {
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      const { setItemAsync } = jest.requireMock("expo-secure-store");
      (setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("keychain"));

      const result = await register(FCM_1);

      expect(result).toEqual({ rejected: "Failed to record push token" });
      expect(mockEnqueueForReconnect).not.toHaveBeenCalled();
    });
  });

  it("does not queue a push the server answered and refused", async () => {
    mockApiRequest.mockRejectedValueOnce(serverError());

    await register(FCM_1);

    expect(mockEnqueueForReconnect).not.toHaveBeenCalled();
  });
});

describe("syncPushToken", () => {
  const posts = () =>
    mockApiRequest.mock.calls.filter(([config]) => config.method === "POST");
  const deletes = () =>
    mockApiRequest.mock.calls.filter(([config]) => config.method === "DELETE");

  beforeEach(() => {
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });
  });

  it("asks for permission and registers a new token on sign-in", async () => {
    mockGetDevicePushToken.mockResolvedValue(APNS);

    await run(syncPushToken({ prompt: true }));

    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([
      [{ url: postUrl(APNS.token), method: "POST", data: { token: APNS.token, tokenType: "apns", environment: "production" } }],
    ]);
  });

  it("does not register a token that is unchanged since the last registration", async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockGetDevicePushToken.mockResolvedValue(FCM_1);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  it("registers a token that changed", async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockGetDevicePushToken.mockResolvedValue(FCM_2);

    await run(syncPushToken({ prompt: true }));

    expect(posts()).toEqual([
      [{ url: postUrl(FCM_2.token), method: "POST", data: { token: FCM_2.token, tokenType: "fcm" } }],
    ]);
    expect(mockStore["last-sent-push-token"]).toBe(FCM_2.token);
  });

  // getDevicePushToken answers null when permission is denied, the token cannot be
  // fetched or an APNs environment is unknown (see push-notification.test.ts).
  it("registers nothing, and keeps a legacy token, when there is no token", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockGetDevicePushToken.mockResolvedValue(null);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest).not.toHaveBeenCalled();
    expect(mockStore["last-sent-fcm-token"]).toBe(LEGACY_FCM);
  });

  describe("token rotation (addPushTokenListener)", () => {
    it("registers the delivered token without fetching or prompting", async () => {
      mockStore["last-sent-push-token"] = FCM_1.token;

      await run(syncPushToken({ prompt: false, pushToken: FCM_2 }));

      expect(mockRequestPermission).not.toHaveBeenCalled();
      expect(mockGetDevicePushToken).not.toHaveBeenCalled();
      expect(posts()).toHaveLength(1);
      expect(posts()[0][0].data).toEqual({ token: FCM_2.token, tokenType: "fcm" });
    });

    it("ignores a delivered token that is already registered", async () => {
      mockStore["last-sent-push-token"] = FCM_1.token;

      await run(syncPushToken({ prompt: false, pushToken: FCM_1 }));

      expect(mockApiRequest).not.toHaveBeenCalled();
    });
  });

  describe("legacy FCM token (RNFirebase messaging builds)", () => {
    // RNFirebase registered an FCM token for iOS too; the APNs token replaces it, and
    // leaving it would get every push twice (once through FCM, once through APNs).
    it("iOS: deletes the legacy FCM token once, then registers the APNs token", async () => {
      mockStore["last-sent-fcm-token"] = LEGACY_FCM;
      mockGetDevicePushToken.mockResolvedValue(APNS);

      await run(syncPushToken({ prompt: true }));
      await run(syncPushToken({ prompt: true }));

      expect(mockApiRequest.mock.calls.map(([c]) => c.method)).toEqual(["DELETE", "POST"]);
      expect(deletes()[0][0]).toEqual(deleteCall(LEGACY_FCM));
      expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
    });

    // On Android the device token is the FCM token RNFirebase registered: deleting it
    // would only drop a working registration. Re-registering adds its type.
    it("Android: keeps a legacy token equal to the device token and re-registers it with its type", async () => {
      mockStore["last-sent-fcm-token"] = FCM_1.token;
      mockGetDevicePushToken.mockResolvedValue(FCM_1);

      await run(syncPushToken({ prompt: true }));

      expect(deletes()).toEqual([]);
      expect(posts()).toEqual([
        [{ url: postUrl(FCM_1.token), method: "POST", data: { token: FCM_1.token, tokenType: "fcm" } }],
      ]);
      expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
    });

    // Until the typed registration succeeds the legacy key is the only record of the
    // registration RNFirebase made; without it sign-out would not unregister the device.
    it.each([
      ["the server refuses", () => mockApiRequest.mockResolvedValue({ status: 500 })],
      ["the network is down", () => mockApiRequest.mockRejectedValue(networkError())],
    ])("Android: keeps a legacy token equal to the device token when its registration fails (%s), so sign-out still deletes it", async (_, arrange) => {
      mockStore["last-sent-fcm-token"] = FCM_1.token;
      mockGetDevicePushToken.mockResolvedValue(FCM_1);
      arrange();

      await run(syncPushToken({ prompt: true }));

      expect(mockStore["last-sent-fcm-token"]).toBe(FCM_1.token);
      expect(mockStore["last-sent-push-token"]).toBeUndefined();

      mockApiRequest.mockReset();
      mockApiRequest.mockResolvedValue({ status: 200, data: {} });
      await run(disablePushToken());

      expect(deletes()).toEqual([[deleteCall(FCM_1.token)]]);
    });

    it("Android: deletes a legacy token that differs from the device token", async () => {
      mockStore["last-sent-fcm-token"] = LEGACY_FCM;
      mockGetDevicePushToken.mockResolvedValue(FCM_1);

      await run(syncPushToken({ prompt: true }));

      expect(deletes()).toEqual([[deleteCall(LEGACY_FCM)]]);
    });
  });
});

describe("cleanupLegacyFcmToken", () => {
  const cleanup = (currentToken = APNS.token) =>
    run(cleanupLegacyFcmToken({ currentToken }));

  it("does nothing on a device that never registered an FCM token", async () => {
    await cleanup();

    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  it("URL-encodes the legacy token", async () => {
    mockStore["last-sent-fcm-token"] = "test:token/with+chars";
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await cleanup();

    expect(mockApiRequest).toHaveBeenCalledWith({
      url: `${TOKENS_URL}?fcmToken=test%3Atoken%2Fwith%2Bchars`,
      method: "DELETE",
    });
  });

  // Deleted, or the backend no longer knows it: either way there is nothing left to retire.
  it.each([
    ["deletes it", () => mockApiRequest.mockResolvedValue({ status: 200, data: {} })],
    ["answers 404", () => mockApiRequest.mockResolvedValue({ status: 404 })],
    ["rejects with 404", () => mockApiRequest.mockRejectedValue(serverError(404))],
  ])("forgets the token and never retries when the server %s", async (_, arrange) => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    arrange();

    await cleanup();
    await cleanup();

    expect(mockApiRequest).toHaveBeenCalledTimes(1);
    expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
  });

  // The token may still be registered: a later attempt deletes it.
  it.each([500, 503, 401, 403])(
    "logs, keeps the token and retries next time when the server answers %i",
    async (status) => {
      mockStore["last-sent-fcm-token"] = LEGACY_FCM;
      mockApiRequest
        .mockResolvedValueOnce({ status })
        .mockRejectedValueOnce(serverError(status))
        .mockResolvedValueOnce({ status: 200, data: {} });

      await expect(cleanup()).resolves.not.toThrow();
      await expect(cleanup()).resolves.not.toThrow();
      expect(mockStore["last-sent-fcm-token"]).toBe(LEGACY_FCM);
      expect(console.warn).toHaveBeenCalled();

      await cleanup();

      expect(mockApiRequest).toHaveBeenCalledTimes(3);
      expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
    }
  );

  // Nothing reached the backend (offline, or apiRequest had no session to send), so
  // the next launch tries again.
  it.each([
    ["the network is down", () => mockApiRequest.mockRejectedValue(networkError())],
    ["there is no session", () => mockApiRequest.mockResolvedValue(undefined)],
  ])("keeps the token for a later attempt when %s", async (_, arrange) => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    arrange();

    await cleanup();

    expect(mockStore["last-sent-fcm-token"]).toBe(LEGACY_FCM);
  });
});

describe("disablePushToken (sign-out)", () => {
  it("deletes the registered raw token, URL-encoded", async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await run(disablePushToken());

    expect(mockApiRequest.mock.calls).toEqual([[deleteCall(FCM_1.token)]]);
    expect(deleteCall(FCM_1.token).url).toBe(`${TOKENS_URL}?fcmToken=test-fcm-token%3A1`);
  });

  it("also deletes a different legacy FCM token still on record", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockStore["last-sent-push-token"] = APNS.token;
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await run(disablePushToken());

    expect(mockApiRequest.mock.calls.map(([c]) => c.url).sort()).toEqual(
      [deleteCall(LEGACY_FCM).url, deleteCall(APNS.token).url].sort()
    );
  });

  // signOut waits only so long before endSession clears the access token the request
  // needs: a slow legacy DELETE must not hold the current token's DELETE back.
  it("sends the current token's DELETE without waiting for the legacy one", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockStore["last-sent-push-token"] = APNS.token;
    const legacy = deferred<{ status: number }>();
    mockApiRequest.mockImplementation(({ url }: { url: string }) =>
      url === deleteCall(LEGACY_FCM).url
        ? legacy.promise
        : Promise.resolve({ status: 200, data: {} })
    );

    const disabling = run(disablePushToken());
    await flush();

    expect(mockApiRequest.mock.calls.map(([c]) => c.url)).toContain(
      deleteCall(APNS.token).url
    );

    legacy.resolve({ status: 200 });
    await disabling;
    expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
  });

  it.each([
    ["deletes it", () => mockApiRequest.mockResolvedValue({ status: 200, data: {} })],
    ["answers 404", () => mockApiRequest.mockResolvedValue({ status: 404 })],
    ["rejects with 404", () => mockApiRequest.mockRejectedValue(serverError(404))],
  ])("forgets the token, leaving nothing to retry, when the server %s", async (_, arrange) => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    arrange();

    await run(disablePushToken());
    await run(clearLastSentPushToken());

    expect(mockStore).toEqual({});
  });

  it.each([
    ["the server refuses", () => mockApiRequest.mockResolvedValue({ status: 500 })],
    ["the network is down", () => mockApiRequest.mockRejectedValue(networkError())],
    ["there is no session", () => mockApiRequest.mockResolvedValue(undefined)],
  ])("keeps the token for the next sign-in to delete when %s", async (_, arrange) => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    arrange();

    await run(disablePushToken());
    await run(clearLastSentPushToken());

    expect(mockStore["last-sent-push-token"]).toBeUndefined();
    expect(tokensToRemove()).toEqual([FCM_1.token]);
  });

  it("retries a token an earlier sign-out could not remove", async () => {
    storeTokensToRemove(FCM_2.token);
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await run(disablePushToken());

    expect(mockApiRequest.mock.calls.map(([c]) => c.url).sort()).toEqual(
      [deleteCall(FCM_1.token).url, deleteCall(FCM_2.token).url].sort()
    );
    expect(mockStore).toEqual({});
  });

  it("deletes a legacy token only once when it is the registered token", async () => {
    mockStore["last-sent-fcm-token"] = FCM_1.token;
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await run(disablePushToken());

    expect(mockApiRequest.mock.calls).toEqual([[deleteCall(FCM_1.token)]]);
  });

  // A build that signed in before this update and never registered a typed token.
  it("deletes a legacy token when no new token was registered", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    const result = await run(disablePushToken());

    expect(mockApiRequest.mock.calls).toEqual([[deleteCall(LEGACY_FCM)]]);
    expect(result).toEqual({ rejected: "No push token found" });
  });

  it("calls nothing when no token was registered", async () => {
    const result = await run(disablePushToken());

    expect(mockApiRequest).not.toHaveBeenCalled();
    expect(result).toEqual({ rejected: "No push token found" });
  });
});

describe("clearLastSentPushToken", () => {
  // Still recorded means sign-out could not confirm the backend removed it. Kept as
  // LAST_SENT_PUSH_TOKEN, the next sign-in would skip registering the same token for
  // the new user; forgotten, nothing would ever retry the DELETE.
  it("moves the still-recorded tokens, legacy included, to the removal list as the user's", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockStore["last-sent-push-token"] = FCM_1.token;
    storeTokensToRemove(FCM_2.token);

    await run(clearLastSentPushToken());

    expect(mockStore["last-sent-push-token"]).toBeUndefined();
    expect(mockStore["last-sent-fcm-token"]).toBeUndefined();
    expect(tokensToRemove()).toEqual([FCM_2.token, FCM_1.token, LEGACY_FCM]);
  });

  it("lists a token once when the legacy token is the recorded one", async () => {
    mockStore["last-sent-fcm-token"] = FCM_1.token;
    mockStore["last-sent-push-token"] = FCM_1.token;

    await run(clearLastSentPushToken());

    expect(tokensToRemove()).toEqual([FCM_1.token]);
  });

  // Deleting the records without the list holding them would lose the only way to
  // retry their removal.
  it("keeps the records when the removal list cannot be written", async () => {
    mockStore["last-sent-fcm-token"] = LEGACY_FCM;
    mockStore["last-sent-push-token"] = FCM_1.token;
    const { setItemAsync } = jest.requireMock("expo-secure-store");
    (setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("keychain"));

    await run(clearLastSentPushToken());

    expect(mockStore).toEqual({
      "last-sent-push-token": FCM_1.token,
      "last-sent-fcm-token": LEGACY_FCM,
    });
    expect(console.error).toHaveBeenCalled();
  });

  // Each read-modify-write runs alone: two at once used to both read the same list,
  // and the second write dropped the first token.
  it("keeps both tokens when a late registration lists one while sign-out lists another", async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    const pending = deferred<{ status: number; data: object }>();
    mockApiRequest.mockReturnValueOnce(pending.promise);
    // Sign-out's read of the list waits, so the registration's update comes in between.
    const { getItemAsync } = jest.requireMock("expo-secure-store");
    const read = (getItemAsync as jest.Mock).getMockImplementation();
    const gate = deferred<void>();
    let held = false;
    (getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
      const value = mockStore[key] ?? null;
      if (key === "push-tokens-to-remove" && !held) {
        held = true;
        await gate.promise;
      }
      return value;
    });

    try {
      const registration = register(FCM_2);
      await flush();
      const signOut = run(clearLastSentPushToken());
      await flush();
      pending.resolve({ status: 200, data: {} });
      await flush();
      gate.resolve();
      await Promise.all([registration, signOut]);
    } finally {
      (getItemAsync as jest.Mock).mockImplementation(read);
    }

    expect(held).toBe(true);
    expect(tokensToRemove().sort()).toEqual([FCM_1.token, FCM_2.token].sort());
  });

  it("keeps at most the 10 latest tokens", async () => {
    storeTokensToRemove(...Array.from({ length: 10 }, (_, i) => `test-token:${i}`));
    mockStore["last-sent-push-token"] = FCM_1.token;

    await run(clearLastSentPushToken());

    const list = tokensToRemove();
    expect(list).toHaveLength(10);
    expect(list[0]).toBe("test-token:1");
    expect(list[9]).toBe(FCM_1.token);
  });

  it("leaves nothing behind when no token is recorded", async () => {
    await run(clearLastSentPushToken());

    expect(mockStore).toEqual({});
  });
});

describe("retryPushTokenRemovals", () => {
  const retry = (currentToken: string = APNS.token) =>
    run(retryPushTokenRemovals({ currentToken }));

  it("deletes each token and forgets the ones the server removed or does not know", async () => {
    storeTokensToRemove(FCM_1.token, FCM_2.token, LEGACY_FCM);
    mockApiRequest.mockImplementation(({ url }: { url: string }) =>
      Promise.resolve(
        url === deleteCall(FCM_1.token).url
          ? { status: 200, data: {} }
          : url === deleteCall(FCM_2.token).url
            ? { status: 404 }
            : { status: 500 }
      )
    );

    await retry();

    expect(mockApiRequest).toHaveBeenCalledTimes(3);
    expect(tokensToRemove()).toEqual([LEGACY_FCM]);
  });

  it("keeps every token when the network is down", async () => {
    storeTokensToRemove(FCM_1.token);
    mockApiRequest.mockRejectedValue(networkError());

    await retry();

    expect(tokensToRemove()).toEqual([FCM_1.token]);
  });

  it("does not delete the token the device registers now", async () => {
    storeTokensToRemove(FCM_1.token);

    await retry(FCM_1.token);

    expect(mockApiRequest).not.toHaveBeenCalled();
    expect(tokensToRemove()).toEqual([FCM_1.token]);
  });

  // The backend deletes a token only for the user it belongs to, and answers 500 to
  // anyone else: another user's token waits for that user.
  it("deletes only the signed-in user's tokens", async () => {
    storeTokensToRemove({ token: FCM_1.token, userId: USER_B }, FCM_2.token);
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });

    await retry();

    expect(mockApiRequest.mock.calls).toEqual([[deleteCall(FCM_2.token)]]);
    expect(entries()).toEqual([{ token: FCM_1.token, userId: USER_B, attempts: 0 }]);

    mockState = { auth: { userId: USER_B } };
    await retry();

    expect(mockApiRequest).toHaveBeenLastCalledWith(deleteCall(FCM_1.token));
    expect(mockStore["push-tokens-to-remove"]).toBeUndefined();
  });

  it("retries nothing when no one is signed in", async () => {
    storeTokensToRemove(FCM_1.token);
    mockState = { auth: { userId: null } };

    await retry();

    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  // The backend also answers 500 for a token it no longer holds (a DELETE that timed
  // out on the device but went through), so a refusal cannot be retried forever.
  it("drops a token after three refusals, not counting requests that never arrived", async () => {
    storeTokensToRemove(FCM_1.token);
    mockApiRequest
      .mockResolvedValueOnce({ status: 500 })
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(serverError(500));

    for (let i = 0; i < 4; i++) await retry();
    expect(entries()).toEqual([{ token: FCM_1.token, userId: USER_A, attempts: 2 }]);

    mockApiRequest.mockResolvedValueOnce({ status: 500 });
    await retry();

    expect(mockStore["push-tokens-to-remove"]).toBeUndefined();
  });

  it("ignores a malformed list", async () => {
    mockStore["push-tokens-to-remove"] = "not json";

    await expect(retry()).resolves.not.toThrow();
    expect(mockApiRequest).not.toHaveBeenCalled();
  });
});

describe("sign-out that could not remove the token, then the same user signs in", () => {
  beforeEach(async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockApiRequest.mockResolvedValue({ status: 500 });
    await run(disablePushToken());
    await run(clearLastSentPushToken());
    mockApiRequest.mockReset();
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });
  });

  it("deletes the old token and registers the new one", async () => {
    mockGetDevicePushToken.mockResolvedValue(FCM_2);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest.mock.calls.map(([c]) => [c.method, c.url])).toEqual([
      ["DELETE", deleteCall(FCM_1.token).url],
      ["POST", postUrl(FCM_2.token)],
    ]);
    expect(mockStore).toEqual({ "last-sent-push-token": FCM_2.token });
  });

  // Not the new user's registration: the same device token is registered for them,
  // which takes it off the list.
  it("registers the same token again rather than taking it as already registered", async () => {
    mockGetDevicePushToken.mockResolvedValue(FCM_1);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest.mock.calls.map(([c]) => [c.method, c.url])).toEqual([
      ["POST", postUrl(FCM_1.token)],
    ]);
    expect(mockStore).toEqual({ "last-sent-push-token": FCM_1.token });
  });
});


describe("sign-out that could not remove the token, then another user signs in", () => {
  beforeEach(async () => {
    mockStore["last-sent-push-token"] = FCM_1.token;
    mockApiRequest.mockResolvedValue({ status: 500 });
    await run(disablePushToken());
    await run(clearLastSentPushToken());
    mockApiRequest.mockReset();
    mockApiRequest.mockResolvedValue({ status: 200, data: {} });
    mockState = { auth: { userId: USER_B } };
  });

  // Their session cannot delete user A's token (the backend would answer 500 every
  // time), so it waits for user A.
  it("does not try to delete the first user's token", async () => {
    mockGetDevicePushToken.mockResolvedValue(FCM_2);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest.mock.calls.map(([c]) => [c.method, c.url])).toEqual([
      ["POST", postUrl(FCM_2.token)],
    ]);
    expect(entries()).toEqual([{ token: FCM_1.token, userId: USER_A, attempts: 0 }]);
  });

  it("registers the same device token for them, keeping the first user's record", async () => {
    mockGetDevicePushToken.mockResolvedValue(FCM_1);

    await run(syncPushToken({ prompt: true }));

    expect(mockApiRequest.mock.calls.map(([c]) => [c.method, c.url])).toEqual([
      ["POST", postUrl(FCM_1.token)],
    ]);
    expect(mockStore["last-sent-push-token"]).toBe(FCM_1.token);
    expect(entries()).toEqual([{ token: FCM_1.token, userId: USER_A, attempts: 0 }]);
  });
});
