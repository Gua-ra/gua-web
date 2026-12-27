/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type RefCallback, useCallback } from "react";
import { type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import { useMatrixClientContext } from "../../contexts/MatrixClientContext";
import { TimelineRenderingType } from "../../contexts/RoomContext";
import { useScopedRoomContext } from "../../contexts/ScopedRoomContext";
import { hasGifTab } from "./gifProviders";
import { isGifMessage, showsGif } from "./seenGifMessages";
import { rememberSeenGif } from "./seenGifs";
import { numberField } from "./StickerImage";

/** The part of a message that has to be on screen for it to count as seen. */
const SEEN_RATIO = 0.5;
/** And how long, so that scrolling past a GIF neither counts nor writes to the storage. */
const SEEN_AFTER_MS = 500;

/** A ref for the body of an image message, which remembers a GIF each time it stays on screen in an open chat. */
export function useRememberSeenGif(event: MatrixEvent): RefCallback<HTMLElement> | undefined {
    const client = useMatrixClientContext();
    const { room, timelineRenderingType } = useScopedRoomContext("room", "timelineRenderingType");
    // Outside a chat there is no room here, as in the preview of a forward, or another type, as in search results.
    const isInChat =
        room?.roomId === event.getRoomId() &&
        (timelineRenderingType === TimelineRenderingType.Room ||
            timelineRenderingType === TimelineRenderingType.Thread);
    // A message on its way has a temporary id, and is looked at again once it has its own.
    const eventId = event.getId();
    const isWatched =
        isInChat && !!eventId?.startsWith("$") && isGifMessage(event) && typeof IntersectionObserver !== "undefined";

    const watch = useCallback(
        (element: HTMLElement | null) => {
            if (!element || !room || !eventId) return;
            let timer: number | undefined;
            const observer = new IntersectionObserver(
                (entries) => {
                    window.clearTimeout(timer);
                    if (entries[entries.length - 1].intersectionRatio < SEEN_RATIO) return;
                    timer = window.setTimeout(() => remember(client, room, eventId, event), SEEN_AFTER_MS);
                },
                { threshold: SEEN_RATIO },
            );
            observer.observe(element);
            return () => {
                observer.disconnect();
                window.clearTimeout(timer);
            };
        },
        [client, room, eventId, event],
    );
    return isWatched ? watch : undefined;
}

function remember(client: MatrixClient, room: Room, eventId: string, event: MatrixEvent): void {
    if (!hasGifTab(client) || room.getMyMembership() !== KnownMembership.Join) return;
    if (!isGifMessage(event) || !showsGif(room, eventId)) return;
    const { info } = event.getContent();
    rememberSeenGif(client.getSafeUserId(), {
        roomId: room.roomId,
        eventId,
        seenAt: Date.now(),
        // Another person's client wrote the size, and only a number may be stored.
        width: numberField(info, "w") ?? 0,
        height: numberField(info, "h") ?? 0,
    });
}
