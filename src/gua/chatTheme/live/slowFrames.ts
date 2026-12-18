/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";

import { FrameWatchdog } from "./timing";

const COOL_DOWN_MS = 10 * 60 * 1000;

/** Set once frames are too slow, and cleared ten minutes later. */
export class SlowFrames {
    private isSlow = false;
    private readonly listeners = new Set<() => void>();

    public constructor(private readonly what: string) {}

    public get slow(): boolean {
        return this.isSlow;
    }

    public report(): void {
        if (this.isSlow) return;
        logger.warn(`${this.what} stay still for ten minutes: frames are too slow.`);
        this.set(true);
        window.setTimeout(() => this.set(false), COOL_DOWN_MS);
    }

    public subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private set(slow: boolean): void {
        this.isSlow = slow;
        for (const listener of this.listeners) listener();
    }
}

/** Also stops the thumbnails. */
export const wallpaperSlowFrames = new SlowFrames("Live wallpapers");
/** Never stops the chat's wallpaper or the preview. */
export const thumbnailSlowFrames = new SlowFrames("Live wallpaper thumbnails");

let thumbnailsStarting = 0;
let thumbnailsStarted = 0;

/** Building a thumbnail can hold up every frame of the page, so the frames until it has started count for no check. */
export async function whileThumbnailStarts(start: Promise<void>): Promise<void> {
    thumbnailsStarting++;
    try {
        await start;
    } finally {
        thumbnailsStarting--;
        thumbnailsStarted++;
    }
}

/** Starts again after each frame that a starting thumbnail may have held up. */
export class SlowFrameCheck {
    private watchdog: FrameWatchdog;
    private lastStarted = thumbnailsStarted;

    public constructor(private readonly fps?: number) {
        this.watchdog = new FrameWatchdog(fps);
    }

    public onFrame(frameMs: number): boolean {
        if (thumbnailsStarting > 0 || this.lastStarted !== thumbnailsStarted) {
            this.lastStarted = thumbnailsStarted;
            this.watchdog = new FrameWatchdog(this.fps);
        }
        return this.watchdog.onFrame(frameMs);
    }
}
