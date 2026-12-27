/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";

import {
    clearSeenGifs,
    forgetSeenGifs,
    hideChatGifs,
    markSeenGifSent,
    rememberSeenGif,
    type SeenGif,
    seenGifs,
    showHiddenChats,
} from "../../../../src/gua/expressions/seenGifs";

const ME = "@me:gua.global";
const KEY = `mx_gua_seen_gifs_${ME}`;

function seen(eventId: string, roomId = "!pets:gua.global"): SeenGif {
    return { roomId, eventId, seenAt: 1, width: 200, height: 100 };
}

function remember(...eventIds: string[]): void {
    eventIds.forEach((eventId) => rememberSeenGif(ME, seen(eventId)));
}

function ids(): string[] {
    return seenGifs(ME).gifs.map(({ eventId }) => eventId);
}

describe("seen GIFs", () => {
    beforeEach(() => localStorage.clear());

    it("are kept newest first, each once", () => {
        remember("$a", "$b", "$a");
        expect(ids()).toEqual(["$a", "$b"]);
    });

    it("are limited to the 300 newest", () => {
        remember(...Array.from({ length: 305 }, (_, index) => `$${index}`));
        expect(ids()).toHaveLength(300);
        expect(ids()[0]).toBe("$304");
        expect(ids()[299]).toBe("$5");
    });

    it("belong to one account", () => {
        remember("$a");
        expect(seenGifs("@other:gua.global").gifs).toEqual([]);
    });

    it("go to the front when they are sent, but do not come back once removed", () => {
        remember("$a", "$b");
        markSeenGifSent(ME, seen("$a"));
        expect(ids()).toEqual(["$a", "$b"]);
        expect(seenGifs(ME).gifs[0].seenAt).toBeGreaterThan(1);

        clearSeenGifs(ME);
        markSeenGifSent(ME, seen("$a"));
        expect(ids()).toEqual([]);
    });

    it("are removed and no longer remembered for a hidden chat, until it is shown again", () => {
        remember("$a");
        rememberSeenGif(ME, seen("$work", "!work:gua.global"));

        hideChatGifs(ME, "!pets:gua.global");
        remember("$b");
        expect(ids()).toEqual(["$work"]);
        expect(seenGifs(ME).hiddenChats).toEqual(["!pets:gua.global"]);

        showHiddenChats(ME);
        expect(ids()).toEqual(["$work"]);
        remember("$b");
        expect(ids()).toEqual(["$b", "$work"]);
    });

    it("are all cleared, and hidden chats stay hidden", () => {
        remember("$a");
        hideChatGifs(ME, "!work:gua.global");
        clearSeenGifs(ME);
        expect(seenGifs(ME)).toEqual({ gifs: [], hiddenChats: ["!work:gua.global"] });
    });

    it("write nothing when one that is gone is not stored any more, as after a sign-out", () => {
        remember("$a");
        localStorage.clear();
        forgetSeenGifs(ME, [seen("$a")]);
        expect(localStorage).toHaveLength(0);
    });

    it.each(["not json", "[]", '{"gifs":{},"hiddenChats":1}', '{"gifs":[1,{"roomId":"!room"}],"hiddenChats":[2]}'])(
        "are none when %s is stored",
        (stored) => {
            localStorage.setItem(KEY, stored);
            expect(seenGifs(ME)).toEqual({ gifs: [], hiddenChats: [] });
        },
    );

    it("log nothing when the storage is full", () => {
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error(`Setting the value of '${KEY}' exceeded the quota.`);
        });
        const warn = jest.spyOn(logger, "warn");
        remember("$a");
        expect(warn).not.toHaveBeenCalled();
        setItem.mockRestore();
    });
});
