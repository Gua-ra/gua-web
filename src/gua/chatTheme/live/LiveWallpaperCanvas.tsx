/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useEffect, useLayoutEffect, useRef, useState } from "react";
import { logger } from "matrix-js-sdk/src/logger";

import { type Artwork } from "../model/artworks";
import { plateUrl } from "../model/artworkAssets";
import { liveFrame, liveRenderScale, pulseOrigin } from "../model/layout";
import { buildInTurn } from "./buildQueue";
import { runFrameLoop } from "./frameLoop";
import { loadPlate, plateSize } from "./plate";
import { hasArtworkFailed, LiveWallpaperRenderer, openContext, releaseContext } from "./renderer";
import { LIVE_SHADERS } from "./liveShaders";
import { SlowFrameCheck, wallpaperSlowFrames } from "./slowFrames";
import { stopThumbnails } from "./ThumbnailAnimator";
import { LiveWallpaperClock, type SendPulse, type WallpaperMotion, wallpaperMotion } from "./timing";
import { useMotionConditions } from "./useMotionConditions";

interface Props {
    /** Mount one canvas per artwork. */
    artwork: Artwork;
    dark: boolean;
    width: number;
    height: number;
    inDialog: boolean;
    /** Holds the current frame, for an outgoing wallpaper while the next one fades in. */
    frozen?: boolean;
    pulse?: SendPulse;
    onMotion?: (motion: WallpaperMotion) => void;
}

function useShaderSource(artwork: Artwork): string | null {
    const [frag, setFrag] = useState<string | null>(null);
    useEffect(() => {
        let cancelled = false;
        LIVE_SHADERS.get(artwork.id)?.()
            .then((module) => {
                if (!cancelled) setFrag(module.default);
            })
            .catch((error) => logger.warn(`Could not load the live wallpaper ${artwork.id}`, error));
        return () => {
            cancelled = true;
        };
    }, [artwork.id]);
    return frag;
}

/** A window being resized changes the size many times a second. */
const PLATE_RESIZE_DELAY_MS = 250;

interface LoadedPlate {
    renderer: LiveWallpaperRenderer;
    url: string;
    width: number;
    height: number;
}

/**
 * Whether the renderer has the picture that the artwork moves in this appearance, so always true for an artwork without
 * one. After a resize the old picture stays until the new one is ready.
 */
function usePlate(
    artwork: Artwork,
    dark: boolean,
    frame: [number, number],
    renderer: LiveWallpaperRenderer | undefined,
    setUnavailable: (unavailable: boolean) => void,
): boolean {
    const url = plateUrl(artwork.id, dark);
    const [width, height] = plateSize(frame);
    const [loaded, setLoaded] = useState<LoadedPlate | null>(null);
    const isReady = !!renderer && loaded?.renderer === renderer && loaded.url === url;
    const isRightSize = loaded?.width === width && loaded.height === height;

    useEffect(() => {
        if (!renderer || !url || (isReady && isRightSize)) return;
        const abort = new AbortController();
        const timer = window.setTimeout(
            async () => {
                const isLoaded = await loadPlate(renderer, artwork.id, url, [width, height], abort.signal);
                if (abort.signal.aborted) return;
                if (isLoaded) setLoaded({ renderer, url, width, height });
                else if (!isReady || hasArtworkFailed(artwork.id)) setUnavailable(true);
            },
            isReady ? PLATE_RESIZE_DELAY_MS : 0,
        );
        return () => {
            window.clearTimeout(timer);
            abort.abort();
        };
    }, [artwork.id, url, width, height, renderer, isReady, isRightSize, setUnavailable]);

    return !url || isReady;
}

interface Surface {
    canvas: HTMLCanvasElement;
    renderer: LiveWallpaperRenderer;
}

/**
 * Each mount creates its own canvas, so a development double mount never reuses a released context. A lost context
 * keeps the still until the artwork or room changes.
 */
export function LiveWallpaperCanvas(props: Props): JSX.Element {
    const { artwork, dark, width, height, inDialog, frozen, pulse, onMotion } = props;
    const wrapperRef = useRef<HTMLDivElement>(null);
    const frag = useShaderSource(artwork);
    const [surface, setSurface] = useState<Surface | null>(null);
    const [unavailable, setUnavailable] = useState(false);
    const [hasDrawn, setHasDrawn] = useState(false);
    const view = useMotionConditions(wrapperRef, inDialog);

    const live = liveFrame(
        width,
        height,
        artwork.anchor.x,
        artwork.anchor.y,
        liveRenderScale(window.devicePixelRatio || 1, width, height),
    );
    // Not downloaded while only the still may show.
    const plateRenderer = view.reducedMotion || view.slowFrames ? undefined : surface?.renderer;
    const hasPlate = usePlate(artwork, dark, live.resolution, plateRenderer, setUnavailable);

    const motion = wallpaperMotion({
        ...view,
        rendererUnavailable: !surface || !hasPlate || unavailable || hasArtworkFailed(artwork.id),
        covered: view.covered || !!frozen,
    });

    const clockRef = useRef<LiveWallpaperClock | null>(null);
    const drawRef = useRef<(nowMs: number, animating: boolean) => void>(() => {});

    useEffect(() => {
        const wrapper = wrapperRef.current;
        if (!wrapper || !frag) return;
        const canvas = document.createElement("canvas");
        canvas.className = "mx_GuaWallpaper_live";
        canvas.style.opacity = "0";
        wrapper.appendChild(canvas);
        const gl = openContext(canvas);
        if (!gl) {
            canvas.remove();
            setUnavailable(true);
            return;
        }
        let cancelled = false;
        let renderer: LiveWallpaperRenderer | null = null;
        const onLost = (): void => setUnavailable(true);
        canvas.addEventListener("webglcontextlost", onLost);
        buildInTurn(() => LiveWallpaperRenderer.create(gl, artwork.id, frag)).then((created) => {
            if (cancelled) {
                created?.dispose();
                return;
            }
            renderer = created;
            if (created) setSurface({ canvas, renderer: created });
            else setUnavailable(true);
        });
        return () => {
            cancelled = true;
            canvas.removeEventListener("webglcontextlost", onLost);
            renderer?.dispose();
            releaseContext(gl);
            canvas.remove();
            setSurface(null);
        };
    }, [artwork.id, frag]);

    useLayoutEffect(() => {
        drawRef.current = (nowMs: number, animating: boolean): void => {
            const clock = clockRef.current;
            const wrapper = wrapperRef.current;
            // The frame loop can outlive the element by a frame.
            if (!surface || !clock || !wrapper) return;
            surface.renderer.draw({
                resolution: live.resolution,
                offset: live.offset,
                time: clock.time,
                dark,
                pulse: animating && pulse ? pulse.at(nowMs) : 0,
                origin: pulseOrigin(live, { left: 0, right: width, top: 0, bottom: height }),
            });
            wrapper.style.opacity = String(clock.restartOpacity);
            setHasDrawn(true);
        };
    });

    useEffect(() => {
        if (motion === "still") {
            // A fresh clock starts at the still, so showing the canvas again does not jump.
            clockRef.current = null;
            setHasDrawn(false);
            return;
        }
        if (motion !== "animating") return;
        clockRef.current ??= new LiveWallpaperClock(artwork.stillTime ?? 0);
        const clock = clockRef.current;
        clock.resume();
        let check = new SlowFrameCheck();
        return runFrameLoop(clock, (now) => {
            drawRef.current(now, true);
            if (!check.onFrame(now)) return;
            if (stopThumbnails()) check = new SlowFrameCheck();
            else wallpaperSlowFrames.report();
        });
    }, [motion, artwork.stillTime]);

    // Resizing clears the canvas, so it is redrawn before the browser paints. A held frame shows no pulse.
    const { canvasWidth, canvasHeight } = live;
    useLayoutEffect(() => {
        if (!surface) return;
        const { canvas } = surface;
        if (canvas.width !== canvasWidth) canvas.width = canvasWidth;
        if (canvas.height !== canvasHeight) canvas.height = canvasHeight;
        if (motion !== "still") drawRef.current(performance.now(), motion === "animating");
    }, [surface, canvasWidth, canvasHeight, dark, motion]);

    useLayoutEffect(() => {
        if (surface) surface.canvas.style.opacity = motion !== "still" && hasDrawn ? "1" : "0";
    }, [surface, motion, hasDrawn]);

    useEffect(() => {
        onMotion?.(motion);
    }, [motion, onMotion]);

    return <div ref={wrapperRef} className="mx_GuaWallpaper_liveFrame" aria-hidden={true} />;
}
