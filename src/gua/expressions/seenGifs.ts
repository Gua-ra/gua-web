/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useMemo, useSyncExternalStore } from "react";

import { read, save, subscribe } from "./recents";
import { isJsonObject, type JsonObject, numberField, stringField } from "./StickerImage";
import { arrayField } from "./stickerLibrary";

const MAX_SEEN = 300;

/** Where a GIF was seen, and nothing about what it shows or who sent it. */
export interface SeenGif {
    roomId: string;
    eventId: string;
    /** When it was last seen or sent. */
    seenAt: number;
    width: number;
    height: number;
}

export interface SeenGifs {
    /** Newest first. */
    gifs: SeenGif[];
    /** The chats whose GIFs the user does not want here. */
    hiddenChats: string[];
}

/** Stays in this browser, per account, and goes away with the rest of the local storage on sign-out. */
function storageKey(userId: string): string {
    return `mx_gua_seen_gifs_${userId}`;
}

export function seenGifs(userId: string): SeenGifs {
    return decode(read(storageKey(userId)));
}

export function useSeenGifs(userId: string): SeenGifs {
    const json = useSyncExternalStore(subscribe, () => read(storageKey(userId)));
    return useMemo(() => decode(json), [json]);
}

/** Puts it first, unless its chat is hidden. */
export function rememberSeenGif(userId: string, gif: SeenGif): void {
    update(userId, (current) =>
        current.hiddenChats.includes(gif.roomId)
            ? current
            : { ...current, gifs: [gif, ...without(current.gifs, [gif])].slice(0, MAX_SEEN) },
    );
}

/** Puts it first, unless it was removed while it was being sent. */
export function markSeenGifSent(userId: string, { eventId }: SeenGif): void {
    update(userId, (current) => {
        const sent = current.gifs.find((gif) => gif.eventId === eventId);
        if (!sent) return current;
        return { ...current, gifs: [{ ...sent, seenAt: Date.now() }, ...without(current.gifs, [sent])] };
    });
}

export function forgetSeenGifs(userId: string, gone: SeenGif[]): void {
    update(userId, (current) => {
        const gifs = without(current.gifs, gone);
        return gifs.length < current.gifs.length ? { ...current, gifs } : current;
    });
}

/** Removes the GIFs of a chat, and none of it are remembered until the hidden chats are shown again. */
export function hideChatGifs(userId: string, roomId: string): void {
    update(userId, ({ gifs, hiddenChats }) => ({
        gifs: gifs.filter((gif) => gif.roomId !== roomId),
        hiddenChats: [...hiddenChats.filter((id) => id !== roomId), roomId],
    }));
}

export function showHiddenChats(userId: string): void {
    update(userId, (current) => ({ ...current, hiddenChats: [] }));
}

/** The hidden chats stay hidden. */
export function clearSeenGifs(userId: string): void {
    update(userId, (current) => ({ ...current, gifs: [] }));
}

function update(userId: string, edit: (current: SeenGifs) => SeenGifs): void {
    const current = seenGifs(userId);
    const next = edit(current);
    // A message can still be read when a sign-out clears the storage, and must not bring the key back.
    if (next === current) return;
    try {
        save(storageKey(userId), next);
    } catch {
        // Not logged, as nothing about these GIFs is: the browser's error names the key.
    }
}

function without(gifs: SeenGif[], removed: SeenGif[]): SeenGif[] {
    const ids = new Set(removed.map(({ eventId }) => eventId));
    return gifs.filter(({ eventId }) => !ids.has(eventId));
}

function decode(json: string | null): SeenGifs {
    const document = parse(json);
    return {
        gifs: arrayField(document, "gifs").flatMap((value) => toSeenGif(value) ?? []),
        hiddenChats: arrayField(document, "hiddenChats").filter((id) => typeof id === "string"),
    };
}

function parse(json: string | null): JsonObject {
    try {
        const value: unknown = json && JSON.parse(json);
        return isJsonObject(value) ? value : {};
    } catch {
        return {};
    }
}

function toSeenGif(value: unknown): SeenGif | undefined {
    if (!isJsonObject(value)) return undefined;
    const roomId = stringField(value, "roomId");
    const eventId = stringField(value, "eventId");
    if (!roomId || !eventId) return undefined;
    return {
        roomId,
        eventId,
        seenAt: numberField(value, "seenAt") ?? 0,
        width: numberField(value, "width") ?? 0,
        height: numberField(value, "height") ?? 0,
    };
}
