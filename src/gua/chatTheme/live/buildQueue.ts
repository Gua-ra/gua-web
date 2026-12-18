/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

const waiting: (() => void)[] = [];
const waitingThumbnails: (() => void)[] = [];
let building = false;

/** Builds one shader at a time, and those of the chat and the preview before any waiting thumbnail. */
export async function buildInTurn<T>(build: () => Promise<T>, isThumbnail = false): Promise<T> {
    if (building) {
        await new Promise<void>((resolve) => (isThumbnail ? waitingThumbnails : waiting).push(resolve));
    }
    building = true;
    try {
        return await build();
    } finally {
        const next = waiting.shift() ?? waitingThumbnails.shift();
        if (next) next();
        else building = false;
    }
}
