/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { decodeGifFavourites, favouriteGif, unfavouriteGif } from "../../../../src/gua/expressions/gifLibrary";

describe("GIF favourites", () => {
    // A provider this version does not have, with a key it does not know, and an entry it cannot read.
    const unknown = [{ id: "a", p: "future", note: "kept" }, "unreadable", { id: "b", p: "future" }];

    it("leaves the favourites of an unknown provider as they are when others are edited", () => {
        const start = { v: 1, favourites: [unknown[0], { id: "1", p: "gua" }, unknown[1], unknown[2]] };
        const added = favouriteGif(start, "2", "gua");
        expect(added.favourites).toEqual([
            { id: "2", p: "gua" },
            unknown[0],
            { id: "1", p: "gua" },
            ...unknown.slice(1),
        ]);
        const removed = unfavouriteGif(unfavouriteGif(added, "1", "gua"), "2", "gua");
        expect(removed.favourites).toEqual(unknown);
    });

    it("keeps 50 of each provider", () => {
        const favourites = Array.from({ length: 50 }, (_, i) => [
            { id: `${i}`, p: "gua" },
            { id: `${i}`, p: "klipy" },
        ]).flat();
        const result = decodeGifFavourites(
            favouriteGif({ v: 1, favourites: [...favourites, ...unknown] }, "new", "gua"),
        );
        const ids = (provider: string): string[] =>
            result.filter((favourite) => favourite.provider === provider).map((favourite) => favourite.id);
        expect(ids("gua")).toHaveLength(50);
        expect(ids("gua")[0]).toBe("new");
        expect(ids("gua")).not.toContain("49");
        expect(ids("klipy")).toHaveLength(50);
        expect(ids("future")).toEqual(["a", "b"]);
    });

    it("tells the same id apart by its provider", () => {
        const content = favouriteGif(favouriteGif({}, "1", "klipy"), "1", "gua");
        expect(content.favourites).toEqual([
            { id: "1", p: "gua" },
            { id: "1", p: "klipy" },
        ]);
        expect(unfavouriteGif(content, "1", "klipy").favourites).toEqual([{ id: "1", p: "gua" }]);
    });
});
