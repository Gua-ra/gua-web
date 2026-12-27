/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type IContent, MsgType } from "matrix-js-sdk/src/matrix";

/** False for a sticker, which has no message type. */
export function isAnimatedImage({ msgtype, info }: IContent): boolean {
    if (msgtype !== MsgType.Image) return false;
    return (
        info?.is_animated === true ||
        info?.["org.matrix.msc4230.is_animated"] === true ||
        info?.mimetype === "image/gif"
    );
}

/**
 * The body of a message, to show or speak as text. Without a caption the body of an animated image is its file name,
 * whose extension is only there for clients that need it to draw the picture.
 */
export function messageBodyText(content: IContent): string {
    const { body, filename } = content;
    const hasCaption = !!filename && filename !== body;
    if (typeof body !== "string" || hasCaption || !isAnimatedImage(content)) return body;
    return body.replace(/(?!^)\.(webp|gif)\s*$/i, "");
}
