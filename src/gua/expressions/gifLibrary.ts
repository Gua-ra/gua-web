/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isJsonObject, type JsonObject, stringField } from "./StickerImage";
import { arrayField, withVersion } from "./stickerLibrary";

export const GIF_LIBRARY_EVENT_TYPE = "global.gua.gifs";
const MAX_FAVOURITES_PER_PROVIDER = 50;

export interface GifFavourite {
    id: string;
    provider: string;
}

export function decodeGifFavourites(content: JsonObject): GifFavourite[] {
    return arrayField(content, "favourites").flatMap((value) => {
        const favourite = toFavourite(value);
        return favourite ? [favourite] : [];
    });
}

/** Puts the GIF first, keeping at most `limit` of its provider and everything of the others. */
export function favouriteGif(
    content: JsonObject,
    id: string,
    provider: string,
    limit = MAX_FAVOURITES_PER_PROVIDER,
): JsonObject {
    const others = arrayField(content, "favourites").filter((value) => !isFavourite(value, id, provider));
    let count = 0;
    const kept = [{ id, p: provider }, ...others].filter(
        (value) => toFavourite(value)?.provider !== provider || ++count <= limit,
    );
    return withVersion({ ...content, favourites: kept });
}

export function unfavouriteGif(content: JsonObject, id: string, provider: string): JsonObject {
    if (!Array.isArray(content.favourites)) return withVersion(content);
    return withVersion({
        ...content,
        favourites: content.favourites.filter((value) => !isFavourite(value, id, provider)),
    });
}

function isFavourite(value: unknown, id: string, provider: string): boolean {
    const favourite = toFavourite(value);
    return favourite?.id === id && favourite.provider === provider;
}

function toFavourite(value: unknown): GifFavourite | undefined {
    if (!isJsonObject(value)) return undefined;
    const id = stringField(value, "id");
    const provider = stringField(value, "p");
    return id !== undefined && provider !== undefined ? { id, provider } : undefined;
}
