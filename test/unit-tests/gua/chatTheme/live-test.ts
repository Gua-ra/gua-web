/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fixtures from "./fixtures/live-wallpaper-motion-fixtures.json";
import { runFrameLoop } from "../../../../src/gua/chatTheme/live/frameLoop";
import { SlowFrameCheck, whileThumbnailStarts } from "../../../../src/gua/chatTheme/live/slowFrames";
import {
    FrameWatchdog,
    LIVE_THUMBNAIL_FPS,
    LiveWallpaperClock,
    liveWallpaperRestartOpacity,
    liveWallpaperTime,
    SendPulse,
    sendPulse,
    wallpaperMotion,
    type MotionConditions,
} from "../../../../src/gua/chatTheme/live/timing";

const NONE: MotionConditions = {
    rendererUnavailable: false,
    reducedMotion: false,
    slowFrames: false,
    hidden: false,
    unfocused: false,
    offScreen: false,
    covered: false,
};

function feed(watchdog: Pick<FrameWatchdog, "onFrame">, intervalMs: number, count: number, startMs = 0): boolean {
    let tripped = false;
    for (let i = 0; i < count; i++) tripped = watchdog.onFrame(startMs + i * intervalMs);
    return tripped;
}

describe("live wallpaper timing", () => {
    it.each(fixtures.pulse.cases.map((c) => [c.name, c] as const))(
        "plays the shared pulse case %s",
        (_name, fixture) => {
            const pulse = new SendPulse();
            let sent = 0;
            for (const [time, expected] of fixture.samples) {
                while (sent < fixture.sends.length && fixture.sends[sent] <= time)
                    pulse.send(fixture.sends[sent++] * 1000);
                expect(Math.abs(pulse.at(time * 1000) - expected)).toBeLessThan(1e-9);
            }
            expect(sent).toBe(fixture.sends.length);
        },
    );

    it("uses the shared envelope", () => {
        expect([fixtures.pulse.rise, fixtures.pulse.decay, fixtures.pulse.end]).toEqual([0.25, 0.9, 4.2]);
        expect(sendPulse(-0.01)).toBe(0);
        expect(sendPulse(0.25)).toBe(1);
        expect(sendPulse(4.21)).toBe(0);
    });

    it("starts at the still and wraps every 30 minutes", () => {
        expect(liveWallpaperTime(151, 0)).toBe(151);
        expect(liveWallpaperTime(151, 1700)).toBe(51);
    });

    it("fades through the still where the time wraps, and not at the start", () => {
        const opacities = [0, 1799, 1799.75, 1800, 1800.5, 1801, 3599.5].map((t) => liveWallpaperRestartOpacity(0, t));
        expect(opacities).toEqual([1, 1, 0.25, 0, 0.5, 1, 0.5]);
        expect(liveWallpaperRestartOpacity(48, 1752)).toBe(0);
    });

    it("draws at most 30 frames a second, and a paused clock does not advance", () => {
        const clock = new LiveWallpaperClock(24);
        expect(clock.onFrame(1000)).toBe(true);
        expect(clock.time).toBe(24);
        expect(clock.onFrame(1016.7)).toBe(false);
        expect(clock.onFrame(1029.4)).toBe(true);
        expect(clock.time).toBeCloseTo(24.0294, 9);
        clock.resume();
        expect(clock.onFrame(9000)).toBe(true);
        expect(clock.time).toBeCloseTo(24.0294, 9);
        expect(clock.onFrame(9029.2)).toBe(false);
    });

    it.each([
        [60, 4],
        [90, 6],
        [120, 8],
    ])("draws a thumbnail 15 times a second on a %s Hz display", (hertz, every) => {
        const clock = new LiveWallpaperClock(0, LIVE_THUMBNAIL_FPS);
        const drawn = Array.from({ length: 4 * every }, (_, i) => clock.onFrame((i * 1000) / hertz));
        expect(drawn.map((isDrawn, i) => (isDrawn ? i : -1)).filter((i) => i >= 0)).toEqual([
            0,
            every,
            2 * every,
            3 * every,
        ]);
        expect(clock.sleepMs).toBeCloseTo(1000 / 15 - 8, 9);
    });

    it("ends a frame loop that is stopped while it draws", () => {
        jest.useFakeTimers();
        try {
            const onFrame = jest.fn(() => stop());
            const stop = runFrameLoop(new LiveWallpaperClock(0), onFrame);
            jest.advanceTimersByTime(1000);
            expect(onFrame).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it("trips for thumbnails over 104 ms", () => {
        expect(feed(new FrameWatchdog(LIVE_THUMBNAIL_FPS), 1000 / 15, 60)).toBe(false);
        expect(feed(new FrameWatchdog(LIVE_THUMBNAIL_FPS), 104, 40)).toBe(false);
        expect(feed(new FrameWatchdog(LIVE_THUMBNAIL_FPS), 104.001, 22)).toBe(true);
    });

    it("trips when the 90th percentile frame is over 54 ms in two windows in a row", () => {
        expect(feed(new FrameWatchdog(), 53.999, 40)).toBe(false);
        expect(feed(new FrameWatchdog(), 54, 40)).toBe(false);
        expect(feed(new FrameWatchdog(), 54.001, 40)).toBe(true);
        expect(feed(new FrameWatchdog(), 54.001, 21)).toBe(false);
        expect(feed(new FrameWatchdog(), 54.001, 22)).toBe(true);
    });

    it("needs ten frames in a window that is not full and skips the first two of a run", () => {
        const watchdog = new FrameWatchdog();
        expect(watchdog.onFrame(0)).toBe(false);
        expect(watchdog.onFrame(5000)).toBe(false);
        expect(feed(watchdog, 100, 9, 5100)).toBe(false);
        expect(watchdog.onFrame(6000)).toBe(false);
        expect(feed(watchdog, 100, 9, 6100)).toBe(false);
        expect(watchdog.onFrame(7000)).toBe(true);
    });

    it.each([
        [223, 4237],
        [500, 4500],
        [900, 6300],
    ])("trips on frames of %s ms, too few for a percentile, after two full windows", (intervalMs, trippedAtMs) => {
        const watchdog = new FrameWatchdog(LIVE_THUMBNAIL_FPS);
        let nowMs = 0;
        while (!watchdog.onFrame(nowMs) && nowMs < 20_000) nowMs += intervalMs;
        expect(nowMs).toBe(trippedAtMs);
    });

    it.each([
        [1500, 90],
        [1900, 6],
        [2500, 3],
        [5000, 3],
    ])("lets a stall of %s ms after every %s good frames pass", (stallMs, goodFrames) => {
        const watchdog = new FrameWatchdog();
        for (let startMs = 0; startMs < 60_000; startMs += stallMs + goodFrames * 33) {
            expect(feed(watchdog, 33, goodFrames + 1, startMs)).toBe(false);
        }
    });

    it("does not count a frame during which a whole thumbnail started", async () => {
        const check = new SlowFrameCheck();
        for (let nowMs = 0; nowMs < 10_000; nowMs += 100) {
            await whileThumbnailStarts(Promise.resolve());
            expect(check.onFrame(nowMs)).toBe(false);
        }
        expect(feed(check, 100, 60, 10_000)).toBe(true);
    });

    it("lets a short stall pass, such as a sync or opening a large room", () => {
        const watchdog = new FrameWatchdog();
        feed(watchdog, 33, 62);
        expect(feed(watchdog, 100, 6, 2113)).toBe(false);
        expect(feed(watchdog, 33, 200, 2713)).toBe(false);
    });

    it("forgets a slow window once the next two window lengths pass smoothly", () => {
        const watchdog = new FrameWatchdog();
        expect(feed(watchdog, 100, 12)).toBe(false);
        expect(feed(watchdog, 33, 130, 1200)).toBe(false);
        expect(feed(watchdog, 100, 11, 5490)).toBe(false);
        expect(watchdog.onFrame(6600)).toBe(false);
    });

    it("prefers the still over a pause", () => {
        expect(wallpaperMotion(NONE)).toBe("animating");
        expect(wallpaperMotion({ ...NONE, covered: true })).toBe("paused");
        expect(wallpaperMotion({ ...NONE, hidden: true, reducedMotion: true })).toBe("still");
        expect(wallpaperMotion({ ...NONE, offScreen: true, slowFrames: true })).toBe("still");
        expect(wallpaperMotion({ ...NONE, unfocused: true, rendererUnavailable: true })).toBe("still");
    });
});
