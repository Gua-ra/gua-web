/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";
import { mocked } from "jest-mock";

import { uploadFile } from "../../../../src/ContentMessages";
import { GifRefusedError, GifSendError, sendGif, sendSticker } from "../../../../src/gua/expressions/senders";
import { type GifItem } from "../../../../src/gua/expressions/gifs";
import { KLIPY_DESCRIPTION } from "../../../../src/gua/expressions/klipy";

jest.mock("../../../../src/ContentMessages", () => ({
    ...jest.requireActual("../../../../src/ContentMessages"),
    uploadFile: jest.fn(),
}));

const item: GifItem = {
    id: "hello-42",
    title: "Hello",
    renditions: {
        hd: {
            animated: { url: "https://static.klipy.com/hd.webp", width: 498, height: 280, size: 2_000_000 },
            still: { url: "https://static.klipy.com/hd.jpg", width: 498, height: 280, size: 16_000 },
        },
        md: {
            animated: { url: "https://static.klipy.com/md.webp", width: 320, height: 180, size: 300_000 },
            still: { url: "https://static.klipy.com/md.jpg", width: 320, height: 180, size: 9_000 },
        },
    },
};

const ANIMATED = 0x02;
const WEBP = webp(ANIMATED);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

function webp(flags: number): Uint8Array {
    return new Uint8Array([...Buffer.from("RIFF    WEBPVP8X    "), flags, 1, 2, 3]);
}

/** Answers with an animated WebP and a JPEG, apart from the `answers`. */
function fetchFn(answers: Record<string, number | Uint8Array> = {}): jest.Mock {
    return jest.fn(async (url: string) => {
        const answer = answers[url] ?? (url.endsWith(".webp") ? WEBP : JPEG);
        if (typeof answer === "number") return { ok: false, status: answer };
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(answer.slice(0, 5));
                controller.enqueue(answer.slice(5));
                controller.close();
            },
        });
        return { ok: true, status: 200, body };
    });
}

describe("sendGif", () => {
    let client: MatrixClient;

    beforeEach(() => {
        jest.clearAllMocks();
        client = { sendEvent: jest.fn().mockResolvedValue({ event_id: "$sent" }) } as unknown as MatrixClient;
        mocked(uploadFile).mockImplementation(async (_client, _roomId, file) => ({
            url: file instanceof File ? "mxc://gua.global/gif" : "mxc://gua.global/still",
        }));
    });

    it("sends the md rendition when hd is over 1.5 MB, with the still as thumbnail", async () => {
        const fetch = fetchFn();
        await sendGif(client, { roomId: "!room" }, KLIPY_DESCRIPTION, item, "", fetch);

        expect(fetch.mock.calls.map(([url]) => url)).toEqual([
            "https://static.klipy.com/md.webp",
            "https://static.klipy.com/md.jpg",
        ]);
        expect(fetch.mock.calls[0][1]).toEqual({ credentials: "omit", redirect: "error" });
        const [roomId, threadId, type, content] = mocked(client.sendEvent).mock.calls[0] as unknown as [
            string,
            string | null,
            string,
            Record<string, unknown>,
        ];
        expect([roomId, threadId, type]).toEqual(["!room", null, "m.room.message"]);
        expect(content).toEqual({
            msgtype: "m.image",
            body: "Hello.webp",
            info: {
                "h": 180,
                "is_animated": true,
                "org.matrix.msc4230.is_animated": true,
                "mimetype": "image/webp",
                "size": WEBP.length,
                "w": 320,
                "thumbnail_info": {
                    h: 180,
                    mimetype: "image/jpeg",
                    size: JPEG.length,
                    w: 320,
                },
                "thumbnail_url": "mxc://gua.global/still",
            },
            url: "mxc://gua.global/gif",
        });
        const [still, uploaded] = mocked(uploadFile).mock.calls.map(([, , file]) => file as File);
        expect(still.type).toBe("image/jpeg");
        expect([uploaded.name, uploaded.type]).toEqual(["Hello.webp", "image/webp"]);
    });

    it("uses the caption as the body and keeps the title as the file name", async () => {
        await sendGif(client, { roomId: "!room" }, KLIPY_DESCRIPTION, item, " Bom dia ", fetchFn());
        const content = mocked(client.sendEvent).mock.calls[0][3] as unknown as Record<string, unknown>;
        expect(content.body).toBe("Bom dia");
        expect(content.filename).toBe("Hello.webp");
    });

    it("uses encrypted files in encrypted rooms", async () => {
        mocked(uploadFile).mockImplementation(async (_client, _roomId, file) => ({
            file: { url: file instanceof File ? "mxc://gua.global/gif" : "mxc://gua.global/still" } as never,
        }));
        await sendGif(client, { roomId: "!room" }, KLIPY_DESCRIPTION, item, "", fetchFn());
        const content = mocked(client.sendEvent).mock.calls[0][3] as unknown as Record<string, any>;
        expect(content.file).toEqual({ url: "mxc://gua.global/gif" });
        expect(content.url).toBeUndefined();
        expect(content.info.thumbnail_file).toEqual({ url: "mxc://gua.global/still" });
    });

    it("sends without a thumbnail when the still fails, and in the thread", async () => {
        await sendGif(
            client,
            {
                roomId: "!room",
                relation: {
                    "rel_type": "m.thread",
                    "event_id": "$root",
                    "is_falling_back": true,
                    "m.in_reply_to": { event_id: "$latest" },
                },
            },
            KLIPY_DESCRIPTION,
            item,
            "",
            fetchFn({ "https://static.klipy.com/md.jpg": 404 }),
        );
        const [, threadId, , content] = mocked(client.sendEvent).mock.calls[0] as unknown as [
            string,
            string,
            string,
            Record<string, any>,
        ];
        expect(threadId).toBe("$root");
        expect(content.info.thumbnail_url).toBeUndefined();
        expect(content["m.relates_to"]).toEqual({
            "rel_type": "m.thread",
            "event_id": "$root",
            "is_falling_back": true,
            "m.in_reply_to": { event_id: "$latest" },
        });
    });

    it("fails when the GIF cannot be downloaded", async () => {
        await expect(
            sendGif(
                client,
                { roomId: "!room" },
                KLIPY_DESCRIPTION,
                item,
                "",
                fetchFn({ "https://static.klipy.com/md.webp": 404 }),
            ),
        ).rejects.toThrow(GifSendError);
        expect(client.sendEvent).not.toHaveBeenCalled();
    });

    it("sends a real GIF as one", async () => {
        const gif = new Uint8Array([...Buffer.from("GIF89a"), 1, 2, 3]);
        await sendGif(
            client,
            { roomId: "!room" },
            KLIPY_DESCRIPTION,
            item,
            "Oi",
            fetchFn({ "https://static.klipy.com/md.webp": gif }),
        );
        const content = mocked(client.sendEvent).mock.calls[0][3] as unknown as Record<string, any>;
        expect(content.info.mimetype).toBe("image/gif");
        expect(content.filename).toBe("Hello.gif");
        expect((mocked(uploadFile).mock.calls[1][2] as File).type).toBe("image/gif");
    });

    it.each([
        ["a WebP that does not move", "webp", webp(0)],
        ["a page", "webp", new Uint8Array(Buffer.from("<!DOCTYPE html><html></html>"))],
        ["an empty file", "webp", new Uint8Array()],
        ["a still that is not a JPEG", "jpg", webp(0)],
        ["more than 10 MB", "webp", new Uint8Array([...WEBP, ...new Uint8Array(10_000_000)])],
    ])("refuses %s", async (_name, extension, bytes) => {
        const fetch = fetchFn({ [`https://static.klipy.com/md.${extension}`]: bytes });
        await expect(sendGif(client, { roomId: "!room" }, KLIPY_DESCRIPTION, item, "", fetch)).rejects.toThrow(
            GifRefusedError,
        );
        expect(uploadFile).not.toHaveBeenCalled();
        expect(client.sendEvent).not.toHaveBeenCalled();
    });

    it("asks no host that is not the provider's", async () => {
        const fetch = fetchFn();
        const provider = { ...KLIPY_DESCRIPTION, allowedHosts: ["gifs.example.org"] };
        await expect(sendGif(client, { roomId: "!room" }, provider, item, "", fetch)).rejects.toThrow(GifRefusedError);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("adds the credit to the text when the item requires it", async () => {
        const credited = { ...item, requiredCredit: { credit: "Ana", licence: "CC-BY-4.0" } };
        const send = async (caption: string): Promise<unknown[]> => {
            await sendGif(client, { roomId: "!room" }, KLIPY_DESCRIPTION, credited, caption, fetchFn());
            const content = mocked(client.sendEvent).mock.lastCall![3] as unknown as Record<string, unknown>;
            return [content.body, content.filename];
        };
        // With a file name the body is a caption, which is what the other person sees.
        await expect(send("")).resolves.toEqual(["Hello (Ana, CC-BY-4.0)", "Hello.webp"]);
        await expect(send("Bom dia")).resolves.toEqual(["Bom dia\nHello (Ana, CC-BY-4.0)", "Hello.webp"]);
    });
});

describe("ending the reply", () => {
    const reply = new MatrixEvent({
        type: "m.room.message",
        event_id: "$question",
        room_id: "!room",
        sender: "@bob:gua.global",
    });
    const sticker = { url: "mxc://gua.global/cat", body: "Cat", info: { mimetype: "image/png" } };
    let client: MatrixClient;

    beforeEach(() => {
        client = { sendEvent: jest.fn().mockResolvedValue({ event_id: "$sent" }) } as unknown as MatrixClient;
        mocked(uploadFile).mockResolvedValue({ url: "mxc://gua.global/gif" });
    });

    it("ends it once a sticker or GIF that answered it is sent", async () => {
        const endReply = jest.fn();
        await sendSticker(client, { roomId: "!room", replyToEvent: reply, endReply }, sticker);
        expect(endReply).toHaveBeenCalledTimes(1);

        await sendGif(
            client,
            { roomId: "!room", replyToEvent: reply, endReply },
            KLIPY_DESCRIPTION,
            item,
            "",
            fetchFn(),
        );
        expect(endReply).toHaveBeenCalledTimes(2);
    });

    it("keeps it when the send fails, for the next try", async () => {
        mocked(client.sendEvent).mockRejectedValue(new Error("offline"));
        const endReply = jest.fn();
        await expect(
            sendSticker(client, { roomId: "!room", replyToEvent: reply, endReply }, sticker),
        ).rejects.toThrow();
        expect(endReply).not.toHaveBeenCalled();
    });

    it("leaves the composer alone when the sticker answered nothing", async () => {
        const endReply = jest.fn();
        await sendSticker(client, { roomId: "!room", endReply }, sticker);
        expect(endReply).not.toHaveBeenCalled();
    });
});

describe("showing the sent sticker or GIF", () => {
    const sticker = { url: "mxc://gua.global/cat", body: "Cat", info: { mimetype: "image/png" } };
    let client: MatrixClient;

    beforeEach(() => {
        client = { sendEvent: jest.fn().mockResolvedValue({ event_id: "$sent" }) } as unknown as MatrixClient;
        mocked(uploadFile).mockResolvedValue({ url: "mxc://gua.global/gif" });
    });

    it("brings it into view once it went to the client, sent or failed", async () => {
        const showSent = jest.fn();
        await sendSticker(client, { roomId: "!room", showSent }, sticker);
        await sendGif(client, { roomId: "!room", showSent }, KLIPY_DESCRIPTION, item, "", fetchFn());
        expect(showSent).toHaveBeenCalledTimes(2);

        mocked(client.sendEvent).mockRejectedValue(new Error("offline"));
        await expect(sendSticker(client, { roomId: "!room", showSent }, sticker)).rejects.toThrow();
        expect(showSent).toHaveBeenCalledTimes(3);
    });

    it("leaves the timeline alone when a GIF never reached the client", async () => {
        const showSent = jest.fn();
        await expect(
            sendGif(
                client,
                { roomId: "!room", showSent },
                KLIPY_DESCRIPTION,
                item,
                "",
                fetchFn({ "https://static.klipy.com/md.webp": 404 }),
            ),
        ).rejects.toThrow(GifSendError);
        expect(showSent).not.toHaveBeenCalled();
    });
});
