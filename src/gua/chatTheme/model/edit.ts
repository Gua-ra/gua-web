/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { canonical, encodeChatTheme, encodeWallpaper, isObject, type JsonObject, wholeNumber } from "./codec";
import { type ChatTheme, type Wallpaper } from "./types";

/** Applied to the stored content, not the decoded theme, so what this build cannot read survives. */
export type ThemeEdit =
    | { kind: "bubbles"; bubble: string | null; bubbleDark: string | null }
    | { kind: "wallpaper"; wallpaper: Wallpaper }
    | { kind: "theme"; theme: ChatTheme }
    | { kind: "remove" };

export type EditOptions =
    | { target: "account" }
    | {
          target: "room";
          defaultContent: unknown;
          localDefaultPhoto: boolean;
      };

const BUBBLE_KEYS = ["bubble", "bubble_dark"] as const;

/** Non-empty content is a theme of its own, even one this build cannot show. */
export function hasContent(content: unknown): content is JsonObject {
    return isObject(content) && Object.keys(content).length > 0;
}

/** Also a photo this build cannot show. */
export function hasPhoto(content: unknown): boolean {
    return isObject(content) && ("photo" in content || content.kind === "photo");
}

const noWallpaper = (): JsonObject => ({ v: 1, kind: "none" });

function copyBubbles(from: JsonObject, to: JsonObject): void {
    if (wholeNumber(from.v) !== 1) return;
    for (const key of BUBBLE_KEYS) {
        if (from[key] !== undefined) to[key] = from[key];
    }
}

/** Never copies the default's photo, which stays private. */
function roomBase(defaultContent: unknown, localDefaultPhoto: boolean): JsonObject {
    if (!hasContent(defaultContent)) return noWallpaper();
    if (!hasPhoto(defaultContent) && !localDefaultPhoto) return defaultContent;
    const base = noWallpaper();
    copyBubbles(defaultContent, base);
    return base;
}

function baseContent(current: unknown, options: EditOptions): JsonObject {
    if (hasContent(current)) return current;
    return options.target === "room" ? roomBase(options.defaultContent, options.localDefaultPhoto) : noWallpaper();
}

/** No wallpaper with the stock bubble is no theme, written as `{}`. */
function written(content: JsonObject): JsonObject {
    const sorted = canonical(content);
    const keys = Object.keys(sorted);
    const isNoTheme = keys.length === 2 && sorted.kind === "none" && sorted.v === 1;
    return isNoTheme ? {} : sorted;
}

export function applyEdit(current: unknown, edit: ThemeEdit, options: EditOptions): JsonObject {
    switch (edit.kind) {
        case "remove":
            return {};
        case "theme":
            return encodeChatTheme(edit.theme);
        case "bubbles": {
            const content: JsonObject = { ...baseContent(current, options) };
            delete content.bubble;
            delete content.bubble_dark;
            if (edit.bubble !== null) content.bubble = edit.bubble;
            if (edit.bubbleDark !== null) content.bubble_dark = edit.bubbleDark;
            return written(content);
        }
        case "wallpaper": {
            const content: JsonObject = { ...encodeWallpaper(edit.wallpaper), v: 1 };
            copyBubbles(baseContent(current, options), content);
            return written(content);
        }
    }
}

export function bubblesEdit(theme: ChatTheme): ThemeEdit {
    return {
        kind: "bubbles",
        bubble: theme.bubble === "standard" ? null : theme.bubble,
        bubbleDark: theme.bubbleDark ?? null,
    };
}

/** Bubbles are left out, so a bubble change keeps the identity. */
export function wallpaperIdentity(content: unknown): string {
    if (!hasContent(content)) return "none";
    if (wholeNumber(content.v) === 1 && content.kind === "none") return "none";
    const wallpaper: JsonObject = {};
    for (const [key, value] of Object.entries(content)) {
        if (!(BUBBLE_KEYS as readonly string[]).includes(key)) wallpaper[key] = value;
    }
    return JSON.stringify(canonical(wallpaper));
}

/** A local or non-mxc photo url must never reach room state or account data. */
export function assertWritable(content: JsonObject): void {
    if (!("photo" in content)) return;
    const url = isObject(content.photo) ? content.photo.url : undefined;
    if (typeof url !== "string" || !url.startsWith("mxc://")) {
        throw new Error("Refusing to write a theme photo without an mxc url");
    }
}
