/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    EventType,
    type IEvent,
    type MatrixClient,
    MatrixError,
    type MatrixEvent,
    MatrixHttpApi,
    Method,
    MsgType,
    type Room,
    TypedEventEmitter,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import { MediaPreviewValue } from "../../@types/media_preview";
import { PRIVATE_JOIN_RULES } from "../../hooks/useMediaVisible";
import SettingsStore from "../../settings/SettingsStore";
import { forgetSeenGifs, type SeenGif } from "./seenGifs";

/** Why a remembered GIF is not shown now. Only one that is `gone` is forgotten. */
type NotShown = "gone" | "hidden" | "unreachable";

/** An animated image, but not a sticker. */
export function isGifMessage(event: MatrixEvent): boolean {
    if (event.isRedacted() || event.getType() !== EventType.RoomMessage) return false;
    const { msgtype, url, file, info } = event.getContent();
    if (msgtype !== MsgType.Image || typeof (url || file?.url) !== "string") return false;
    return (
        info?.is_animated === true ||
        info?.["org.matrix.msc4230.is_animated"] === true ||
        info?.mimetype === "image/gif"
    );
}

/**
 * Follows the media previews setting of the room, for the user's own GIFs too. A choice made for the message itself
 * can only hide it: a GIF revealed by hand in a room that hides media stays out.
 */
export function showsGif(room: Room, eventId: string): boolean {
    if (SettingsStore.getValue("showMediaEventIds")[eventId] === false) return false;
    const previews = SettingsStore.getValue("mediaPreviewConfig", room.roomId).media_previews;
    if (previews === MediaPreviewValue.Private) return PRIVATE_JOIN_RULES.includes(room.getJoinRule());
    return previews === MediaPreviewValue.On;
}

/** Reads the message of a remembered GIF again, without opening its room, and forgets it when it is gone. */
export async function readSeenGif(client: MatrixClient, gif: SeenGif): Promise<MatrixEvent | NotShown> {
    const result = await readMessage(client, gif);
    if (result === "gone") forgetSeenGifs(client.getSafeUserId(), [gif]);
    return result;
}

async function readMessage(client: MatrixClient, gif: SeenGif): Promise<MatrixEvent | NotShown> {
    const room = client.getRoom(gif.roomId);
    // Sliding sync loads the rooms bit by bit, so one that is missing was not necessarily left.
    if (!room && SettingsStore.getValue("feature_simplified_sliding_sync")) return "hidden";
    if (room?.getMyMembership() !== KnownMembership.Join) return "gone";
    if (!showsGif(room, gif.eventId)) return "hidden";
    let event: MatrixEvent;
    try {
        event = room.findEventById(gif.eventId) ?? (await fetchMessage(client, gif));
    } catch (error) {
        const errcode = error instanceof MatrixError ? error.errcode : undefined;
        return errcode === "M_NOT_FOUND" || errcode === "M_FORBIDDEN" ? "gone" : "unreachable";
    }
    if (client.isUserIgnored(event.getSender()!)) return "hidden";
    await client.decryptEventIfNeeded(event);
    const edit = event.replacingEvent();
    if (edit) await client.decryptEventIfNeeded(edit);
    return isGifMessage(event) ? event : "gone";
}

/** Not `client.fetchRoomEvent`, which writes the room and the event to the log, and so into bug reports. */
async function fetchMessage(client: MatrixClient, { roomId, eventId }: SeenGif): Promise<MatrixEvent> {
    const request = (): Promise<Partial<IEvent>> => {
        const http = new MatrixHttpApi(new TypedEventEmitter(), {
            ...client.http.opts,
            logger: undefined,
            // A refresh token works once, so only the client itself may use it.
            refreshToken: undefined,
        });
        return http.authedRequest(
            Method.Get,
            `/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`,
        );
    };
    let json: Partial<IEvent>;
    try {
        json = await request();
    } catch (error) {
        if (!(error instanceof MatrixError) || error.errcode !== "M_UNKNOWN_TOKEN") throw error;
        // Any request of the client's own replaces an expired token.
        await client.whoami();
        json = await request();
    }
    return client.getEventMapper({ decrypt: false, preventReEmit: true })({ ...json, room_id: roomId });
}

/**
 * Two messages with a key in common show the same picture: a forward keeps the address, and the same file uploaded
 * again keeps its size. Compared while the grid is open and never stored.
 */
export function pictureKeys(event: MatrixEvent): string[] {
    const { url, file, info } = event.getContent();
    const keys = [url || file.url];
    if (info?.size && info.w && info.h) keys.push(`${info.size} ${info.w}x${info.h}`);
    return keys;
}
