/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MatrixEvent, RoomEvent } from "matrix-js-sdk/src/matrix";
import { Button, ContextMenu, IconButton, InlineSpinner, Menu, MenuItem, MenuTitle } from "@vector-im/compound-web";
import ArrowLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/arrow-left";
import DeleteIcon from "@vector-im/compound-design-tokens/assets/web/icons/delete";
import OverflowHorizontalIcon from "@vector-im/compound-design-tokens/assets/web/icons/overflow-horizontal";
import VisibilityOffIcon from "@vector-im/compound-design-tokens/assets/web/icons/visibility-off";
import VisibilityOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/visibility-on";

import { _t } from "../../languageHandler";
import Modal from "../../Modal";
import { IS_MAC } from "../../Keyboard";
import QuestionDialog from "../../components/views/dialogs/QuestionDialog";
import { useMatrixClientContext } from "../../contexts/MatrixClientContext";
import { useTypedEventEmitter } from "../../hooks/useEventEmitter";
import { clamp } from "../../shared-components/utils/numbers";
import { MediaEventHelper } from "../../utils/MediaEventHelper";
import { GifColumns, isNearEnd } from "./GifColumns";
import { useShouldAnimate } from "./media";
import { isGifMessage, pictureKeys, readSeenGif } from "./seenGifMessages";
import {
    clearSeenGifs,
    forgetSeenGifs,
    hideChatGifs,
    markSeenGifSent,
    type SeenGif,
    seenGifs,
    showHiddenChats,
    useSeenGifs,
} from "./seenGifs";
import { type ExpressionTarget, sendSeenGif } from "./senders";

const PAGE_SIZE = 20;

/** The narrowest and the widest tile, as width through height. */
const MIN_ASPECT_RATIO = 0.4;
const MAX_ASPECT_RATIO = 2.5;

/** A remembered GIF and its message, read again. */
export interface SeenGifMessage {
    seen: SeenGif;
    event: MatrixEvent;
}

interface List {
    messages: SeenGifMessage[];
    /** Not read yet. */
    waiting: SeenGif[];
    status: "loading" | "error" | "ready";
}

interface SeenGifMessages extends Pick<List, "messages" | "status"> {
    reload(): void;
    loadMore(): void;
}

const CLOSED: List = { messages: [], waiting: [], status: "loading" };

/** The GIFs of the user's chats, newest first and each picture once. Reads nothing until the section is open. */
export function useSeenGifMessages(isOpen: boolean): SeenGifMessages {
    const client = useMatrixClientContext();
    const userId = client.getSafeUserId();
    const { gifs } = useSeenGifs(userId);
    const [list, setList] = useState(CLOSED);
    const request = useRef<AbortController>(undefined);

    const load = useCallback(
        async (previous: SeenGifMessage[], waiting: SeenGif[], signal: AbortSignal): Promise<void> => {
            setList({ messages: previous, waiting, status: "loading" });
            const messages = [...previous];
            // Some are gone or show the same picture, so it reads on until there is one more page to see.
            const wanted = distinctPictures(previous).length + PAGE_SIZE;
            let isServerReached = true;
            let hasUnreachable = false;
            while (waiting.length > 0 && isServerReached && distinctPictures(messages).length < wanted) {
                const page = waiting.slice(0, PAGE_SIZE);
                waiting = waiting.slice(PAGE_SIZE);
                const read = await Promise.all(page.map((seen) => readSeenGif(client, seen)));
                if (signal.aborted) return;
                read.forEach((event, index) => {
                    if (event instanceof MatrixEvent) messages.push({ seen: page[index], event });
                });
                isServerReached = read.some((result) => result !== "unreachable");
                hasUnreachable ||= read.includes("unreachable");
            }
            setList({ messages, waiting, status: messages.length > 0 || !hasUnreachable ? "ready" : "error" });
        },
        [client],
    );

    const reload = useCallback(() => {
        request.current?.abort();
        request.current = new AbortController();
        void load([], seenGifs(userId).gifs, request.current.signal);
    }, [load, userId]);

    useEffect(() => {
        if (!isOpen) return;
        reload();
        return () => {
            request.current?.abort();
            setList(CLOSED);
        };
    }, [isOpen, reload]);

    // A message that was fetched on its own does not change when it is deleted in its chat.
    useTypedEventEmitter(isOpen ? client : undefined, RoomEvent.Redaction, (redaction: MatrixEvent) => {
        const deletedId = redaction.getAssociatedId();
        forgetSeenGifs(
            userId,
            gifs.filter(({ eventId }) => eventId === deletedId),
        );
    });

    // Hiding a chat or clearing the section takes its GIFs out of the open grid too.
    const { read, messages, waiting } = useMemo(() => {
        const stored = new Set(gifs.map(({ eventId }) => eventId));
        const read = list.messages.filter(({ seen }) => stored.has(seen.eventId));
        return {
            read,
            messages: distinctPictures(read),
            waiting: list.waiting.filter(({ eventId }) => stored.has(eventId)),
        };
    }, [gifs, list]);

    const loadMore = useCallback(() => {
        if (list.status === "ready" && waiting.length > 0) void load(read, waiting, request.current!.signal);
    }, [list.status, load, read, waiting]);

    // With every GIF on screen hidden, there is nothing left to scroll.
    useEffect(() => {
        if (messages.length === 0) loadMore();
    }, [messages, loadMore]);

    return { messages, status: list.status, reload, loadMore };
}

function distinctPictures(messages: SeenGifMessage[]): SeenGifMessage[] {
    const shown = new Set<string>();
    return messages.filter(({ event }) => {
        // It may have been removed since it was read.
        if (!isGifMessage(event)) return false;
        const keys = pictureKeys(event);
        const isNew = !keys.some((key) => shown.has(key));
        keys.forEach((key) => shown.add(key));
        return isNew;
    });
}

/** The sender's client wrote the size, so it can be anything. */
function tileSize({ width, height }: SeenGif): { width: number; height: number } {
    if (width <= 0 || height <= 0) return { width: 1, height: 1 };
    return { width, height: clamp(height, width / MAX_ASPECT_RATIO, width / MIN_ASPECT_RATIO) };
}

interface Props {
    gifs: SeenGifMessages;
    onSelect(gif: SeenGifMessage): void;
}

export function ChatGifs({ gifs: { messages, status, reload, loadMore }, onSelect }: Props): JSX.Element {
    const animate = useShouldAnimate();
    return (
        <>
            <div className="mx_GuaChatGifs_header">
                <h3 className="mx_GuaStickersTab_sectionTitle">{_t("gua|expressions|section_chats")}</h3>
                <ChatGifsMenu />
            </div>
            <div
                className="mx_GuaGifsTab_results"
                onScroll={(event) => {
                    if (isNearEnd(event.currentTarget)) loadMore();
                }}
            >
                <GifColumns
                    items={messages}
                    size={({ seen }) => tileSize(seen)}
                    renderTile={(gif) => (
                        <ChatGifTile
                            key={gif.seen.eventId}
                            gif={gif}
                            animate={animate}
                            onSelect={() => onSelect(gif)}
                        />
                    )}
                />
                {status === "loading" && (
                    <div className="mx_GuaExpressionPanel_message">
                        <InlineSpinner />
                    </div>
                )}
                {status === "error" && (
                    <div className="mx_GuaExpressionPanel_message">
                        <p>{_t("gua|expressions|gifs_load_failed")}</p>
                        <Button kind="secondary" size="sm" onClick={reload}>
                            {_t("action|try_again")}
                        </Button>
                    </div>
                )}
                {status === "ready" && messages.length === 0 && (
                    <p className="mx_GuaExpressionPanel_message">{_t("gua|expressions|chats_empty")}</p>
                )}
            </div>
        </>
    );
}

function ChatGifsMenu(): JSX.Element | null {
    const userId = useMatrixClientContext().getSafeUserId();
    const { gifs, hiddenChats } = useSeenGifs(userId);
    const [isOpen, setOpen] = useState(false);

    const confirmClear = async (): Promise<void> => {
        const { finished } = Modal.createDialog(QuestionDialog, {
            title: _t("gua|expressions|chats_clear_title"),
            description: _t("gua|expressions|chats_clear_description"),
            button: _t("action|clear"),
            danger: true,
        });
        const [confirmed] = await finished;
        if (confirmed) clearSeenGifs(userId);
    };

    if (gifs.length === 0 && hiddenChats.length === 0) return null;
    return (
        <Menu
            title={_t("gua|expressions|section_chats")}
            showTitle={false}
            open={isOpen}
            onOpenChange={setOpen}
            align="end"
            trigger={
                <IconButton size="32px" aria-label={_t("common|options")}>
                    <OverflowHorizontalIcon />
                </IconButton>
            }
        >
            {hiddenChats.length > 0 && (
                <>
                    <MenuTitle title={_t("gua|expressions|chats_hidden", { count: hiddenChats.length })} />
                    <MenuItem
                        Icon={VisibilityOnIcon}
                        label={_t("gua|expressions|chats_show_again")}
                        onSelect={() => showHiddenChats(userId)}
                    />
                </>
            )}
            {gifs.length > 0 && (
                <MenuItem Icon={DeleteIcon} kind="critical" label={_t("action|clear")} onSelect={confirmClear} />
            )}
        </Menu>
    );
}

function useLabel({ seen }: SeenGifMessage): string {
    const room = useMatrixClientContext().getRoom(seen.roomId);
    return _t("gua|expressions|gif_from_chat", { name: room?.name ?? "" });
}

interface TileProps {
    gif: SeenGifMessage;
    animate: boolean;
    onSelect(): void;
}

function ChatGifTile({ gif, animate, onSelect }: TileProps): JSX.Element {
    const { roomId } = gif.seen;
    const { width, height } = tileSize(gif.seen);
    const userId = useMatrixClientContext().getSafeUserId();
    const source = useGifSource(gif.event, animate);
    const label = useLabel(gif);
    return (
        <ContextMenu
            title={label}
            showTitle={false}
            hasAccessibleAlternative={false}
            trigger={
                <button
                    type="button"
                    className="mx_GuaGifsTab_tile"
                    aria-label={label}
                    style={{ aspectRatio: `${width} / ${height}` }}
                    onClick={onSelect}
                    onKeyDown={(event) => {
                        // Only browsers on a Mac do not open the menu for this key themselves.
                        if (!IS_MAC || event.key !== "F10" || !event.shiftKey) return;
                        const { left, bottom } = event.currentTarget.getBoundingClientRect();
                        event.currentTarget.dispatchEvent(
                            new MouseEvent("contextmenu", { bubbles: true, clientX: left, clientY: bottom }),
                        );
                    }}
                >
                    {source && <img src={source} alt="" loading="lazy" draggable={false} />}
                </button>
            }
        >
            <MenuItem
                Icon={VisibilityOffIcon}
                label={_t("gua|expressions|chats_hide")}
                onSelect={() => hideChatGifs(userId, roomId)}
            />
        </ContextMenu>
    );
}

interface PreviewProps {
    gif: SeenGifMessage;
    target: ExpressionTarget;
    onBack(): void;
    onFinished(): void;
}

/** Without a caption: what is sent says only "GIF". */
export function ChatGifPreview({ gif, target, onBack, onFinished }: PreviewProps): JSX.Element {
    const client = useMatrixClientContext();
    const source = useGifSource(gif.event, useShouldAnimate());
    const label = useLabel(gif);
    const [status, setStatus] = useState<"idle" | "sending" | "failed">("idle");

    const send = async (): Promise<void> => {
        if (status === "sending") return;
        setStatus("sending");
        try {
            // The message may have been removed, or its chat left, since the grid was opened.
            const event = await readSeenGif(client, gif.seen);
            if (!(event instanceof MatrixEvent)) return setStatus("failed");
            await sendSeenGif(client, target, event);
        } catch {
            // Not logged: the error can name the file.
            return setStatus("failed");
        }
        markSeenGifSent(client.getSafeUserId(), gif.seen);
        onFinished();
    };

    return (
        <div className="mx_GuaGifPreview">
            <div className="mx_GuaGifPreview_header">
                <button
                    type="button"
                    className="mx_GuaExpressionPanel_barButton"
                    aria-label={_t("action|back")}
                    onClick={onBack}
                >
                    <ArrowLeftIcon width={24} height={24} aria-hidden />
                </button>
            </div>
            <img className="mx_GuaGifPreview_image" src={source} alt={label} />
            <p className="mx_GuaGifPreview_credit">{label}</p>
            <div className="mx_GuaGifPreview_compose">
                {/* The tile that had the focus is gone. */}
                <Button autoFocus kind="primary" size="sm" disabled={status === "sending"} onClick={send}>
                    {status === "sending" ? <InlineSpinner /> : _t("gua|expressions|send")}
                </Button>
            </div>
            {status === "failed" && <p className="mx_GuaGifPreview_error">{_t("gua|expressions|gif_send_failed")}</p>}
        </div>
    );
}

/** Loads the picture as the timeline does, decrypted when it is encrypted. */
function useGifSource(event: MatrixEvent, animate: boolean): string | undefined {
    const [source, setSource] = useState<string>();
    useEffect(() => {
        let helper: MediaEventHelper | undefined;
        let isShown = true;
        const load = async (): Promise<void> => {
            helper = new MediaEventHelper(event);
            const url = await gifSource(helper, animate);
            if (isShown) setSource(url ?? undefined);
            else helper.destroy();
        };
        load().catch(() => {
            // The tile stays empty. Not logged: the error names the file.
        });
        return () => {
            isShown = false;
            helper?.destroy();
        };
    }, [event, animate]);
    return source;
}

/** The file, or a still when it should not move and there is one. */
async function gifSource(
    { media, sourceUrl, thumbnailUrl }: MediaEventHelper,
    animate: boolean,
): Promise<string | null> {
    if (animate) return sourceUrl.value;
    const still = (await thumbnailUrl.value) ?? (media.isEncrypted ? null : media.getThumbnailOfSourceHttp(800, 600));
    return still ?? sourceUrl.value;
}
