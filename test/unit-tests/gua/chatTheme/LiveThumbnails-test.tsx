/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, cleanup, fireEvent, render, screen } from "jest-matrix-react";
import { logger } from "matrix-js-sdk/src/logger";

import { LiveThumbnails } from "../../../../src/gua/chatTheme/live/LiveThumbnails";
import { LiveWallpaperCanvas } from "../../../../src/gua/chatTheme/live/LiveWallpaperCanvas";
import { thumbnailSlowFrames, wallpaperSlowFrames } from "../../../../src/gua/chatTheme/live/slowFrames";
import { type WallpaperMotion } from "../../../../src/gua/chatTheme/live/timing";
import { type ArtworkId, getArtwork } from "../../../../src/gua/chatTheme/model/artworks";
import { plateUrl } from "../../../../src/gua/chatTheme/model/artworkAssets";
import { type Wallpaper } from "../../../../src/gua/chatTheme/model/types";
import { WallpaperThumbnail } from "../../../../src/gua/chatTheme/render/WallpaperLayer";
import Modal, { ModalManagerEvent } from "../../../../src/Modal";
import { fakeWebGl } from "./fakeWebGl";

/** Downloads of shader files, which may give another source. */
const mockDownloads = new Map<string, Promise<string | void>>();

// Each shader's source names its artwork.
jest.mock("../../../../src/gua/chatTheme/live/liveShaders", () => ({
    LIVE_SHADERS: {
        get: (id: string) => async () => ({
            default: (await mockDownloads.get(id)) ?? `precision highp float;\n// ${id}\nvoid main(){}`,
        }),
    },
}));

jest.mock("../../../../src/gua/chatTheme/model/artworkAssets", () => ({
    ...jest.requireActual("../../../../src/gua/chatTheme/model/artworkAssets"),
    plateUrl: jest.fn(),
}));

class FakeIntersectionObserver {
    public static all = new Set<FakeIntersectionObserver>();
    public readonly targets = new Set<Element>();
    private readonly threshold: number;
    public constructor(
        private readonly callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
    ) {
        this.threshold = Math.min(...[options?.threshold ?? 0].flat());
        FakeIntersectionObserver.all.add(this);
    }
    public observe = (target: Element): void => void this.targets.add(target);
    public unobserve = (target: Element): void => void this.targets.delete(target);
    public disconnect = (): void => {
        this.targets.clear();
        FakeIntersectionObserver.all.delete(this);
    };
    public static show(ratios: Map<Element, number>): void {
        for (const observer of FakeIntersectionObserver.all) {
            const entries = [...ratios]
                .filter(([target]) => observer.targets.has(target))
                .map(([target, intersectionRatio]) => ({
                    target,
                    intersectionRatio,
                    // Chrome also says no below the lowest threshold.
                    isIntersecting: intersectionRatio > 0 && intersectionRatio >= observer.threshold,
                }));
            if (entries.length) {
                observer.callback(entries as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
            }
        }
    }
}

const RealIntersectionObserver = window.IntersectionObserver;
const STILL = { silk: getArtwork("silk").stillTime!, ipe: getArtwork("ipe").stillTime! };

describe("LiveThumbnails", () => {
    let frameMs: number;
    let reducedMotion: boolean;
    /** Requested frames that have neither run nor been cancelled. */
    let pendingFrames: Set<number>;
    let reducedMotionListeners: Set<() => void>;
    let pixelRatioListeners: Set<() => void>;

    beforeEach(() => {
        jest.useFakeTimers();
        frameMs = 1000 / 60;
        reducedMotion = false;
        pendingFrames = new Set();
        reducedMotionListeners = new Set();
        pixelRatioListeners = new Set();
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
            const id = window.setTimeout(
                () => {
                    pendingFrames.delete(id);
                    callback(performance.now());
                },
                frameMs - (performance.now() % frameMs),
            );
            pendingFrames.add(id);
            return id;
        });
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
            pendingFrames.delete(id);
            window.clearTimeout(id);
        });
        jest.spyOn(document, "hasFocus").mockReturnValue(true);
        jest.spyOn(CanvasRenderingContext2D.prototype, "drawImage").mockImplementation(() => {});
        window.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver;
        window.matchMedia = jest.fn((query: string) => {
            const listeners = query.includes("reduced-motion")
                ? reducedMotionListeners
                : query.includes("resolution")
                  ? pixelRatioListeners
                  : new Set();
            return {
                matches: reducedMotion && query.includes("reduced-motion"),
                addEventListener: (_: string, listener: () => void) => listeners.add(listener),
                removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
            };
        }) as unknown as typeof window.matchMedia;
    });

    afterEach(async () => {
        cleanup();
        // Clears the slow-frame flags.
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
        jest.mocked(plateUrl).mockReset();
        mockDownloads.clear();
        window.IntersectionObserver = RealIntersectionObserver;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
    /** Advances the frame loop until it waits on a requested frame, or sleeps in its timer with no frame requested. */
    const untilLoopWaits = async (onFrame: boolean): Promise<void> => {
        for (let i = 0; pendingFrames.size > 0 !== onFrame && i < 100; i++) await wait(1);
        expect(pendingFrames.size > 0).toBe(onFrame);
    };
    /** A stop that misses the requested frame shows only in the first, one that misses the timer only in the second. */
    const loopMoments: [string, boolean][] = [
        ["while it waits on a frame", true],
        ["while it sleeps between frames", false],
    ];
    /** As the browser does when the setting changes while the page is open. */
    const preferReducedMotion = (prefers: boolean): void => {
        reducedMotion = prefers;
        act(() => reducedMotionListeners.forEach((listener) => listener()));
    };

    const gallery = (ids: ArtworkId[], dark = false) => (
        <LiveThumbnails>
            {ids.map((art, index) => (
                <WallpaperThumbnail
                    key={index}
                    wallpaper={{ kind: "art", art } as Wallpaper}
                    appearance={{ dark, increasedContrast: false, reducedTransparency: false }}
                    width={84}
                    height={182}
                />
            ))}
        </LiveThumbnails>
    );

    const preview = (onMotion?: (motion: WallpaperMotion) => void) => (
        <LiveWallpaperCanvas
            artwork={getArtwork("lagoon")}
            dark={false}
            width={400}
            height={300}
            inDialog={true}
            onMotion={onMotion}
        />
    );

    const tiles = (container: HTMLElement): HTMLElement[] =>
        Array.from(container.querySelectorAll<HTMLElement>(".mx_GuaWallpaper_layer"));
    const show = (shown: HTMLElement[], ratio = 1) =>
        act(() =>
            FakeIntersectionObserver.show(
                new Map(shown.map((tile) => [tile.querySelector(".mx_GuaWallpaper_liveFrame")!, ratio])),
            ),
        );
    /** Which tiles have a moving canvas over their still. */
    const moving = (container: HTMLElement): number[] =>
        tiles(container).flatMap((tile, index) => (tile.querySelector("canvas") ? [index] : []));

    async function start(ids: ArtworkId[], options: Parameters<typeof fakeWebGl>[0] = { isBuilding: () => false }) {
        const webGl = fakeWebGl(options);
        const result = render(gallery(ids));
        await wait(0);
        show(tiles(result.container).filter((tile) => tile.querySelector(".mx_GuaWallpaper_liveFrame")));
        await wait(1000);
        return { ...result, ...webGl };
    }

    it("moves the live tiles that are at least half visible, and no other", async () => {
        const { draws } = fakeWebGl({ isBuilding: () => false });
        const { container } = render(gallery(["silk", "guara", "ipe", "lagoon"]));
        const [silk, guara, ipe] = tiles(container);
        await wait(1000);
        expect(draws).toEqual([]);

        show([silk], 0.5);
        show([ipe], 0.49);
        await wait(1000);
        expect(moving(container)).toEqual([0]);
        expect(guara.querySelector(".mx_GuaWallpaper_liveFrame")).toBeNull();
        show([ipe], 0.5);
        await wait(1000);
        expect(moving(container)).toEqual([0, 2]);
    });

    it("draws nothing without IntersectionObserver, as in tests and snapshots", async () => {
        window.IntersectionObserver = undefined as unknown as typeof IntersectionObserver;
        const { contexts } = fakeWebGl({ isBuilding: () => false });
        render(gallery(["silk"]));
        await wait(1000);
        expect(contexts).toEqual([]);
    });

    it("keeps thumbnails outside a gallery still", async () => {
        const { contexts } = fakeWebGl({ isBuilding: () => false });
        const { container } = render(gallery(["silk"]).props.children);
        await wait(1000);
        expect(container.querySelector(".mx_GuaWallpaper_liveFrame")).toBeNull();
        expect(contexts).toEqual([]);
    });

    it("starts each tile at its own still and draws it 15 times a second", async () => {
        const { draws, container } = await start(["silk", "ipe"]);
        expect(draws[0]).toEqual({
            canvas: draws[0].canvas,
            width: 84,
            height: 182,
            time: STILL.silk,
            dark: false,
            pulse: 0,
            tilt: [0, 0],
            resolution: [84, 182],
            plate: undefined,
        });
        expect(draws.find(({ time }) => Math.abs(time - STILL.ipe) < 1)!.time).toBe(STILL.ipe);
        expect(container.querySelector("canvas")).toMatchObject({ width: 84, height: 182 });

        draws.length = 0;
        await wait(2000);
        expect(draws.length).toBeGreaterThanOrEqual(58);
        expect(draws.length).toBeLessThanOrEqual(62);
        expect(draws[2].time - draws[0].time).toBeCloseTo(1 / 15, 2);
    });

    it("draws a tile at the screen's own pixels", async () => {
        jest.replaceProperty(window, "devicePixelRatio", 2);
        const { draws, container } = await start(["silk"]);
        expect(draws[0]).toMatchObject({ width: 168, height: 364, resolution: [168, 364] });
        expect(container.querySelector("canvas")).toMatchObject({ width: 168, height: 364 });
    });

    it("uses one context for every tile, and builds a shader once for two tiles", async () => {
        const { contexts, builds, draws, container } = await start(["silk", "ipe", "silk"]);
        expect(moving(container)).toEqual([0, 1, 2]);
        expect(contexts).toHaveLength(1);
        expect(new Set(draws.map(({ canvas }) => canvas)).size).toBe(1);
        expect(builds).toHaveLength(2);
    });

    it("moves at most 16 tiles, nearest the middle first and in gallery order where two are as near", async () => {
        jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            const index = tiles(document.body).findIndex((tile) => tile.contains(this));
            // Rows of four tiles, 200 px apart. The middle of the scrolling area is the third row.
            const y = index < 0 ? 400 : 200 * Math.floor(index / 4);
            return { left: 0, right: 0, top: y, bottom: y } as DOMRect;
        });
        const started: number[] = [];
        const append = Element.prototype.appendChild;
        jest.spyOn(Element.prototype, "appendChild").mockImplementation(function <T extends Node>(this: Element, n: T) {
            if (n instanceof HTMLCanvasElement) started.push(tiles(document.body).findIndex((t) => t.contains(this)));
            return append.call(this, n) as T;
        });
        fakeWebGl({ isBuilding: () => false });
        const { container } = render(gallery(Array<ArtworkId>(20).fill("silk")));
        await wait(0);
        show(tiles(container).reverse());
        await wait(1000);
        expect(started).toEqual([8, 9, 10, 11, 4, 5, 6, 7, 12, 13, 14, 15, 0, 1, 2, 3]);
        expect(moving(container)).toHaveLength(16);
    });

    it.each([
        ["while others move", ["silk", "ipe"]],
        ["alone", ["silk"]],
    ] as [string, ArtworkId[]][])(
        "holds the last frame of a tile that is less than half visible, and goes on from it, %s",
        async (_, ids) => {
            const { draws, container } = await start(ids);
            const ofSilk = (): number[] => draws.map(({ time }) => time).filter((time) => time < STILL.ipe);
            const last = ofSilk().at(-1)!;
            const [silk] = tiles(container);
            show([silk], 0.49);
            draws.length = 0;
            await wait(5000);
            expect(ofSilk()).toEqual([]);
            expect(silk.querySelector("canvas")).not.toBeNull();

            show([silk], 0.5);
            await wait(200);
            expect(ofSilk()[0]).toBeGreaterThanOrEqual(last);
            expect(ofSilk()[0]).toBeLessThan(last + 0.1);
            expect(ofSilk().at(-1)).toBeGreaterThan(last);
        },
    );

    it("stops a tile once none of it shows and frees its canvas, and starts it again at its still", async () => {
        const { draws, container } = await start(["silk", "ipe"]);
        const [silk] = tiles(container);
        show([silk], 0.49);
        show([silk], 0);
        expect(moving(container)).toEqual([1]);
        draws.length = 0;
        await wait(1000);
        expect(draws.every(({ time }) => time >= STILL.ipe)).toBe(true);

        show([silk]);
        draws.length = 0;
        await wait(100);
        expect(draws.map(({ time }) => time)).toContain(STILL.silk);
    });

    it.each(loopMoments)(
        "cancels its frame loop once the last moving tile has scrolled out of view, %s",
        async (_, onFrame) => {
            const { draws, container } = await start(["silk", "ipe"]);
            const [silk, ipe] = tiles(container);
            const requests = jest.mocked(window.requestAnimationFrame);
            const cancels = jest.mocked(window.cancelAnimationFrame);
            fireEvent.scroll(container);
            show([silk], 0);
            requests.mockClear();
            await wait(1000);
            expect(moving(container)).toEqual([1]);
            expect(requests).toHaveBeenCalled();

            await untilLoopWaits(onFrame);
            cancels.mockClear();
            fireEvent.scroll(container);
            show([ipe], 0);
            expect(moving(container)).toEqual([]);
            expect(cancels).toHaveBeenCalled();
            expect(pendingFrames.size).toBe(0);

            requests.mockClear();
            draws.length = 0;
            await wait(5000);
            expect(requests).not.toHaveBeenCalled();
            expect(draws).toEqual([]);
        },
    );

    it("frees its context and draws no more when the screen closes", async () => {
        const { draws, contexts, unmount } = await start(["silk"]);
        unmount();
        expect(contexts[0].isLost()).toBe(true);
        draws.length = 0;
        await wait(1000);
        expect(draws).toEqual([]);
    });

    it("builds and starts no tile while something scrolls, and keeps the moving ones going", async () => {
        let finished = "//";
        const { builds } = fakeWebGl({ isBuilding: (source) => !source.includes(finished) });
        const { container } = render(<div data-testid="scroller">{gallery(["silk", "ipe"])}</div>);
        const scroll = async (): Promise<void> => {
            for (let i = 0; i < 10; i++) {
                fireEvent.scroll(screen.getByTestId("scroller"));
                await wait(100);
            }
        };
        const [silk, ipe] = tiles(container);
        await scroll();
        show([silk]);
        await scroll();
        expect(builds).toEqual([]);
        await wait(300);
        expect(moving(container)).toEqual([0]);

        finished = "// silk";
        show([ipe]);
        await wait(100);
        expect(builds).toHaveLength(2);
        const copies = jest.mocked(CanvasRenderingContext2D.prototype.drawImage);
        copies.mockClear();
        finished = "//";
        await scroll();
        expect(moving(container)).toEqual([0]);
        expect(copies.mock.calls.length).toBeGreaterThan(10);
        await wait(300);
        expect(moving(container)).toEqual([0, 1]);
    });

    it("does not start a tile that left the screen while its shader was built", async () => {
        let finished = "none";
        const { container } = await start(["silk"], { isBuilding: (source) => !source.includes(finished) });
        show(tiles(container), 0);
        finished = "//";
        await wait(1000);
        expect(moving(container)).toEqual([]);
    });

    it("builds one shader at a time", async () => {
        let finished = "";
        const { builds, container } = await start(["silk", "ipe"], {
            isBuilding: (source) => !source.includes(finished || "none"),
        });
        expect(builds).toEqual([expect.stringContaining("// silk")]);
        finished = "// silk";
        await wait(100);
        expect(moving(container)).toEqual([0]);
        expect(builds).toEqual([expect.stringContaining("// silk"), expect.stringContaining("// ipe")]);
    });

    it("builds the preview's shader before those of waiting tiles", async () => {
        let finished = "none";
        const { builds, rerender } = await start(["silk", "ipe"], {
            isBuilding: (source) => !source.includes(finished),
        });
        rerender(
            <>
                {gallery(["silk", "ipe"])}
                {preview()}
            </>,
        );
        show(tiles(document.body));
        await wait(100);
        expect(builds).toHaveLength(1);
        finished = "//";
        await wait(500);
        expect(builds.map((source) => /\/\/ (\w+)/.exec(source)![1])).toEqual(["silk", "lagoon", "ipe"]);
    });

    it("stays still where building a shader would block the page", async () => {
        const { draws, contexts, loseContext } = await start(["silk", "ipe"], {});
        expect(draws).toEqual([]);
        expect(contexts).toHaveLength(1);
        expect(loseContext).toHaveBeenCalledTimes(1);
    });

    it("stays still under reduced motion without opening a context", async () => {
        reducedMotion = true;
        const { contexts, container } = await start(["silk"]);
        expect(contexts).toEqual([]);
        expect(moving(container)).toEqual([]);
    });

    it.each(loopMoments)(
        "cancels its frame loop and frees its context when reduced motion turns on while it is open, %s",
        async (_, onFrame) => {
            const { draws, contexts, container } = await start(["silk", "ipe"]);
            expect(moving(container)).toEqual([0, 1]);
            expect(reducedMotionListeners.size).toBe(1);
            const requests = jest.mocked(window.requestAnimationFrame);
            const cancels = jest.mocked(window.cancelAnimationFrame);

            await untilLoopWaits(onFrame);
            cancels.mockClear();
            preferReducedMotion(true);
            expect(cancels).toHaveBeenCalled();
            expect(pendingFrames.size).toBe(0);
            expect(contexts[0].isLost()).toBe(true);
            expect(moving(container)).toEqual([]);

            requests.mockClear();
            draws.length = 0;
            await wait(5000);
            expect(requests).not.toHaveBeenCalled();
            expect(draws).toEqual([]);
            expect(contexts).toHaveLength(1);
        },
    );

    it("starts its tiles again at their stills when reduced motion turns off", async () => {
        const { draws, contexts, container } = await start(["silk", "ipe"]);
        preferReducedMotion(true);
        await wait(1000);
        draws.length = 0;

        preferReducedMotion(false);
        await wait(1000);
        expect(moving(container)).toEqual([0, 1]);
        expect(contexts).toHaveLength(2);
        expect(contexts[1].isLost()).toBe(false);
        expect(draws[0].time).toBe(STILL.silk);
        expect(draws.map(({ time }) => time)).toContain(STILL.ipe);

        draws.length = 0;
        await wait(1000);
        expect(draws.length).toBeGreaterThanOrEqual(28);
    });

    it("holds its frames while the window has no focus, then goes on from them", async () => {
        const { draws, container } = await start(["silk"]);
        const last = draws.at(-1)!.time;
        act(() => void window.dispatchEvent(new Event("blur")));
        draws.length = 0;
        await wait(5000);
        expect(draws).toEqual([]);
        expect(moving(container)).toEqual([0]);

        act(() => void window.dispatchEvent(new Event("focus")));
        await wait(100);
        expect(draws[0].time).toBe(last);
        // Slow for the chat's wallpaper only.
        frameMs = 100;
        await wait(10_000);
        expect(moving(container)).toEqual([0]);
    });

    it("holds its frames under a dialog opened above the settings dialog", async () => {
        const { draws, container } = await start(["silk"]);
        const covered = jest.spyOn(Modal, "hasDialogOverStatic").mockReturnValue(true);
        act(() => void Modal.emit(ModalManagerEvent.Opened));
        draws.length = 0;
        await wait(1000);
        expect(draws).toEqual([]);
        expect(moving(container)).toEqual([0]);

        covered.mockReturnValue(false);
        act(() => void Modal.emit(ModalManagerEvent.Closed));
        await wait(100);
        expect(draws.length).toBeGreaterThan(0);
    });

    it("goes still for a while when its frames are too slow, and leaves the chat's wallpaper alone", async () => {
        jest.spyOn(logger, "warn").mockImplementation(() => {});
        frameMs = 100;
        const { container, contexts } = await start(["silk"]);
        await wait(10_000);
        expect(thumbnailSlowFrames.slow).toBe(false);
        frameMs = 110;
        await wait(10_000);
        expect(thumbnailSlowFrames.slow).toBe(true);
        expect(wallpaperSlowFrames.slow).toBe(false);
        expect(moving(container)).toEqual([]);
        expect(contexts[0].isLost()).toBe(true);

        frameMs = 1000 / 60;
        await wait(10 * 60 * 1000);
        expect(moving(container)).toEqual([0]);
    });

    it("does not count the frames that a shader being built holds up", async () => {
        let finished = "// silk";
        const { container } = await start(["silk", "ipe"], { isBuilding: (source) => !source.includes(finished) });
        expect(moving(container)).toEqual([0]);
        frameMs = 110;
        await wait(10_000);
        frameMs = 1000 / 60;
        finished = "//";
        await wait(10_000);
        expect(moving(container)).toEqual([0, 1]);
    });

    it("does not count those frames against the preview either", async () => {
        let finished = "// lagoon";
        fakeWebGl({ isBuilding: (source) => !source.includes(finished) });
        const { container } = render(
            <>
                <div data-testid="preview">{preview()}</div>
                {gallery(["silk"])}
            </>,
        );
        await wait(1000);
        show(tiles(container));
        frameMs = 70;
        await wait(10_000);
        frameMs = 1000 / 60;
        finished = "//";
        await wait(10_000);
        expect(moving(container)).toEqual([0]);
        expect([thumbnailSlowFrames.slow, wallpaperSlowFrames.slow]).toEqual([false, false]);
    });

    it("starts the other tiles while one's shader is on its way", async () => {
        let arrive = (): void => {};
        mockDownloads.set("silk", new Promise<void>((resolve) => (arrive = resolve)));
        const { container } = await start(["silk", "ipe", "lagoon"]);
        expect(moving(container)).toEqual([1, 2]);
        arrive();
        await wait(100);
        expect(moving(container)).toEqual([0, 1, 2]);
    });

    it("starts the other tiles when one's shader cannot be downloaded or built", async () => {
        jest.spyOn(logger, "warn").mockImplementation(() => {});
        let fail = (_: Error): void => {};
        mockDownloads.set("silk", new Promise((_, reject) => (fail = reject)));
        mockDownloads.set("ipe", Promise.resolve("no shader"));
        const { container } = await start(["silk", "ipe", "lagoon"]);
        fail(new Error("offline"));
        await wait(100);
        expect(moving(container)).toEqual([2]);
    });

    it("notices slow frames while a shader is on its way", async () => {
        jest.spyOn(logger, "warn").mockImplementation(() => {});
        mockDownloads.set("silk", new Promise(() => {}));
        await start(["silk", "ipe"]);
        frameMs = 110;
        await wait(10_000);
        expect(thumbnailSlowFrames.slow).toBe(true);
    });

    it("stays still once the browser takes its context away", async () => {
        const { draws, contexts, container } = await start(["silk"]);
        act(() => void draws[0].canvas.dispatchEvent(new Event("webglcontextlost")));
        expect(moving(container)).toEqual([]);
        show(tiles(container));
        await wait(1000);
        expect(moving(container)).toEqual([]);
        expect(contexts).toHaveLength(1);
    });

    it("goes still with the chat's wallpaper", async () => {
        jest.spyOn(logger, "warn").mockImplementation(() => {});
        const { container } = await start(["silk"]);
        act(() => wallpaperSlowFrames.report());
        expect(moving(container)).toEqual([]);
        expect(thumbnailSlowFrames.slow).toBe(false);
    });

    it("makes way for a slow preview before the preview itself goes still", async () => {
        jest.spyOn(logger, "warn").mockImplementation(() => {});
        fakeWebGl({ isBuilding: () => false });
        const onMotion = jest.fn();
        const { container } = render(
            <>
                <div data-testid="preview">{preview(onMotion)}</div>
                {gallery(["silk"])}
            </>,
        );
        show(tiles(container));
        await wait(1000);
        expect(moving(container)).toEqual([0]);
        expect(onMotion).toHaveBeenLastCalledWith("animating");

        // Slow for the preview's 30 frames a second, not for 15.
        frameMs = 70;
        await wait(2000);
        expect([thumbnailSlowFrames.slow, wallpaperSlowFrames.slow]).toEqual([true, false]);
        expect(moving(container)).toEqual([]);
        expect(onMotion).toHaveBeenLastCalledWith("animating");

        await wait(2000);
        expect(wallpaperSlowFrames.slow).toBe(true);
        expect(onMotion).toHaveBeenLastCalledWith("still");
    });

    it("fades a tile through its still where its time wraps", async () => {
        jest.replaceProperty(getArtwork("silk"), "stillTime", 1798);
        const { container } = await start(["silk"]);
        const opacity = (): number => Number(container.querySelector("canvas")!.style.opacity);
        expect(opacity()).toBeGreaterThan(0.9);
        await wait(500);
        expect(opacity()).toBeGreaterThan(0.3);
        expect(opacity()).toBeLessThan(0.7);
        await wait(1000);
        expect(opacity()).toBeGreaterThan(0.3);
        expect(opacity()).toBeLessThan(0.7);
        await wait(1000);
        expect(opacity()).toBe(1);
    });

    describe("with a plate", () => {
        let downloads: Map<string, (ok: boolean) => void>;

        beforeEach(() => {
            downloads = new Map();
            jest.mocked(plateUrl).mockImplementation((id, dark) =>
                id === "silk" ? `silk-plate-${dark ? "dark" : "light"}.webp` : undefined,
            );
            global.fetch = jest.fn(
                (url) =>
                    new Promise((resolve, reject) => {
                        downloads.set(url as string, (ok) =>
                            ok
                                ? resolve({ ok: true, blob: async () => url } as unknown as Response)
                                : reject(new Error("offline")),
                        );
                    }),
            );
            // Each bitmap names its file.
            window.createImageBitmap = jest.fn(async (url: unknown) => ({ url, close: jest.fn() })) as jest.Mock;
        });

        it("shows the still until the plate is ready, decoded at the tile's size, and holds up no other tile", async () => {
            const { draws, container } = await start(["silk", "ipe"]);
            expect(moving(container)).toEqual([1]);
            draws.length = 0;
            downloads.get("silk-plate-light.webp")!(true);
            await wait(100);
            expect(moving(container)).toEqual([0, 1]);
            expect(draws.find(({ plate }) => plate)).toMatchObject({
                time: STILL.silk,
                plate: { url: "silk-plate-light.webp" },
            });
            expect(window.createImageBitmap).toHaveBeenCalledWith(
                "silk-plate-light.webp",
                expect.objectContaining({ resizeWidth: 84, resizeHeight: 182 }),
            );
        });

        it("decodes the plate again when the window moves to a screen with more pixels", async () => {
            const { draws, container } = await start(["silk"]);
            downloads.get("silk-plate-light.webp")!(true);
            await wait(100);
            jest.mocked(window.createImageBitmap).mockClear();

            jest.replaceProperty(window, "devicePixelRatio", 2);
            act(() => [...pixelRatioListeners].forEach((listener) => listener()));
            show(tiles(container));
            draws.length = 0;
            await wait(100);
            expect(window.createImageBitmap).toHaveBeenCalledTimes(1);
            expect(window.createImageBitmap).toHaveBeenCalledWith(
                "silk-plate-light.webp",
                expect.objectContaining({ resizeWidth: 168, resizeHeight: 364 }),
            );
            expect(draws[0]).toMatchObject({ width: 168, height: 364, plate: { url: "silk-plate-light.webp" } });
        });

        it("binds each artwork's own plate before it draws", async () => {
            jest.mocked(plateUrl).mockImplementation((id) => `${id}-plate.webp`);
            const { draws } = await start(["silk", "ipe"]);
            downloads.get("silk-plate.webp")!(true);
            await wait(100);
            downloads.get("ipe-plate.webp")!(true);
            await wait(1000);
            const plateOf = (from: number) =>
                new Set(draws.filter(({ time }) => time >= from && time < from + 5).map(({ plate }) => plate));
            expect([...plateOf(STILL.silk)]).toMatchObject([{ url: "silk-plate.webp" }]);
            expect([...plateOf(STILL.ipe)]).toMatchObject([{ url: "ipe-plate.webp" }]);
        });

        it("shows the other appearance's still until its plate is ready, then starts again at the still", async () => {
            const { draws, container, rerender } = await start(["silk"]);
            downloads.get("silk-plate-light.webp")!(true);
            await wait(1000);
            rerender(gallery(["silk"], true));
            expect(moving(container)).toEqual([]);
            show(tiles(container));
            draws.length = 0;
            await wait(1000);
            expect(draws).toEqual([]);
            downloads.get("silk-plate-dark.webp")!(true);
            await wait(50);
            expect(draws[0]).toMatchObject({ time: STILL.silk, dark: true, plate: { url: "silk-plate-dark.webp" } });
        });

        it("keeps only that artwork still when its plate cannot be downloaded", async () => {
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            const { container } = await start(["silk", "ipe"]);
            downloads.get("silk-plate-light.webp")!(false);
            await wait(1000);
            expect(moving(container)).toEqual([1]);
            expect(global.fetch).toHaveBeenCalledTimes(1);
        });
    });
});
