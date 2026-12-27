/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { webcrypto } from "node:crypto";
import encrypt from "matrix-encrypt-attachment";
import { type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";
import { type CryptoApi } from "matrix-js-sdk/src/crypto-api";
import { mocked } from "jest-mock";

import { GifRefusedError, sendSeenGif } from "../../../../src/gua/expressions/senders";
import { createThumbnail } from "../../../../src/utils/image-media";
import { stubClient } from "../../../test-utils";

jest.mock("../../../../src/utils/image-media", () => ({
    ...jest.requireActual("../../../../src/utils/image-media"),
    createThumbnail: jest.fn(),
}));

// Jest does not find the default export of this module by itself.
jest.mock("matrix-encrypt-attachment", () => ({
    __esModule: true,
    default: jest.requireActual("matrix-encrypt-attachment"),
}));

const ORIGINAL = "mxc://gua.global/original";
const ENCRYPTED_ROOM = "!encrypted:gua.global";
const OPEN_ROOM = "!open:gua.global";
const ANIMATED_WEBP = new Uint8Array([...Buffer.from("RIFF    WEBPVP8X    "), 0x02, 1, 2, 3]);
const STILL_WEBP = new Uint8Array([...Buffer.from("RIFF    WEBPVP8X    "), 0, 1, 2, 3]);
const INFO = { w: 200, h: 100, size: 24, mimetype: "image/webp", is_animated: true };

describe("sendSeenGif", () => {
    const realCrypto = window.crypto;
    const realCreateObjectUrl = URL.createObjectURL;
    const realRevokeObjectUrl = URL.revokeObjectURL;
    let client: MatrixClient;
    let fetch: jest.SpyInstance;
    let uploads: Blob[];

    beforeEach(() => {
        Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
        URL.createObjectURL = jest.fn(() => "blob:gif");
        URL.revokeObjectURL = jest.fn();
        HTMLImageElement.prototype.decode = async () => {};
        client = stubClient();
        uploads = [];
        mocked(client.uploadContent).mockImplementation(async (file) => ({
            content_uri: `mxc://gua.global/new${uploads.push(file as Blob)}`,
        }));
        jest.spyOn(client, "getCrypto").mockReturnValue({
            isEncryptionEnabledInRoom: async (roomId: string) => roomId === ENCRYPTED_ROOM,
        } as unknown as CryptoApi);
        mocked(createThumbnail).mockResolvedValue({
            info: {
                "thumbnail_info": { w: 200, h: 100, mimetype: "image/jpeg", size: 5 },
                "w": 200,
                "h": 100,
                "xyz.amorgan.blurhash": "blur",
            },
            thumbnail: new Blob(["still"], { type: "image/jpeg" }),
        });
        fetch = jest.spyOn(window, "fetch");
    });

    afterEach(() => {
        Object.defineProperty(window, "crypto", { value: realCrypto, configurable: true });
        URL.createObjectURL = realCreateObjectUrl;
        URL.revokeObjectURL = realRevokeObjectUrl;
        Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
        jest.restoreAllMocks();
    });

    /** A message with a GIF whose file is on the homeserver. */
    async function message(roomId: string, bytes = ANIMATED_WEBP, info: object = INFO): Promise<MatrixEvent> {
        let served: ArrayBuffer | Uint8Array = bytes;
        let source: object = { url: ORIGINAL };
        if (roomId === ENCRYPTED_ROOM) {
            const encrypted = await encrypt.encryptAttachment(bytes.buffer);
            served = encrypted.data;
            source = { file: { ...encrypted.info, url: ORIGINAL } };
        }
        fetch.mockImplementation(async () => ({
            ok: true,
            blob: async () => new Blob([served]),
            arrayBuffer: async () => served,
        }));
        return new MatrixEvent({
            type: "m.room.message",
            event_id: "$original",
            room_id: roomId,
            sender: "@ana:gua.global",
            content: { msgtype: "m.image", body: "my cat at home", filename: "IMG_1234.webp", info, ...source },
        });
    }

    function sent(): Record<string, any> {
        expect(client.sendEvent).toHaveBeenCalledTimes(1);
        return mocked(client.sendEvent).mock.calls[0][3];
    }

    it("sends a GIF of an encrypted chat into one that is not, as a new file", async () => {
        const event = await message(ENCRYPTED_ROOM);
        await sendSeenGif(client, { roomId: OPEN_ROOM }, event);

        expect(sent()).toEqual({
            msgtype: "m.image",
            body: "GIF.webp",
            info: {
                "w": 200,
                "h": 100,
                "is_animated": true,
                "org.matrix.msc4230.is_animated": true,
                "mimetype": "image/webp",
                "size": ANIMATED_WEBP.length,
                "thumbnail_info": { w: 200, h: 100, mimetype: "image/jpeg", size: 5 },
                "thumbnail_url": "mxc://gua.global/new1",
                "xyz.amorgan.blurhash": "blur",
            },
            url: "mxc://gua.global/new2",
        });
        expect((uploads[1] as File).name).toBe("GIF.webp");
        expect(await uploads[1].text()).toBe(Buffer.from(ANIMATED_WEBP).toString());
    });

    it("sends a GIF of an open chat into an encrypted one, encrypted with new keys", async () => {
        const event = await message(OPEN_ROOM);
        await sendSeenGif(client, { roomId: ENCRYPTED_ROOM }, event);

        const { body, filename, url, file, info } = sent();
        expect({ body, filename, url }).toEqual({ body: "GIF.webp", filename: undefined, url: undefined });
        expect(file).toMatchObject({ url: "mxc://gua.global/new2", key: { alg: "A256CTR" }, v: "v2" });
        expect(info.thumbnail_url).toBeUndefined();
        expect(info.thumbnail_file).toMatchObject({ url: "mxc://gua.global/new1" });
        expect(info.thumbnail_file.key.k).not.toBe(file.key.k);
        expect(uploads.map(({ type }) => type)).toEqual(["", ""]);
    });

    it("never sends the key or the address of the original again, not even in the same chat", async () => {
        const event = await message(ENCRYPTED_ROOM);
        await sendSeenGif(client, { roomId: ENCRYPTED_ROOM }, event);

        const { file } = event.getContent();
        const content = JSON.stringify(sent());
        for (const original of [ORIGINAL, file.key.k, file.iv, file.hashes.sha256, "my cat", "IMG_1234", "$original"]) {
            expect(content).not.toContain(original);
        }
    });

    it("asks only the homeserver for the file", async () => {
        await sendSeenGif(client, { roomId: OPEN_ROOM }, await message(ENCRYPTED_ROOM));
        // eslint-disable-next-line no-restricted-properties
        expect(fetch.mock.calls).toEqual([[client.mxcUrlToHttp(ORIGINAL)]]);
        expect(client.setAccountData).not.toHaveBeenCalled();
    });

    it("sends without a still when the browser cannot decode the file", async () => {
        mocked(createThumbnail).mockRejectedValue(new Error("not an image"));
        await sendSeenGif(client, { roomId: OPEN_ROOM }, await message(OPEN_ROOM));
        expect(sent()).toMatchObject({ info: { w: 200, h: 100 }, url: "mxc://gua.global/new1" });
        expect(sent().info.thumbnail_url).toBeUndefined();
    });

    it.each([
        ["does not move", STILL_WEBP],
        ["is another kind of file", new Uint8Array(Buffer.from("<!DOCTYPE html><html></html>"))],
        ["is larger than 10 MB", new Uint8Array([...ANIMATED_WEBP, ...new Uint8Array(10_000_000)])],
    ])("refuses a file that %s, whatever its message says", async (_name, bytes) => {
        const event = await message(OPEN_ROOM, bytes);
        await expect(sendSeenGif(client, { roomId: OPEN_ROOM }, event)).rejects.toThrow(GifRefusedError);
        expect(uploads).toEqual([]);
        expect(client.sendEvent).not.toHaveBeenCalled();
    });
});
