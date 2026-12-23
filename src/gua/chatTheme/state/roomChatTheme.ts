/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useMemo, useState } from "react";
import {
    type MatrixClient,
    type MatrixEvent,
    type Room,
    type RoomState,
    RoomStateEvent,
    TypedEventEmitter,
} from "matrix-js-sdk/src/matrix";

import { useTypedEventEmitter } from "../../../hooks/useEventEmitter";
import { useRoomState } from "../../../hooks/useRoomState";
import { decodeChatTheme } from "../model/codec";
import { CHAT_BACKGROUND_EVENT_TYPE } from "../model/constants";
import { applyEdit, assertWritable, type ThemeEdit } from "../model/edit";
import { type ChatTheme } from "../model/types";
import { DefaultChatThemeStore } from "./defaultChatTheme";

const CHANGED = "changed";

interface PendingTheme {
    content: Record<string, unknown>;
    /** Id of the event the send replaced; the sent theme shows while room state still holds it. */
    sentOver?: string;
}

const themeEvent = (state: RoomState): MatrixEvent | null => state.getStateEvents(CHAT_BACKGROUND_EVENT_TYPE, "");

/**
 * Holds a theme sent from this device until the room's next theme event, so the chat does not flash back. Nothing is
 * held when the echo came first, or when the server returned the event it already had for identical content.
 */
class PendingRoomThemes extends TypedEventEmitter<typeof CHANGED, { [CHANGED]: () => void }> {
    private readonly pending = new Map<string, PendingTheme & { stop: () => void }>();

    public content(room: Room, event: MatrixEvent | null | undefined): unknown {
        const pending = this.pending.get(room.roomId);
        return pending && event?.getId() === pending.sentOver ? pending.content : event?.getContent();
    }

    public async send(client: MatrixClient, room: Room, edit: ThemeEdit): Promise<void> {
        const defaults = DefaultChatThemeStore.for(client);
        const replaced = themeEvent(room.currentState);
        const content = applyEdit(this.content(room, replaced), edit, {
            target: "room",
            defaultContent: defaults.content,
            localDefaultPhoto: defaults.showsLocalPhoto,
        });
        assertWritable(content);
        const sentOver = replaced?.getId();
        const { event_id: eventId } = await client.sendStateEvent(room.roomId, CHAT_BACKGROUND_EVENT_TYPE, content, "");
        const state = room.currentState;
        const current = themeEvent(state)?.getId();
        this.clear(room.roomId);
        if (current !== sentOver || eventId === current) return;

        const onState = (event: MatrixEvent): void => {
            if (event.getType() === CHAT_BACKGROUND_EVENT_TYPE && event.getStateKey() === "") this.clear(room.roomId);
        };
        state.on(RoomStateEvent.Events, onState);
        this.pending.set(room.roomId, { content, sentOver, stop: () => state.off(RoomStateEvent.Events, onState) });
        this.emit(CHANGED);
    }

    private clear(roomId: string): void {
        const entry = this.pending.get(roomId);
        if (!entry) return;
        entry.stop();
        this.pending.delete(roomId);
        this.emit(CHANGED);
    }
}

const pendingThemes = new PendingRoomThemes();

export function sendChatTheme(client: MatrixClient, room: Room, edit: ThemeEdit): Promise<void> {
    return pendingThemes.send(client, room, edit);
}

export function useRoomChatThemeContent(room: Room | undefined): unknown {
    const event = useRoomState(room, themeEvent);
    const [, setPendingVersion] = useState(0);
    useTypedEventEmitter(
        pendingThemes,
        CHANGED,
        useCallback(() => setPendingVersion((version) => version + 1), []),
    );
    // Looked up on every render so a component moved to another room never shows this room's send.
    return room ? pendingThemes.content(room, event) : undefined;
}

export function useRoomChatTheme(room: Room | undefined): ChatTheme {
    const content = useRoomChatThemeContent(room);
    return useMemo(() => decodeChatTheme(content), [content]);
}

export function canChangeChatTheme(state: RoomState, client: MatrixClient): boolean {
    return state.maySendStateEvent(CHAT_BACKGROUND_EVENT_TYPE, client.getSafeUserId());
}

export function useCanChangeChatTheme(room: Room | undefined, client: MatrixClient): boolean {
    const mayChange = useCallback((state: RoomState) => canChangeChatTheme(state, client), [client]);
    return useRoomState(room, mayChange) ?? false;
}
