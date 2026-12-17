/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";

import { type ArtworkId } from "../model/artworks";
import { ARTWORK_PIXEL_HEIGHT, ARTWORK_PIXEL_WIDTH } from "../model/constants";
import { failArtwork, type LiveWallpaperRenderer } from "./renderer";

/** The size a plate is decoded at to fill a frame, never larger than the file. */
export function plateSize([width, height]: [number, number]): [number, number] {
    return [Math.min(width, ARTWORK_PIXEL_WIDTH), Math.min(height, ARTWORK_PIXEL_HEIGHT)];
}

export async function downloadPlate(url: string, signal: AbortSignal): Promise<Blob> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
}

/**
 * Gives the renderer the artwork's plate at the size of the frame it fills, and returns whether it has it. A plate that
 * cannot be decoded or uploaded keeps the artwork still for the session.
 */
export async function setPlate(
    renderer: LiveWallpaperRenderer,
    artwork: ArtworkId,
    file: Blob,
    frame: [number, number],
    signal: AbortSignal,
): Promise<boolean> {
    const [resizeWidth, resizeHeight] = plateSize(frame);
    try {
        const plate = await createImageBitmap(file, {
            imageOrientation: "flipY",
            colorSpaceConversion: "none",
            premultiplyAlpha: "none",
            resizeWidth,
            resizeHeight,
            resizeQuality: "high",
        });
        if (!signal.aborted) renderer.setPlate(plate);
        plate.close();
        return !signal.aborted;
    } catch (error) {
        failArtwork(artwork, error);
        return false;
    }
}

/** Downloads and sets it. A failed download may work the next time. */
export async function loadPlate(
    renderer: LiveWallpaperRenderer,
    artwork: ArtworkId,
    url: string,
    frame: [number, number],
    signal: AbortSignal,
): Promise<boolean> {
    let file: Blob;
    try {
        file = await downloadPlate(url, signal);
    } catch (error) {
        if (!signal.aborted) logger.warn(`Could not load the plate of the live wallpaper ${artwork}`, error);
        return false;
    }
    return setPlate(renderer, artwork, file, frame, signal);
}
