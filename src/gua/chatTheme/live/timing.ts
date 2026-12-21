/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

const LIVE_WALLPAPER_FPS = 30;
export const LIVE_THUMBNAIL_FPS = 15;
/** Allows for timer jitter, so 60, 90 and 120 Hz displays all draw every 33 ms and a 50 ms frame is not slow. */
const FRAME_TOLERANCE_MS = 4;

/** Wraps the time before it loses float precision. */
const TIME_PERIOD_SECONDS = 1800;
/** How long a wallpaper takes to fade out before its time wraps, and to fade back in after it. */
const RESTART_FADE_SECONDS = 1;
const PULSE_RISE_SECONDS = 0.25;
const PULSE_DECAY_SECONDS = 0.9;
const PULSE_END_SECONDS = 4.2;

/** The shader's `u_time`: it starts at the still's time, so the first frame is the still. */
export function liveWallpaperTime(stillTime: number, elapsedSeconds: number): number {
    return (stillTime + elapsedSeconds) % TIME_PERIOD_SECONDS;
}

/** The live view's opacity over its still: 0 where the time wraps, which would be a jump in most artworks. */
export function liveWallpaperRestartOpacity(stillTime: number, elapsedSeconds: number): number {
    const total = stillTime + elapsedSeconds;
    const sinceWrap = total % TIME_PERIOD_SECONDS;
    const untilWrap = TIME_PERIOD_SECONDS - sinceWrap;
    const distance = total < TIME_PERIOD_SECONDS ? untilWrap : Math.min(sinceWrap, untilWrap);
    return Math.min(1, distance / RESTART_FADE_SECONDS);
}

export function sendPulse(secondsSinceStart: number): number {
    if (secondsSinceStart < 0 || secondsSinceStart > PULSE_END_SECONDS) return 0;
    const rise = Math.min(1, secondsSinceStart / PULSE_RISE_SECONDS);
    const decay = Math.exp(-Math.max(0, secondsSinceStart - PULSE_RISE_SECONDS) / PULSE_DECAY_SECONDS);
    return rise * rise * (3 - 2 * rise) * decay;
}

function sendPulseRiseSeconds(value: number): number {
    return PULSE_RISE_SECONDS * (0.5 - Math.sin(Math.asin(1 - 2 * value) / 3));
}

/**
 * A send during a pulse does not restart it from 0, which would snap the shaders' rings back: the new pulse starts at
 * the point of its rising edge that matches the current value.
 */
export class SendPulse {
    private startMs?: number;

    public send(nowMs: number): void {
        const current = this.startMs === undefined ? 0 : sendPulse((nowMs - this.startMs) / 1000);
        this.startMs = nowMs - sendPulseRiseSeconds(current) * 1000;
    }

    public at(nowMs: number): number {
        return this.startMs === undefined ? 0 : sendPulse((nowMs - this.startMs) / 1000);
    }
}

/** Advances only with drawn frames, at most `fps` a second, so a pause freezes the frame. */
export class LiveWallpaperClock {
    private elapsedMs = 0;
    private lastFrameMs?: number;
    private readonly frameMs: number;

    public constructor(
        private readonly stillTime: number,
        fps = LIVE_WALLPAPER_FPS,
    ) {
        this.frameMs = 1000 / fps;
    }

    public get elapsedSeconds(): number {
        return this.elapsedMs / 1000;
    }

    public get time(): number {
        return liveWallpaperTime(this.stillTime, this.elapsedSeconds);
    }

    public get restartOpacity(): number {
        return liveWallpaperRestartOpacity(this.stillTime, this.elapsedSeconds);
    }

    /** How long a frame loop can sleep after a drawn frame, ending one tolerance before the next one is due. */
    public get sleepMs(): number {
        return this.frameMs - 2 * FRAME_TOLERANCE_MS;
    }

    /** The next frame starts from the current one, so time spent paused does not count. */
    public resume(): void {
        this.lastFrameMs = undefined;
    }

    public onFrame(frameMs: number): boolean {
        if (this.lastFrameMs !== undefined) {
            const delta = frameMs - this.lastFrameMs;
            if (delta < this.frameMs - FRAME_TOLERANCE_MS) return false;
            this.elapsedMs += delta;
        }
        this.lastFrameMs = frameMs;
        return true;
    }
}

const WATCHDOG_WINDOW_MS = 2000;
/** With fewer frames one stray frame would decide the 90th percentile, so the median does. */
const WATCHDOG_PERCENTILE_FRAMES = 10;
const WATCHDOG_MEDIAN_FRAMES = 3;

/**
 * Trips when the 90th percentile frame interval, or the median of a full window with few frames, is over the limit in
 * two windows close together: a sync or opening a large room rarely stalls that long, a GPU that is too slow does. The
 * first two frames are skipped while the browser finishes the shader.
 */
export class FrameWatchdog {
    private frames: { endMs: number; durationMs: number }[] = [];
    private lastFrameMs?: number;
    private framesBeforeWindow = 2;
    private windowStartMs = 0;
    private firstSlowWindowMs?: number;
    private tripped = false;
    private readonly limitMs: number;

    public constructor(fps = LIVE_WALLPAPER_FPS) {
        this.limitMs = (1.5 * 1000) / fps + FRAME_TOLERANCE_MS;
    }

    public onFrame(frameMs: number): boolean {
        if (this.tripped) return true;
        const previous = this.lastFrameMs;
        this.lastFrameMs = frameMs;
        if (this.framesBeforeWindow > 0) {
            this.framesBeforeWindow--;
            this.windowStartMs = frameMs;
            return false;
        }
        this.frames.push({ endMs: frameMs, durationMs: frameMs - previous! });
        while (this.frames[0].endMs <= frameMs - WATCHDOG_WINDOW_MS) this.frames.shift();
        if (!this.isWindowSlow(frameMs)) return false;
        const first = this.firstSlowWindowMs;
        if (first !== undefined && frameMs - first <= 2 * WATCHDOG_WINDOW_MS) {
            this.tripped = true;
        } else {
            this.firstSlowWindowMs = frameMs;
            this.windowStartMs = frameMs;
            this.frames = [];
        }
        return this.tripped;
    }

    private isWindowSlow(frameMs: number): boolean {
        const count = this.frames.length;
        if (count >= WATCHDOG_PERCENTILE_FRAMES) return this.percentile(0.9) > this.limitMs;
        const isFull = frameMs - this.windowStartMs >= WATCHDOG_WINDOW_MS;
        return isFull && count >= WATCHDOG_MEDIAN_FRAMES && this.percentile(0.5) > this.limitMs;
    }

    private percentile(fraction: number): number {
        const sorted = this.frames.map((f) => f.durationMs).sort((a, b) => a - b);
        return sorted[Math.ceil(sorted.length * fraction) - 1];
    }
}

export type WallpaperMotion = "animating" | "paused" | "still";

export interface MotionConditions {
    rendererUnavailable: boolean;
    reducedMotion: boolean;
    slowFrames: boolean;
    hidden: boolean;
    unfocused: boolean;
    offScreen: boolean;
    covered: boolean;
}

export function wallpaperMotion(conditions: MotionConditions): WallpaperMotion {
    if (conditions.rendererUnavailable || conditions.reducedMotion || conditions.slowFrames) return "still";
    if (conditions.hidden || conditions.unfocused || conditions.offScreen || conditions.covered) return "paused";
    return "animating";
}
