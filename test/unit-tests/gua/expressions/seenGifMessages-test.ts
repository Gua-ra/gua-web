/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createClient, type IEvent, JoinRule, type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { type Logger } from "matrix-js-sdk/src/logger";
import { mkEncryptedMatrixEvent } from "matrix-js-sdk/src/testing";

import { type MediaPreviewConfig, MediaPreviewValue } from "../../../../src/@types/media_preview";
import { isGifMessage, pictureKeys, readSeenGif } from "../../../../src/gua/expressions/seenGifMessages";
import { rememberSeenGif, type SeenGif, seenGifs } from "../../../../src/gua/expressions/seenGifs";
import MediaPreviewConfigController from "../../../../src/settings/controllers/MediaPreviewConfigController";
import SettingsStore from "../../../../src/settings/SettingsStore";

const ME = "@me:gua.global";
const ROOM = "!pets:gua.global";
const GIF: SeenGif = { roomId: ROOM, eventId: "$cat", seenAt: 1, width: 200, height: 100 };
const CONTENT = {
    msgtype: "m.image",
    body: "Cat.webp",
    url: "mxc://gua.global/cat",
    info: { w: 200, h: 100, size: 5000, mimetype: "image/webp", is_animated: true },
};

function message(overrides: Partial<IEvent> = {}): Partial<IEvent> {
    return {
        type: "m.room.message",
        event_id: GIF.eventId,
        sender: "@ana:gua.global",
        origin_server_ts: 1,
        // A redaction empties the object it is given.
        content: { ...CONTENT },
        ...overrides,
    };
}

function answer(status: number, json: object): Response {
    return {
        ok: status < 400,
        status,
        headers: new Headers({ "Content-Type": "application/json" }),
        json: async () => json,
        text: async () => JSON.stringify(json),
    } as Response;
}

describe("a remembered GIF", () => {
    let client: MatrixClient;
    let room: Room;
    let server: jest.Mock;
    let log: jest.Mock;
    let previews: MediaPreviewConfig;

    beforeEach(() => {
        localStorage.clear();
        server = jest.fn(async () => answer(200, message()));
        log = jest.fn();
        const logger = { trace: log, debug: log, info: log, warn: log, error: log, getChild: () => logger } as Logger;
        client = createClient({
            baseUrl: "https://matrix.gua.global",
            userId: ME,
            accessToken: "token",
            fetchFn: server,
            logger,
        });
        room = new Room(ROOM, client, ME);
        room.updateMyMembership(KnownMembership.Join);
        client.store.storeRoom(room);
        previews = { ...MediaPreviewConfigController.default };
        const getValue = SettingsStore.getValue;
        jest.spyOn(SettingsStore, "getValue").mockImplementation((setting, ...args) =>
            setting === "mediaPreviewConfig" ? previews : getValue(setting, ...args),
        );
        rememberSeenGif(ME, GIF);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const isRemembered = (): boolean => seenGifs(ME).gifs.length > 0;

    it("is taken from the chat when its message is loaded", async () => {
        const event = new MatrixEvent(message({ room_id: ROOM }));
        await room.addLiveEvents([event], { addToState: false });
        expect(await readSeenGif(client, GIF)).toBe(event);
        expect(server).not.toHaveBeenCalled();
    });

    it("is otherwise asked from the homeserver, without a word in the log", async () => {
        const event = (await readSeenGif(client, GIF)) as MatrixEvent;

        expect(event.getContent()).toEqual(CONTENT);
        expect(event.getRoomId()).toBe(ROOM);
        const [[url, { headers }]] = server.mock.calls;
        expect(new URL(url).pathname).toBe("/_matrix/client/v3/rooms/!pets%3Agua.global/event/%24cat");
        expect(headers.Authorization).toBe("Bearer token");
        expect(log).not.toHaveBeenCalled();
    });

    it("is decrypted", async () => {
        const encrypted = await mkEncryptedMatrixEvent({
            plainType: "m.room.message",
            plainContent: CONTENT,
            sender: "@ana:gua.global",
            roomId: ROOM,
        });
        jest.spyOn(client, "getEventMapper").mockReturnValue(() => encrypted);
        const decrypt = jest.spyOn(client, "decryptEventIfNeeded");
        expect(await readSeenGif(client, GIF)).toBe(encrypted);
        expect(decrypt).toHaveBeenCalledWith(encrypted);
    });

    it("is asked for once more after the client has renewed its access token", async () => {
        server.mockImplementation(async (url: string, { headers }) => {
            if (url.toString().includes("/account/whoami")) {
                client.http.opts.accessToken = "renewed";
                return answer(200, { user_id: ME });
            }
            return headers.Authorization === "Bearer renewed"
                ? answer(200, message())
                : answer(401, { errcode: "M_UNKNOWN_TOKEN", soft_logout: true });
        });
        expect(await readSeenGif(client, GIF)).toBeInstanceOf(MatrixEvent);
        expect(JSON.stringify(log.mock.calls)).not.toContain("cat");
    });

    it.each<[string, Response]>([
        ["is redacted", answer(200, message({ content: {}, unsigned: { redacted_because: {} as IEvent } }))],
        ["cannot be decrypted", answer(200, message({ content: { msgtype: "m.bad.encrypted" } }))],
        ["is a still image now", answer(200, message({ content: { ...CONTENT, info: { mimetype: "image/webp" } } }))],
        ["is a sticker", answer(200, message({ type: "m.sticker" }))],
        ["is not known to the homeserver", answer(404, { errcode: "M_NOT_FOUND" })],
        ["may not be read any more", answer(403, { errcode: "M_FORBIDDEN" })],
    ])("is forgotten when its message %s", async (_reason, response) => {
        server.mockResolvedValue(response);
        expect(await readSeenGif(client, GIF)).toBe("gone");
        expect(isRemembered()).toBe(false);
    });

    it("is forgotten when an edit replaced it with text", async () => {
        const edit = {
            type: "m.room.message",
            event_id: "$edit",
            sender: "@ana:gua.global",
            room_id: ROOM,
            origin_server_ts: 2,
            content: { "msgtype": "m.text", "body": "* Hi", "m.new_content": { msgtype: "m.text", body: "Hi" } },
        };
        server.mockResolvedValue(answer(200, message({ unsigned: { "m.relations": { "m.replace": edit } } })));
        expect(await readSeenGif(client, GIF)).toBe("gone");
    });

    it("is forgotten when its message is redacted while the chat is loaded", async () => {
        const event = new MatrixEvent(message({ room_id: ROOM }));
        await room.addLiveEvents([event], { addToState: false });
        event.makeRedacted(new MatrixEvent({ type: "m.room.redaction", redacts: GIF.eventId }), room);
        expect(await readSeenGif(client, GIF)).toBe("gone");
        expect(isRemembered()).toBe(false);
    });

    it.each([
        ["left", () => room.updateMyMembership(KnownMembership.Leave)],
        ["forgotten", () => client.store.removeRoom(ROOM)],
    ])("is forgotten, and not asked for, when its room was %s", async (_name, leave) => {
        leave();
        expect(await readSeenGif(client, GIF)).toBe("gone");
        expect(isRemembered()).toBe(false);
        expect(server).not.toHaveBeenCalled();
    });

    it("is kept, but not shown, while its room may still load", async () => {
        const getValue = SettingsStore.getValue;
        jest.spyOn(SettingsStore, "getValue").mockImplementation((setting, ...args) =>
            setting === "feature_simplified_sliding_sync" ? true : getValue(setting, ...args),
        );
        client.store.removeRoom(ROOM);
        expect(await readSeenGif(client, GIF)).toBe("hidden");
        expect(isRemembered()).toBe(true);
    });

    it("is kept, but not shown, while its sender is ignored", async () => {
        const ignored = jest
            .spyOn(client, "isUserIgnored")
            .mockImplementation((userId) => userId === "@ana:gua.global");
        expect(await readSeenGif(client, GIF)).toBe("hidden");
        await room.addLiveEvents([new MatrixEvent(message({ room_id: ROOM }))], { addToState: false });
        expect(await readSeenGif(client, GIF)).toBe("hidden");
        expect(isRemembered()).toBe(true);

        ignored.mockReturnValue(false);
        expect(await readSeenGif(client, GIF)).toBeInstanceOf(MatrixEvent);
    });

    it.each([
        ["cannot be reached", () => Promise.reject(new Error("offline"))],
        ["has an error", async () => answer(500, {})],
        ["is asked too often", async () => answer(429, { errcode: "M_LIMIT_EXCEEDED" })],
    ])("is kept when the homeserver %s", async (_name, reply) => {
        server.mockImplementation(reply);
        expect(await readSeenGif(client, GIF)).toBe("unreachable");
        expect(isRemembered()).toBe(true);
        expect(log).not.toHaveBeenCalled();
    });

    it("is kept, but neither shown nor asked for, while its room hides media", async () => {
        previews.media_previews = MediaPreviewValue.Off;
        expect(await readSeenGif(client, GIF)).toBe("hidden");
        expect(isRemembered()).toBe(true);
        expect(server).not.toHaveBeenCalled();

        previews.media_previews = MediaPreviewValue.On;
        expect(await readSeenGif(client, GIF)).toBeInstanceOf(MatrixEvent);
    });

    it.each([
        [JoinRule.Invite, false],
        [JoinRule.Public, true],
    ])("follows the join rule %s when only private rooms show media", async (joinRule, isHidden) => {
        previews.media_previews = MediaPreviewValue.Private;
        jest.spyOn(room, "getJoinRule").mockReturnValue(joinRule);
        expect((await readSeenGif(client, GIF)) === "hidden").toBe(isHidden);
    });
});

describe("a GIF message", () => {
    const isGif = (content: object, type = "m.room.message"): boolean =>
        isGifMessage(new MatrixEvent({ type, content }));

    it("is an image marked as animated, or of the type GIF", () => {
        expect(isGif(CONTENT)).toBe(true);
        expect(isGif({ ...CONTENT, info: { "org.matrix.msc4230.is_animated": true } })).toBe(true);
        expect(isGif({ ...CONTENT, info: { mimetype: "image/gif" } })).toBe(true);
        expect(isGif({ msgtype: "m.image", file: { url: "mxc://gua.global/cat" }, info: { is_animated: true } })).toBe(
            true,
        );
    });

    it("is not a still image, a video, a sticker, or an image without a file", () => {
        expect(isGif({ ...CONTENT, info: { mimetype: "image/png" } })).toBe(false);
        expect(isGif({ ...CONTENT, info: undefined })).toBe(false);
        expect(isGif({ ...CONTENT, msgtype: "m.video" })).toBe(false);
        expect(isGif(CONTENT, "m.sticker")).toBe(false);
        expect(isGif({ ...CONTENT, url: undefined })).toBe(false);
    });

    it("shares a key with its forward and with the same file uploaded again", () => {
        const keys = (content: object): string[] => pictureKeys(new MatrixEvent({ type: "m.room.message", content }));
        const [address, size] = keys(CONTENT);
        expect(keys({ ...CONTENT, info: {} })).toEqual([address]);
        expect(keys({ ...CONTENT, url: undefined, file: { url: "mxc://gua.global/again" } })).toEqual([
            "mxc://gua.global/again",
            size,
        ]);
        expect(keys({ ...CONTENT, info: { ...CONTENT.info, size: 5001 } })).not.toContain(size);
    });
});
