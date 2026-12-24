/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useContext, useEffect, useRef } from "react";
import { type IEventRelation, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import classNames from "classnames";

import { _t } from "../../languageHandler";
import Modal from "../../Modal";
import dis from "../../dispatcher/dispatcher";
import SettingsStore from "../../settings/SettingsStore";
import { useScopedRoomContext } from "../../contexts/ScopedRoomContext";
import ContextMenu, { aboveLeftOf, type MenuProps, useContextMenu } from "../../components/structures/ContextMenu";
import { CollapsibleButton } from "../../components/views/rooms/CollapsibleButton";
import { OverflowMenuContext } from "../../components/views/rooms/MessageComposerButtons";
import { ExpressionPanel } from "./ExpressionPanel";
import { type GifProvider } from "./gifs";
import { gifProvider as bundledGifProvider } from "./klipy";
import StickerEditorDialog from "./StickerEditorDialog";
import { showError } from "./StickersTab";

interface Props {
    room: Room;
    relation?: IEventRelation;
    replyToEvent?: MatrixEvent;
    addEmoji(unicode: string): boolean;
    menuPosition?: MenuProps;
    className?: string;
    gifProvider?: GifProvider;
}

/** Takes the place of the emoji button while the stickers and GIFs flag is on. */
export function ExpressionButton({
    room,
    relation,
    replyToEvent,
    addEmoji,
    menuPosition,
    className,
    gifProvider = bundledGifProvider(),
}: Props): JSX.Element {
    const overflowMenuCloser = useContext(OverflowMenuContext);
    const { timelineRenderingType } = useScopedRoomContext("timelineRenderingType");
    const [menuDisplayed, button, openMenu, closeMenu] = useContextMenu();
    const fileInput = useRef<HTMLInputElement>(null);
    const currentReply = useRef(replyToEvent);
    useEffect(() => {
        currentReply.current = replyToEvent;
        return () => {
            currentReply.current = undefined;
        };
    }, [replyToEvent]);
    const isShown = useRef(false);
    useEffect(() => {
        isShown.current = true;
        return () => {
            isShown.current = false;
        };
    }, []);

    const endReply = (): void => {
        // A GIF can take seconds to upload: a reply chosen meanwhile, or one in a chat opened meanwhile, stays.
        if (!replyToEvent || currentReply.current?.getId() !== replyToEvent.getId()) return;
        dis.dispatch({ action: "reply_to_event", event: null, context: timelineRenderingType });
    };
    const showSent = (): void => {
        // A chat left while a GIF was uploading is not scrolled.
        if (!isShown.current || !SettingsStore.getValue("scrollToBottomOnMessageSent")) return;
        dis.dispatch({ action: "scroll_to_bottom", timelineRenderingType });
    };
    const target = { roomId: room.roomId, relation, replyToEvent, endReply, showSent };

    const onFinished = (): void => {
        closeMenu();
        overflowMenuCloser?.();
    };

    const onFileChosen = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        let image: ImageBitmap;
        try {
            image = await createImageBitmap(file);
        } catch (error) {
            logger.warn("Could not decode a picture for a sticker", error);
            showError(_t("gua|expressions|editor_unreadable"));
            return;
        }
        const { finished } = Modal.createDialog(StickerEditorDialog, { image, target });
        finished.finally(() => image.close());
    };

    let contextMenu: React.ReactElement | null = null;
    if (menuDisplayed && button.current) {
        const position = menuPosition ?? aboveLeftOf(button.current.getBoundingClientRect());
        contextMenu = (
            <ContextMenu {...position} onFinished={onFinished} managed={false}>
                <ExpressionPanel
                    room={room}
                    target={target}
                    addEmoji={addEmoji}
                    onFinished={onFinished}
                    gifProvider={gifProvider}
                    onCreateSticker={() => {
                        // The panel sits above dialogs, so it closes before the editor opens.
                        onFinished();
                        fileInput.current?.click();
                    }}
                />
            </ContextMenu>
        );
    }

    return (
        <>
            <CollapsibleButton
                className={classNames("mx_EmojiButton", className, { mx_EmojiButton_highlight: menuDisplayed })}
                iconClassName="mx_EmojiButton_icon"
                onClick={openMenu}
                title={gifProvider.isAvailable ? _t("gua|expressions|open") : _t("gua|expressions|open_no_gifs")}
                inputRef={button}
            />
            <input
                ref={fileInput}
                type="file"
                accept="image/*"
                className="mx_GuaExpressionButton_fileInput"
                onChange={onFileChosen}
            />
            {contextMenu}
        </>
    );
}
