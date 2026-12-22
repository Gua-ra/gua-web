/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, render } from "jest-matrix-react";
import { logger } from "matrix-js-sdk/src/logger";

import { LiveWallpaperCanvas } from "../../../../src/gua/chatTheme/live/LiveWallpaperCanvas";
import { wallpaperSlowFrames } from "../../../../src/gua/chatTheme/live/slowFrames";
import { SendPulse } from "../../../../src/gua/chatTheme/live/timing";
import { plateUrl } from "../../../../src/gua/chatTheme/model/artworkAssets";
import { getArtwork } from "../../../../src/gua/chatTheme/model/artworks";
import Modal, { ModalManagerEvent } from "../../../../src/Modal";
import { fakeWebGl } from "./fakeWebGl";

jest.mock("../../../../src/gua/chatTheme/live/liveShaders", () => ({
    LIVE_SHADERS: new Map([
        ["silk", async () => ({ default: "precision highp float;\nvoid main(){gl_FragColor=vec4(1.0);}" })],
    ]),
}));

jest.mock("../../../../src/gua/chatTheme/model/artworkAssets", () => ({ plateUrl: jest.fn() }));

const silk = getArtwork("silk");

describe("LiveWallpaperCanvas", () => {
    let frames: Map<number, FrameRequestCallback>;
    let nextFrame: number;
    let reducedMotion: boolean;

    function runFrame(timeMs: number): void {
        const pending = [...frames.values()];
        frames.clear();
        act(() => pending.forEach((callback) => callback(timeMs)));
    }

    const canvas = (container: HTMLElement): HTMLCanvasElement | null => container.querySelector("canvas");

    beforeEach(() => {
        frames = new Map();
        nextFrame = 1;
        reducedMotion = false;
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
            frames.set(nextFrame, callback);
            return nextFrame++;
        });
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => frames.delete(id));
        jest.spyOn(document, "hasFocus").mockReturnValue(true);
        window.matchMedia = jest.fn((query: string) => ({
            matches: reducedMotion && query.includes("reduce"),
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => jest.restoreAllMocks());

    async function mount(props: Partial<React.ComponentProps<typeof LiveWallpaperCanvas>> = {}) {
        const result = render(
            <LiveWallpaperCanvas artwork={silk} dark={false} width={400} height={300} inDialog={true} {...props} />,
        );
        await act(async () => {});
        return result;
    }

    it("shows the canvas once it has drawn, over the still", async () => {
        const { draws } = fakeWebGl();
        const { container } = await mount();
        expect(canvas(container)!.style.opacity).toBe("0");
        runFrame(1000);
        expect(draws).toHaveLength(1);
        expect(canvas(container)!.style.opacity).toBe("1");
    });

    it("fades through the still where its time wraps", async () => {
        jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
        try {
            fakeWebGl();
            const { container } = await mount({ artwork: { ...silk, stillTime: 1798 } });
            const frame = container.querySelector<HTMLElement>(".mx_GuaWallpaper_liveFrame")!;
            const opacities = [0, 1500, 1000, 1000].map((ms) => {
                act(() => jest.advanceTimersByTime(ms));
                runFrame(performance.now());
                return frame.style.opacity;
            });
            expect(opacities).toEqual(["1", "0.5", "0.5", "1"]);
        } finally {
            jest.useRealTimers();
        }
    });

    it("sleeps between drawn frames instead of waking every display frame", async () => {
        jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
        try {
            const { draws } = fakeWebGl();
            const { unmount } = await mount();
            const start = performance.now();
            runFrame(start);
            expect(frames.size).toBe(0);
            act(() => jest.advanceTimersByTime(33));
            expect(frames.size).toBe(1);
            runFrame(start + 33.4);
            expect(draws).toHaveLength(2);
            unmount();
            act(() => jest.advanceTimersByTime(33));
            expect(frames.size).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it("keeps the still under reduced motion", async () => {
        reducedMotion = true;
        const { draws } = fakeWebGl();
        const { container } = await mount();
        runFrame(1000);
        expect(draws).toHaveLength(0);
        expect(frames.size).toBe(0);
        expect(canvas(container)!.style.opacity).toBe("0");
    });

    it("redraws in the same commit when its size changes, so a cleared canvas never shows", async () => {
        const { draws } = fakeWebGl();
        const { rerender, container } = await mount();
        runFrame(1000);
        rerender(<LiveWallpaperCanvas artwork={silk} dark={false} width={500} height={300} inDialog={true} />);
        expect(draws.at(-1)).toMatchObject({ width: 500, height: 300 });
        expect(canvas(container)!.width).toBe(500);
    });

    it("keeps the send pulse in a frame redrawn for a new size, and a held frame shows none", async () => {
        const { draws } = fakeWebGl();
        const pulse = new SendPulse();
        pulse.send(performance.now() - 100);
        const view = (props: Partial<React.ComponentProps<typeof LiveWallpaperCanvas>>): React.ReactElement => (
            <LiveWallpaperCanvas
                artwork={silk}
                dark={false}
                width={400}
                height={300}
                inDialog={true}
                pulse={pulse}
                {...props}
            />
        );
        const { rerender } = await mount({ pulse });
        runFrame(performance.now());
        expect(draws.at(-1)!.pulse).toBeGreaterThan(0);
        rerender(view({ width: 500 }));
        expect(draws.at(-1)).toMatchObject({ width: 500 });
        expect(draws.at(-1)!.pulse).toBeGreaterThan(0);
        rerender(view({ width: 600, frozen: true }));
        expect(draws.at(-1)).toMatchObject({ width: 600, pulse: 0 });
    });

    it("pauses in the timeline while a dialog is open", async () => {
        jest.spyOn(Modal, "hasDialogs").mockReturnValue(true);
        const { draws } = fakeWebGl();
        await mount({ inDialog: false });
        runFrame(1000);
        expect(draws).toHaveLength(0);
        expect(frames.size).toBe(0);
    });

    it("pauses in a settings dialog only while another dialog covers it", async () => {
        jest.spyOn(Modal, "hasDialogs").mockReturnValue(true);
        const covered = jest.spyOn(Modal, "hasDialogOverStatic").mockReturnValue(true);
        const { draws } = fakeWebGl();
        await mount();
        runFrame(1000);
        expect(draws).toHaveLength(0);
        covered.mockReturnValue(false);
        act(() => void Modal.emit(ModalManagerEvent.Closed));
        runFrame(1000);
        expect(draws).toHaveLength(1);
    });

    it("holds its frame while frozen", async () => {
        jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
        try {
            const { draws } = fakeWebGl();
            const { rerender } = await mount();
            const start = performance.now();
            runFrame(start);
            act(() => jest.advanceTimersByTime(33));
            expect(frames.size).toBe(1);
            rerender(
                <LiveWallpaperCanvas artwork={silk} dark={false} width={400} height={300} inDialog={true} frozen />,
            );
            const drawn = draws.length;
            runFrame(start + 100);
            expect(draws).toHaveLength(drawn);
            expect(frames.size).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it("falls back to the still for good when the context is lost", async () => {
        jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
        try {
            const { draws } = fakeWebGl();
            const { container } = await mount();
            const start = performance.now();
            runFrame(start);
            act(() => jest.advanceTimersByTime(33));
            expect(frames.size).toBe(1);
            act(() => {
                canvas(container)!.dispatchEvent(new Event("webglcontextlost"));
            });
            expect(canvas(container)!.style.opacity).toBe("0");
            expect(frames.size).toBe(0);
            runFrame(start + 100);
            expect(draws).toHaveLength(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it("releases its context and removes its canvas when it goes", async () => {
        const { loseContext } = fakeWebGl();
        const { container, unmount } = await mount();
        const element = canvas(container)!;
        unmount();
        expect(loseContext).toHaveBeenCalled();
        expect(element.isConnected).toBe(false);
    });

    it("reports its motion, and every wallpaper shows its still for a while after slow frames", async () => {
        jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
        try {
            fakeWebGl();
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            const onMotion = jest.fn();
            const { container } = await mount({ onMotion });
            expect(onMotion).toHaveBeenLastCalledWith("animating");
            act(() => wallpaperSlowFrames.report());
            expect(onMotion).toHaveBeenLastCalledWith("still");
            expect(canvas(container)!.style.opacity).toBe("0");
            act(() => jest.advanceTimersByTime(10 * 60 * 1000));
            expect(onMotion).toHaveBeenLastCalledWith("animating");
        } finally {
            jest.useRealTimers();
        }
    });

    describe("with a plate", () => {
        let decoded: { url: string; width: number; height: number }[];

        beforeEach(() => {
            jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
            jest.mocked(plateUrl).mockImplementation((_id, dark) => `plate-${dark ? "dark" : "light"}.webp`);
            decoded = [];
            global.fetch = jest.fn(async (url) => ({ ok: true, blob: async () => url }) as unknown as Response);
            window.createImageBitmap = jest.fn(async (url: string, options: ImageBitmapOptions) => {
                const plate = { url, width: options.resizeWidth!, height: options.resizeHeight! };
                decoded.push(plate);
                return { ...plate, close: jest.fn() };
            }) as jest.Mock;
        });

        afterEach(() => {
            jest.mocked(plateUrl).mockReset();
            jest.useRealTimers();
        });

        const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
        const draw = () => runFrame(performance.now());
        const view = (props: Partial<React.ComponentProps<typeof LiveWallpaperCanvas>> = {}) => (
            <LiveWallpaperCanvas artwork={silk} dark={false} width={400} height={300} inDialog={true} {...props} />
        );

        it("keeps the still until the plate has the size of the whole frame, then starts at the still", async () => {
            const { draws } = fakeWebGl();
            const { container } = await mount();
            draw();
            expect(draws).toEqual([]);
            await wait(0);
            expect(decoded).toEqual([{ url: "plate-light.webp", width: 400, height: 867 }]);
            draw();
            expect(draws).toEqual([expect.objectContaining({ time: silk.stillTime, resolution: [400, 867] })]);
            expect(draws[0].plate).toMatchObject({ url: "plate-light.webp" });
            expect(canvas(container)!.style.opacity).toBe("1");
        });

        it("shows the still again until the other appearance's plate is ready", async () => {
            const { draws } = fakeWebGl();
            const { container, rerender } = await mount();
            await wait(0);
            draw();
            await wait(100);
            draw();
            expect(draws.at(-1)!.time).toBeGreaterThan(silk.stillTime!);

            rerender(view({ dark: true }));
            expect(canvas(container)!.style.opacity).toBe("0");
            const drawn = draws.length;
            draw();
            expect(draws).toHaveLength(drawn);
            await wait(0);
            draw();
            expect(draws.at(-1)).toMatchObject({ dark: true, time: silk.stillTime });
            expect(draws.at(-1)!.plate).toMatchObject({ url: "plate-dark.webp" });
        });

        it("keeps the old plate after a resize until the new one is ready, decoded once", async () => {
            const { draws } = fakeWebGl();
            const { container, rerender } = await mount();
            await wait(0);
            draw();
            for (const width of [420, 440, 500]) {
                rerender(view({ width }));
                await wait(50);
            }
            expect(canvas(container)!.style.opacity).toBe("1");
            expect(draws.at(-1)).toMatchObject({ width: 500, plate: { width: 400 } });
            await wait(1000);
            expect(decoded.map(({ width }) => width)).toEqual([400, 500]);
            draw();
            expect(draws.at(-1)).toMatchObject({ plate: { width: 500 } });
        });

        it("decodes nothing again while the frame stays larger than the plate, also after the window narrows", async () => {
            const { draws } = fakeWebGl();
            const { rerender } = await mount({ width: 1400 });
            await wait(0);
            for (const width of [1450, 1500, 1300]) {
                rerender(view({ width }));
                await wait(1000);
            }
            expect(decoded).toEqual([{ url: "plate-light.webp", width: 1290, height: 2796 }]);
            draw();
            expect(draws.at(-1)).toMatchObject({ width: 1300, plate: { width: 1290 } });
        });

        it("keeps the plate it has when the one for another size cannot be downloaded", async () => {
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            const { draws } = fakeWebGl();
            const { container, rerender } = await mount();
            await wait(0);
            jest.mocked(global.fetch).mockRejectedValueOnce(new Error("offline"));
            rerender(view({ width: 500 }));
            await wait(1000);
            expect(global.fetch).toHaveBeenCalledTimes(2);
            draw();
            expect(canvas(container)!.style.opacity).toBe("1");
            expect(draws.at(-1)).toMatchObject({ width: 500, plate: { width: 400 } });
        });

        it("downloads no plate under reduced motion", async () => {
            reducedMotion = true;
            fakeWebGl();
            await mount();
            await wait(1000);
            expect(global.fetch).not.toHaveBeenCalled();
        });

        it("downloads no plate after slow frames until wallpapers may move again", async () => {
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            const { draws } = fakeWebGl();
            const { rerender } = await mount();
            await wait(0);
            act(() => wallpaperSlowFrames.report());
            rerender(view({ dark: true }));
            await wait(1000);
            expect(decoded.map(({ url }) => url)).toEqual(["plate-light.webp"]);

            await wait(10 * 60 * 1000);
            expect(decoded.map(({ url }) => url)).toEqual(["plate-light.webp", "plate-dark.webp"]);
            draw();
            expect(draws.at(-1)).toMatchObject({ dark: true, plate: { url: "plate-dark.webp" } });
        });

        it("keeps the still for this mount when the download fails", async () => {
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            jest.mocked(global.fetch).mockRejectedValueOnce(new Error("offline"));
            const { draws } = fakeWebGl();
            const { rerender, unmount } = await mount();
            await wait(1000);
            rerender(view({ dark: true }));
            await wait(1000);
            draw();
            expect(draws).toEqual([]);

            unmount();
            await mount();
            await wait(0);
            draw();
            expect(draws).toHaveLength(1);
        });

        // Last, as the artwork then stays still for the session.
        it("goes still when the plate for another size cannot be decoded", async () => {
            jest.spyOn(logger, "warn").mockImplementation(() => {});
            fakeWebGl();
            const { container, rerender } = await mount();
            await wait(0);
            draw();
            expect(canvas(container)!.style.opacity).toBe("1");
            jest.mocked(window.createImageBitmap).mockRejectedValueOnce(new Error("out of memory"));
            rerender(view({ width: 500 }));
            await wait(1000);
            expect(canvas(container)!.style.opacity).toBe("0");
        });
    });
});
