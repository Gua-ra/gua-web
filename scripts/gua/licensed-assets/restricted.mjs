/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The artworks the public manifest marks "restricted", whose files only official builds hold, and where those builds
// stage them. The guards look for these files by name and by sha256.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MANIFEST = "res/img/gua/wallpapers/manifest.json";
/** The sha256 of each restricted artwork's web thumbnail, which scripts/gua/sync-wallpapers.mjs --licensed writes. */
export const THUMBNAIL_HASHES = "res/img/gua/wallpapers/licensed-thumbnails.json";
export const STORE_CHECKOUT = ".licensed-store";
export const STAGED_DIR = "res/img/gua/wallpapers/licensed";
export const STAGED_MODULE = "src/gua/chatTheme/model/licensedArtworkAssets.staged.ts";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Most photos have one file for both appearances. */
export const stillFiles = (artwork) => [...new Set([artwork.files.light, artwork.files.dark])];

export function readRestricted(root) {
    const { artworks } = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), "utf8"));
    const pins = path.join(root, THUMBNAIL_HASHES);
    const thumbnails = fs.existsSync(pins) ? JSON.parse(fs.readFileSync(pins, "utf8")) : {};
    return { artworks: artworks.filter((artwork) => artwork.restricted), thumbnails };
}

/** File names are lower-cased, because a case-insensitive file system treats them as the same file. */
export function restrictedFiles(root) {
    const { artworks, thumbnails } = readRestricted(root);
    const names = new Map();
    const hashes = new Map();
    for (const artwork of artworks) {
        for (const file of stillFiles(artwork)) {
            names.set(file.toLowerCase(), artwork.id);
            hashes.set(artwork.sha256[file], `${artwork.id} (${file})`);
            if (thumbnails[file]) hashes.set(thumbnails[file], `${artwork.id} (thumbnails/${file})`);
        }
    }
    return { names, hashes };
}
