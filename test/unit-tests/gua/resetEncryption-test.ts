/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { webcrypto } from "node:crypto";
import {
    type AuthDict,
    ClientEvent,
    createClient,
    type ICreateClientOpts,
    type MatrixClient,
    MatrixEvent,
} from "matrix-js-sdk/src/matrix";
import { sleep } from "matrix-js-sdk/src/utils";

// The browser build of this package streams its wasm file over HTTP, which jsdom cannot do.
jest.mock("@matrix-org/matrix-sdk-crypto-wasm", () =>
    jest.requireActual("../../../node_modules/@matrix-org/matrix-sdk-crypto-wasm/node.cjs"),
);

const USER = "@alice:example.org";
const DEVICE = "ALICEDEVICE";

type Json = Record<string, any>;

/** The parts of a homeserver that a reset touches. New signing keys are refused until `approved` is set. */
class FakeHomeserver {
    public approved = true;
    public staleKeyQueries = 0;
    public deviceKeys: Json = {};
    public signingKeys: Json = {};
    public backups = new Map<string, Json>();
    public accountData = new Map<string, Json>();
    public log: string[] = [];
    public client?: MatrixClient;
    private lastBackup = 0;
    private previousSigningKeys: Json = {};

    public fetch: ICreateClientOpts["fetchFn"] = async (input, init) => {
        const path = decodeURIComponent(new URL(input as string | URL).pathname).replace(/^.*\/(v3|unstable)\//, "");
        const method = init?.method ?? "GET";
        const [status, body] = this.handle(method, path, init?.body ? JSON.parse(init.body as string) : {});
        this.log.push(`${method} ${path} ${status}`);
        return {
            ok: status === 200,
            status,
            headers: new Headers({ "content-type": "application/json" }),
            json: async () => body,
            text: async () => JSON.stringify(body),
        } as Response;
    };

    /** What a user would lose. */
    public snapshot(): Json {
        const { backups, accountData, signingKeys } = this;
        return JSON.parse(JSON.stringify({ backups: [...backups], accountData: [...accountData], signingKeys }));
    }

    private handle(method: string, path: string, body: Json): [number, Json] {
        const notFound: [number, Json] = [404, { errcode: "M_NOT_FOUND", error: "Not found" }];
        const currentBackup = [...this.backups.values()].pop();
        switch (`${method} ${path}`) {
            case "POST keys/upload":
                if (body.device_keys) this.deviceKeys = body.device_keys;
                return [200, { one_time_key_counts: { signed_curve25519: 50 } }];
            case "POST keys/query": {
                const keys = this.staleKeyQueries-- > 0 ? this.previousSigningKeys : this.signingKeys;
                const response: Json = { device_keys: { [USER]: { [DEVICE]: this.deviceKeys } } };
                for (const [name, key] of Object.entries(keys)) response[`${name}s`] = { [USER]: key };
                return [200, response];
            }
            case "POST keys/device_signing/upload": {
                if (!this.approved) {
                    return [401, { session: "s", params: {}, flows: [{ stages: ["org.matrix.cross_signing_reset"] }] }];
                }
                const { auth, ...keys } = body;
                this.previousSigningKeys = this.signingKeys;
                this.signingKeys = keys;
                return [200, {}];
            }
            case "POST keys/signatures/upload":
                for (const signed of Object.values<Json>(body[USER])) {
                    if (signed.device_id !== DEVICE) continue;
                    Object.assign(this.deviceKeys.signatures[USER], signed.signatures[USER]);
                }
                return [200, { failures: {} }];
            case "GET room_keys/version":
                return currentBackup ? [200, currentBackup] : notFound;
            case "POST room_keys/version": {
                const version = String(++this.lastBackup);
                this.backups.set(version, { ...body, version, count: 0, etag: "0" });
                return [200, { version }];
            }
        }
        if (method === "DELETE" && path.startsWith("room_keys/version/")) {
            return this.backups.delete(path.split("/").pop()!) ? [200, {}] : notFound;
        }
        if (path.includes("/account_data/")) {
            const type = path.split("/").pop()!;
            if (method === "GET") return this.accountData.has(type) ? [200, this.accountData.get(type)!] : notFound;
            this.accountData.set(type, body);
            this.client?.emit(ClientEvent.AccountData, new MatrixEvent({ type, content: body }));
            return [200, {}];
        }
        return notFound;
    }
}

describe("resetting encryption", () => {
    let server: FakeHomeserver;
    let client: MatrixClient;
    let recoveryKey: Uint8Array<ArrayBuffer>;

    beforeAll(() => {
        Object.defineProperty(globalThis.crypto, "subtle", { value: webcrypto.subtle, configurable: true });
    });

    beforeEach(async () => {
        server = new FakeHomeserver();
        client = createClient({
            baseUrl: "https://example.org",
            userId: USER,
            deviceId: DEVICE,
            accessToken: "token",
            fetchFn: server.fetch,
            cryptoCallbacks: {
                getSecretStorageKey: async ({ keys }) => [Object.keys(keys)[0], recoveryKey],
            },
        });
        server.client = client;

        // Set up as a user with a backup and a recovery key.
        await client.initRustCrypto({ useIndexedDB: false });
        const crypto = client.getCrypto()!;
        await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: (makeRequest) => makeRequest(null) });
        await crypto.bootstrapSecretStorage({
            setupNewSecretStorage: true,
            setupNewKeyBackup: true,
            createSecretStorageKey: async () => {
                const key = await crypto.createRecoveryKeyFromPassphrase();
                recoveryKey = key.privateKey;
                return key;
            },
        });
        expect([...server.backups.keys()]).toEqual(["1"]);
        expect(await isDeviceVerified()).toBe(true);
        server.log = [];
    });

    afterEach(() => client.stopClient());

    /** Whether this device is signed by the account, going by what the server returns now. */
    async function isDeviceVerified(): Promise<boolean | undefined> {
        const crypto = client.getCrypto()!;
        await crypto.userHasCrossSigningKeys(USER, true);
        return (await crypto.getDeviceVerificationStatus(USER, DEVICE))?.crossSigningVerified;
    }

    /** Everything is as it was, on the server and in this browser. */
    async function expectNothingLost(before: Json): Promise<void> {
        expect(server.snapshot()).toEqual(before);
        expect(server.log.filter((line) => /^(DELETE|PUT) /.test(line))).toEqual([]);
        expect((await client.getCrypto()!.getCrossSigningStatus()).privateKeysCachedLocally).toEqual({
            masterKey: true,
            selfSigningKey: true,
            userSigningKey: true,
        });
        expect(await isDeviceVerified()).toBe(true);
    }

    it.each([
        ["is cancelled", async () => Promise.reject(new Error("cancelled"))],
        ["is refused", (makeRequest: (auth: AuthDict | null) => Promise<void>) => makeRequest({})],
    ])("keeps the backup and the recovery key when the approval %s", async (_, authCallback) => {
        const before = server.snapshot();
        server.approved = false;

        await expect(client.getCrypto()!.resetEncryption(authCallback)).rejects.toThrow();

        await expectNothingLost(before);
    });

    it("changes nothing while it waits for the approval", async () => {
        const before = server.snapshot();
        server.approved = false;

        const approval = Promise.withResolvers<void>();
        const reset = client.getCrypto()!.resetEncryption(async (makeRequest) => {
            await makeRequest(null).catch(() => approval.promise);
            await makeRequest({});
        });
        await sleep(200);
        expect(server.log).toEqual(["POST keys/device_signing/upload 401"]);
        await expectNothingLost(before);

        server.approved = true;
        approval.resolve();
        await reset;
        expect([...server.backups.keys()]).toEqual(["2"]);
    });

    it("replaces everything once approved, and uploads the new keys before it deletes anything", async () => {
        const before = server.snapshot();

        await client.getCrypto()!.resetEncryption((makeRequest) => makeRequest(null));

        const uploaded = server.log.indexOf("POST keys/device_signing/upload 200");
        const firstLoss = server.log.findIndex((line) => /^(DELETE|PUT) /.test(line));
        expect(uploaded).toBeGreaterThan(-1);
        expect(firstLoss).toBeGreaterThan(uploaded);

        expect([...server.backups.keys()]).toEqual(["2"]);
        expect(server.accountData.get("m.secret_storage.default_key")).toEqual({});
        expect(server.signingKeys.master_key.keys).not.toEqual(before.signingKeys.master_key.keys);

        // Other devices can check this one against the new keys.
        const [selfSigningKeyId] = Object.keys(server.signingKeys.self_signing_key.keys);
        expect(Object.keys(server.deviceKeys.signatures[USER])).toContain(selfSigningKeyId);

        expect((await client.getCrypto()!.getCrossSigningStatus()).privateKeysCachedLocally.masterKey).toBe(true);
        expect(await isDeviceVerified()).toBe(true);
    });

    it("waits until the server returns the new keys", async () => {
        server.staleKeyQueries = 1;

        await client.getCrypto()!.resetEncryption((makeRequest) => makeRequest(null));

        expect([...server.backups.keys()]).toEqual(["2"]);
        expect((await client.getCrypto()!.getCrossSigningStatus()).privateKeysCachedLocally.masterKey).toBe(true);
        expect(await isDeviceVerified()).toBe(true);
    });
});
