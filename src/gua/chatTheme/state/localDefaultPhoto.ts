/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";
import { secureRandomString } from "matrix-js-sdk/src/randomstring";

import defaultDispatcher from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { getIDBFactory, idbDelete, idbLoad, idbSave } from "../../../utils/StorageAccess";
import { PHOTO_MIMETYPE } from "../model/constants";
import { type PhotoPlacement, type PhotoWallpaper } from "../model/types";

/** Sign-out and a fresh sign-in clear this store. */
const TABLE = "account";
const KEY = "gua_chat_theme_default_photo";
const URL_PREFIX = "gua-local:default-photo/";

/** `basis` is the wallpaper identity it was set over; another means a default was picked elsewhere since. */
export interface LocalDefaultPhoto {
    id: string;
    blob: Blob;
    w: number;
    h: number;
    size: number;
    blurhash: string | null;
    dim: number;
    align: { x: number; y: number };
    basis: string;
}

export interface LocalPhotoInput {
    blob: Blob;
    width: number;
    height: number;
    blurhash: string;
}

let shown: { id: string; blob: Blob } | undefined;

defaultDispatcher.register((payload) => {
    if (payload.action === Action.OnLoggedOut) shown = undefined;
});

export function makeLocalDefaultPhoto(
    photo: LocalPhotoInput,
    placement: PhotoPlacement,
    basis: string,
): LocalDefaultPhoto {
    return {
        // A new url for every photo, so nothing keyed by url shows an older one.
        id: secureRandomString(24),
        blob: photo.blob,
        w: photo.width,
        h: photo.height,
        size: photo.blob.size,
        blurhash: photo.blurhash,
        dim: placement.dim,
        align: { x: placement.alignX, y: placement.alignY },
        basis,
    };
}

export function localDefaultPhotoWallpaper(photo: LocalDefaultPhoto): PhotoWallpaper {
    return {
        url: URL_PREFIX + photo.id,
        mimetype: PHOTO_MIMETYPE,
        w: photo.w,
        h: photo.h,
        size: photo.size,
        blurhash: photo.blurhash,
        dim: photo.dim,
        alignX: photo.align.x,
        alignY: photo.align.y,
    };
}

export function localDefaultPhotoId(url: string): string | undefined {
    return url.startsWith(URL_PREFIX) ? url.slice(URL_PREFIX.length) : undefined;
}

export async function readLocalDefaultPhoto(): Promise<LocalDefaultPhoto | null> {
    if (!getIDBFactory()) return null;
    try {
        return ((await idbLoad(TABLE, KEY)) as LocalDefaultPhoto | undefined) ?? null;
    } catch (error) {
        logger.warn("Could not read the local default photo", error);
        return null;
    }
}

export async function saveLocalDefaultPhoto(photo: LocalDefaultPhoto): Promise<void> {
    await idbSave(TABLE, KEY, photo);
    shown = { id: photo.id, blob: photo.blob };
}

export async function deleteLocalDefaultPhoto(): Promise<void> {
    shown = undefined;
    if (!getIDBFactory()) return;
    try {
        await idbDelete(TABLE, KEY);
    } catch (error) {
        logger.warn("Could not delete the local default photo", error);
    }
}

export async function loadLocalDefaultPhotoBlob(id: string): Promise<Blob> {
    if (shown?.id === id) return shown.blob;
    const photo = await readLocalDefaultPhoto();
    if (photo?.id !== id) throw new Error("The local default photo is gone");
    shown = { id, blob: photo.blob };
    return photo.blob;
}
