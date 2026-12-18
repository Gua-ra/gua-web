/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { logger } from "matrix-js-sdk/src/logger";

import { loadPlate } from "../../../../src/gua/chatTheme/live/plate";
import { hasArtworkFailed, type LiveWallpaperRenderer } from "../../../../src/gua/chatTheme/live/renderer";
import { type ArtworkId } from "../../../../src/gua/chatTheme/model/artworks";

const file = new Blob([fs.readFileSync(path.join(__dirname, "fixtures/plate.webp"))], { type: "image/webp" });

describe("loadPlate", () => {
    const setPlate = jest.fn();
    const renderer = { setPlate } as unknown as LiveWallpaperRenderer;
    const bitmap = { close: jest.fn() };
    let createBitmap: jest.Mock;
    let abort: AbortController;

    beforeEach(() => {
        setPlate.mockReset();
        bitmap.close.mockReset();
        abort = new AbortController();
        global.fetch = jest.fn(async () => ({ ok: true, blob: async () => file }) as Response);
        createBitmap = jest.fn(async () => bitmap);
        window.createImageBitmap = createBitmap;
        jest.spyOn(logger, "warn").mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    const load = (artwork: ArtworkId, size: [number, number] = [84, 182]) =>
        loadPlate(renderer, artwork, "plate.webp", size, abort.signal);

    it("decodes the picture at the size of its frame, bottom row first and with its stored values", async () => {
        expect(await load("silk")).toBe(true);
        expect(createBitmap).toHaveBeenCalledWith(file, {
            imageOrientation: "flipY",
            colorSpaceConversion: "none",
            premultiplyAlpha: "none",
            resizeWidth: 84,
            resizeHeight: 182,
            resizeQuality: "high",
        });
        expect(setPlate).toHaveBeenCalledWith(bitmap);
        expect(bitmap.close).toHaveBeenCalledTimes(1);
    });

    it("never decodes it larger than it is", async () => {
        await load("silk", [2580, 5592]);
        expect(createBitmap).toHaveBeenCalledWith(
            file,
            expect.objectContaining({ resizeWidth: 1290, resizeHeight: 2796 }),
        );
    });

    it("tries again later when a download fails", async () => {
        jest.mocked(global.fetch).mockRejectedValueOnce(new Error("offline"));
        expect(await load("silk")).toBe(false);
        jest.mocked(global.fetch).mockResolvedValueOnce({ ok: false, status: 503 } as Response);
        expect(await load("silk")).toBe(false);
        expect(hasArtworkFailed("silk")).toBe(false);
        expect(await load("silk")).toBe(true);
    });

    it("keeps the artwork still for the session when the picture cannot be decoded or uploaded", async () => {
        createBitmap.mockRejectedValueOnce(new Error("not an image"));
        expect(await load("ipe")).toBe(false);
        expect(hasArtworkFailed("ipe")).toBe(true);

        setPlate.mockImplementationOnce(() => {
            throw new Error("WebGL error 1281");
        });
        expect(await load("boreal")).toBe(false);
        expect(hasArtworkFailed("boreal")).toBe(true);
    });

    it("uploads nothing once it is no longer wanted", async () => {
        const loading = load("silk");
        abort.abort();
        expect(await loading).toBe(false);
        expect(setPlate).not.toHaveBeenCalled();
        expect(bitmap.close).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith("plate.webp", { signal: abort.signal });
    });
});
