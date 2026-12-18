/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useMemo } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";

import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import { useRoomState } from "../../../hooks/useRoomState";
import Modal from "../../../Modal";
import { decodeChatTheme, isReadableContent } from "../model/codec";
import { hasContent, hasPhoto, type ThemeEdit } from "../model/edit";
import { isMediaShown } from "../model/precedence";
import { type ThemeScreenMode, type ThemeScreenState } from "../model/screenModel";
import { type PhotoPlacement } from "../model/types";
import { DefaultChatThemeStore, useDefaultChatTheme, useDefaultChatThemeContent } from "../state/defaultChatTheme";
import {
    canChangeChatTheme,
    sendChatTheme,
    useCanChangeChatTheme,
    useRoomChatThemeContent,
} from "../state/roomChatTheme";
import { isPrivateRoom, useMediaPreviews } from "../state/useEffectiveChatTheme";
import { type PreparedPhoto, uploadPhoto } from "./photo/preparePhoto";
import { SharePhotoDialog } from "./SharePhotoDialog";

/** The second click of a double click on Set lands on the new dialog's background, which would close it. */
const DOUBLE_CLICK_MS = 500;

export interface ThemeScreen {
    state: ThemeScreenState;
    save: (edit: ThemeEdit) => Promise<void>;
    /** In a chat it asks first. Gives the write that sets the photo, or null when the user cancelled. */
    confirmPhoto: (photo: PreparedPhoto, placement: PhotoPlacement) => Promise<(() => Promise<void>) | null>;
}

export function useThemeScreen(mode: ThemeScreenMode, room?: Room): ThemeScreen {
    const client = useMatrixClientContext();
    const chatRoom = mode === "chat" ? room : undefined;
    const chatContent = useRoomChatThemeContent(chatRoom);
    const chatTheme = useMemo(() => decodeChatTheme(chatContent), [chatContent]);
    const defaultTheme = useDefaultChatTheme(client);
    const defaultContent = useDefaultChatThemeContent(client);
    const canChangeChat = useCanChangeChatTheme(chatRoom, client);
    const roomIsPrivate = useRoomState(chatRoom, isPrivateRoom) ?? false;
    const mediaPreviews = useMediaPreviews();
    const isCurrentUnreadable = !isReadableContent(mode === "chat" ? chatContent : defaultContent);

    const state = useMemo<ThemeScreenState>(
        () =>
            mode === "chat"
                ? {
                      mode,
                      current: chatTheme,
                      defaultTheme,
                      canChange: canChangeChat,
                      isPhotoHidden: !roomIsPrivate && !isMediaShown(mediaPreviews, roomIsPrivate),
                      isCurrentUnreadable,
                      hasOwnContent: hasContent(chatContent),
                      isDefaultPhoto: hasPhoto(defaultContent),
                  }
                : {
                      mode,
                      current: defaultTheme,
                      defaultTheme,
                      canChange: true,
                      isPhotoHidden: false,
                      isCurrentUnreadable,
                  },
        [
            mode,
            chatTheme,
            chatContent,
            defaultTheme,
            defaultContent,
            canChangeChat,
            mediaPreviews,
            roomIsPrivate,
            isCurrentUnreadable,
        ],
    );

    const save = useCallback(
        (edit: ThemeEdit): Promise<void> =>
            chatRoom ? sendChatTheme(client, chatRoom, edit) : DefaultChatThemeStore.for(client).edit(edit),
        [client, chatRoom],
    );

    const confirmPhoto = useCallback<ThemeScreen["confirmPhoto"]>(
        async (photo, placement) => {
            if (!chatRoom) return () => DefaultChatThemeStore.for(client).setLocalPhoto(photo, placement);
            const openedAt = Date.now();
            const [share] = await Modal.createDialog(SharePhotoDialog, undefined, undefined, false, false, {
                onBeforeClose: async (reason) =>
                    reason !== "backgroundClick" || Date.now() - openedAt > DOUBLE_CLICK_MS,
            }).finished;
            if (!share) return null;
            return async () => {
                // It can be lost while the dialog is open, and an upload cannot be taken back.
                if (!canChangeChatTheme(chatRoom.currentState, client)) throw new Error("No permission to set a theme");
                const uploaded = await uploadPhoto(client, photo, placement);
                await sendChatTheme(client, chatRoom, {
                    kind: "wallpaper",
                    wallpaper: { kind: "photo", photo: uploaded },
                });
            };
        },
        [client, chatRoom],
    );

    return { state, save, confirmPhoto };
}
