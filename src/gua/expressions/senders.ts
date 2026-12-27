/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    EventType,
    type IContent,
    type IEventRelation,
    type MatrixClient,
    type MatrixEvent,
    MsgType,
    THREAD_RELATION_TYPE,
} from "matrix-js-sdk/src/matrix";

import { uploadFile } from "../../ContentMessages";
import { attachRelation } from "../../components/views/rooms/SendMessageComposer";
import { addReplyToMessageContent } from "../../utils/Reply";
import { doMaybeLocalRoomAction } from "../../utils/local-room";
import { BLURHASH_FIELD, createThumbnail } from "../../utils/image-media";
import { blobIsAnimated } from "../../utils/Image";
import { MediaEventHelper } from "../../utils/MediaEventHelper";
import { type JsonObject, numberField, type StickerImage } from "./StickerImage";
import { stickerContent } from "./stickerContent";
import { DEFAULT_GIF_BODY, type GifItem, type GifProviderDescription, gifForSending, isAllowedGifUrl } from "./gifs";

const MAX_DOWNLOAD_SIZE = 10_000_000;

/** Where a sticker or GIF goes: the composer's thread relation and the event it replies to, if any. */
export interface ExpressionTarget {
    roomId: string;
    relation?: IEventRelation;
    replyToEvent?: MatrixEvent;
    /** Ends the composer's reply once a sticker or GIF that answered it is sent. */
    endReply?: () => void;
    /** Brings the composer's timeline to its newest message once a sticker or GIF went to the client. */
    showSent?: () => void;
}

export class GifSendError extends Error {}

/** The host or the file is not what the provider may send. */
export class GifRefusedError extends GifSendError {}

export async function sendSticker(client: MatrixClient, target: ExpressionTarget, image: StickerImage): Promise<void> {
    const content = stickerContent(image, relatesTo(target));
    await send(client, target, EventType.Sticker, content);
}

export async function sendGif(
    client: MatrixClient,
    target: ExpressionTarget,
    provider: GifProviderDescription,
    item: GifItem,
    caption: string,
    fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<void> {
    const selection = gifForSending(item);
    if (!selection) throw new GifSendError("The GIF has no rendition to send");
    const [file, still] = await Promise.all([
        download(fetchFn, selection.file.url, provider),
        selection.still ? downloadStill(fetchFn, selection.still.url, provider) : undefined,
    ]);
    const credit = item.requiredCredit;
    // The credit names the GIF, so that what the user wrote is not taken for the author's.
    const lines = [caption.trim(), credit && `${selection.body} (${credit.credit}, ${credit.licence})`].filter(Boolean);
    await sendGifFile(client, target, {
        file,
        mimetype: await gifMimetype(file),
        width: selection.file.width,
        height: selection.file.height,
        still: still && selection.still && { ...selection.still, file: still },
        title: selection.body,
        caption: lines.join("\n"),
    });
}

/**
 * Sends the GIF of a message as a new one, with nothing in it that leads back to that message. An error can name the
 * file's address, so it must not be logged.
 */
export async function sendSeenGif(client: MatrixClient, target: ExpressionTarget, event: MatrixEvent): Promise<void> {
    const file = await new MediaEventHelper(event).sourceBlob.value;
    if (file.size > MAX_DOWNLOAD_SIZE) throw new GifRefusedError(`The GIF is larger than ${MAX_DOWNLOAD_SIZE} bytes`);
    const mimetype = await gifMimetype(file);
    const still = await drawStill(new Blob([file], { type: mimetype }));
    const { info } = event.getContent();
    await sendGifFile(client, target, {
        file,
        mimetype,
        width: still?.info.w ?? numberField(info, "w"),
        height: still?.info.h ?? numberField(info, "h"),
        still: still && {
            file: still.thumbnail,
            width: still.info.thumbnail_info!.w!,
            height: still.info.thumbnail_info!.h!,
        },
        title: DEFAULT_GIF_BODY,
    });
}

interface GifToSend {
    file: Blob;
    mimetype: string;
    width?: number;
    height?: number;
    still?: { file: Blob; width: number; height: number };
    title: string;
    caption?: string;
}

async function sendGifFile(client: MatrixClient, target: ExpressionTarget, gif: GifToSend): Promise<void> {
    const { file, mimetype, still, title, caption } = gif;
    const filename = `${title}.${mimetype === "image/gif" ? "gif" : "webp"}`;
    const info: JsonObject = {
        "h": gif.height,
        "is_animated": true,
        "org.matrix.msc4230.is_animated": true,
        mimetype,
        "size": file.size,
        "w": gif.width,
    };
    const content: JsonObject = {
        msgtype: MsgType.Image,
        // Web clients draw a picture only when the name ends like one, and show a body as text only next to a file name.
        body: caption || filename,
        ...(caption && { filename }),
        info,
    };

    if (still) {
        const thumbnail = await uploadFile(client, target.roomId, still.file);
        content.info = {
            ...info,
            thumbnail_info: {
                h: still.height,
                mimetype: "image/jpeg",
                size: still.file.size,
                w: still.width,
            },
            ...(thumbnail.file ? { thumbnail_file: thumbnail.file } : { thumbnail_url: thumbnail.url }),
            ...(await blurhash(still.file, still.width, still.height)),
        };
    }

    const uploaded = await uploadFile(client, target.roomId, new File([file], filename, { type: mimetype }));
    if (uploaded.file) content.file = uploaded.file;
    else content.url = uploaded.url;

    const relates = relatesTo(target);
    await send(client, target, EventType.RoomMessage, relates ? { ...content, "m.relates_to": relates } : content);
}

/** The `m.relates_to` the composer would give a message sent from it now. */
function relatesTo(target: ExpressionTarget): JsonObject | undefined {
    const draft: IContent = {};
    attachRelation(draft, target.relation);
    if (target.replyToEvent) addReplyToMessageContent(draft, target.replyToEvent);
    return draft["m.relates_to"] as JsonObject | undefined;
}

async function send(
    client: MatrixClient,
    target: ExpressionTarget,
    type: EventType,
    content: JsonObject,
): Promise<void> {
    const threadId =
        target.relation?.rel_type === THREAD_RELATION_TYPE.name ? (target.relation.event_id ?? null) : null;
    try {
        await doMaybeLocalRoomAction(
            target.roomId,
            (roomId) => client.sendEvent(roomId, threadId, type as EventType.RoomMessage, content as never),
            client,
        );
    } finally {
        // As after a text message, the echo comes into view whether it was sent or failed.
        target.showSent?.();
    }
    // Only after the send: a failed one keeps the reply for the next try, as on the phones.
    if (target.replyToEvent) target.endReply?.();
}

async function download(fetchFn: typeof fetch, url: string, provider: GifProviderDescription): Promise<Blob> {
    if (!isAllowedGifUrl(url, provider)) throw new GifRefusedError("The GIF is not on a host of its provider");
    // A page cannot see where a redirect leads before it is followed, so none is followed.
    const response = await fetchFn(url, { credentials: "omit", redirect: "error" });
    if (!response.ok || !response.body) throw new GifSendError(`The GIF host answered ${response.status}`);

    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let size = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        size += chunk.value.length;
        if (size > MAX_DOWNLOAD_SIZE) {
            await reader.cancel();
            throw new GifRefusedError(`The GIF is larger than ${MAX_DOWNLOAD_SIZE} bytes`);
        }
        chunks.push(chunk.value);
    }
    return new Blob(chunks);
}

/** The still is only the thumbnail, so the GIF goes without one that cannot be fetched. */
async function downloadStill(
    fetchFn: typeof fetch,
    url: string,
    provider: GifProviderDescription,
): Promise<Blob | undefined> {
    let still: Blob;
    try {
        still = await download(fetchFn, url, provider);
    } catch (error) {
        if (error instanceof GifRefusedError) throw error;
        return undefined;
    }
    const [first, second, third] = new Uint8Array(await still.slice(0, 3).arrayBuffer());
    if (first !== 0xff || second !== 0xd8 || third !== 0xff) throw new GifRefusedError("The still is not a JPEG");
    return new Blob([still], { type: "image/jpeg" });
}

/** Read from the file itself, because the host may call it anything. */
async function gifMimetype(file: Blob): Promise<string> {
    if (await blobIsAnimated("image/webp", file)) return "image/webp";
    if (/^GIF8[79]a$/.test(await file.slice(0, 6).text())) return "image/gif";
    throw new GifRefusedError("The file is neither an animated WebP nor a GIF");
}

/** The GIF still goes without a blurhash when the browser cannot decode it. */
async function blurhash(still: Blob, width: number, height: number): Promise<JsonObject> {
    const info = (await drawStill(still, width, height))?.info;
    return info?.[BLURHASH_FIELD] ? { [BLURHASH_FIELD]: info[BLURHASH_FIELD] } : {};
}

/** The first frame as a JPEG, or undefined when the browser cannot decode the picture. */
async function drawStill(
    picture: Blob,
    width?: number,
    height?: number,
): Promise<Awaited<ReturnType<typeof createThumbnail>> | undefined> {
    let url: string | undefined;
    try {
        url = URL.createObjectURL(picture);
        const image = new Image();
        image.src = url;
        await image.decode();
        return await createThumbnail(image, width ?? image.naturalWidth, height ?? image.naturalHeight, "image/jpeg");
    } catch {
        return undefined;
    } finally {
        if (url) URL.revokeObjectURL(url);
    }
}
