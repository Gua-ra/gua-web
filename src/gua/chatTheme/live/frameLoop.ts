/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type LiveWallpaperClock } from "./timing";

export const nextAnimationFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** Calls `onFrame` for each frame the clock draws, until the returned function stops it. */
export function runFrameLoop(clock: LiveWallpaperClock, onFrame: (nowMs: number) => void): () => void {
    let isStopped = false;
    let timer: number | undefined;
    let frame = requestAnimationFrame(function tick(now: number): void {
        if (!clock.onFrame(now)) {
            frame = requestAnimationFrame(tick);
            return;
        }
        onFrame(now);
        if (isStopped) return;
        // A timer, so a 120 Hz display does not wake the page for the frames the clock skips.
        timer = window.setTimeout(() => (frame = requestAnimationFrame(tick)), now + clock.sleepMs - performance.now());
    });
    return () => {
        isStopped = true;
        window.clearTimeout(timer);
        cancelAnimationFrame(frame);
    };
}
