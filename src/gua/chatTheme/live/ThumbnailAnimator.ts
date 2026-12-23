/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";

import { plateUrl } from "../model/artworkAssets";
import { type Artwork, type ArtworkId } from "../model/artworks";
import { type LiveFrame } from "../model/layout";
import { buildInTurn } from "./buildQueue";
import { nextAnimationFrame, runFrameLoop } from "./frameLoop";
import { LIVE_SHADERS } from "./liveShaders";
import { downloadPlate, setPlate } from "./plate";
import { hasArtworkFailed, LiveWallpaperRenderer, openContext, releaseContext } from "./renderer";
import { SlowFrameCheck, thumbnailSlowFrames, whileThumbnailStarts } from "./slowFrames";
import {
    LIVE_THUMBNAIL_FPS,
    LiveWallpaperClock,
    liveWallpaperRestartOpacity,
    liveWallpaperTime,
    type WallpaperMotion,
} from "./timing";

/** More than a usual window shows, so that a grid does not mix moving and still tiles. */
const MAX_ANIMATED_TILES = 16;
const SCROLL_END_MS = 150;

export interface LiveTile {
    readonly element: HTMLElement;
    readonly artwork: Artwork;
    readonly dark: boolean;
    readonly frame: LiveFrame;
}

interface AnimatedTile {
    readonly context: CanvasRenderingContext2D;
    readonly renderer: LiveWallpaperRenderer;
    /** How long the tile has moved since its still. */
    elapsedSeconds: number;
    isHeld: boolean;
}

interface TileFiles {
    readonly frag: string;
    readonly plate?: Blob;
}

/** One context for all tiles: browsers drop the oldest past about 16. */
interface Surface {
    readonly canvas: HTMLCanvasElement;
    readonly gl: WebGLRenderingContext;
    readonly renderers: Map<ArtworkId, LiveWallpaperRenderer>;
    /** By `filesKey`, undefined while they are on their way. */
    readonly files: Map<string, TileFiles | undefined>;
    /** The plate each renderer holds. */
    readonly plates: Map<ArtworkId, string>;
    readonly abort: AbortController;
}

const animating = new Set<ThumbnailAnimator>();

/** Keeps the thumbnails still for a while, to make way for a slow preview. False when none was moving. */
export function stopThumbnails(): boolean {
    if (animating.size === 0) return false;
    thumbnailSlowFrames.report();
    return true;
}

/** An artwork with plates has other files in each appearance. */
const filesKey = ({ artwork, dark }: LiveTile): string => plateUrl(artwork.id, dark) ?? artwork.id;

function scrollerOf(element: Element): Element {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    }
    return document.documentElement;
}

function middleOf(element: Element): { x: number; y: number } {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

/**
 * Animates the live tiles of one screen that are at least half visible. A tile that shows less holds its last frame, and
 * goes back to its still once none of it shows. Without IntersectionObserver every tile stays still.
 */
export class ThumbnailAnimator {
    private readonly tiles = new Map<Element, LiveTile>();
    private readonly visible = new Set<LiveTile>();
    private readonly animated = new Map<LiveTile, AnimatedTile>();
    /** Artworks that cannot be animated now, such as after a failed download, until the screen opens again. */
    private readonly missing = new Set<ArtworkId>();
    private readonly clock = new LiveWallpaperClock(0, LIVE_THUMBNAIL_FPS);
    private motion: WallpaperMotion = "still";
    private surface: Surface | null = null;
    private isUnavailable = false;
    private isStarting = false;
    private isScrolling = false;
    private scrollTimer?: number;
    private scroller?: Element;
    private observer?: IntersectionObserver;
    private stopLoop?: () => void;

    public open(root: Element): void {
        this.scroller = scrollerOf(root);
        window.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
        if (typeof IntersectionObserver === "undefined") return;
        this.observer = new IntersectionObserver(this.onVisibility, { threshold: [0, 0.5] });
        for (const element of this.tiles.keys()) this.observer.observe(element);
    }

    public close(): void {
        window.removeEventListener("scroll", this.onScroll, { capture: true });
        window.clearTimeout(this.scrollTimer);
        this.isScrolling = false;
        this.observer?.disconnect();
        this.observer = undefined;
        this.visible.clear();
        this.setMotion("still");
    }

    /** Returns what removes the tile. */
    public add(tile: LiveTile): () => void {
        this.tiles.set(tile.element, tile);
        this.observer?.observe(tile.element);
        return () => {
            this.observer?.unobserve(tile.element);
            this.tiles.delete(tile.element);
            this.visible.delete(tile);
            this.stop(tile);
            this.updateLoop();
        };
    }

    public setMotion(motion: WallpaperMotion): void {
        this.motion = motion;
        if (motion === "still") this.release();
        this.update();
    }

    private onVisibility = (entries: IntersectionObserverEntry[]): void => {
        for (const entry of entries) {
            const tile = this.tiles.get(entry.target);
            if (!tile) continue;
            if (entry.intersectionRatio >= 0.5) this.visible.add(tile);
            else this.visible.delete(tile);
            if (!entry.isIntersecting) this.stop(tile);
        }
        this.update();
    };

    private onScroll = (): void => {
        this.isScrolling = true;
        window.clearTimeout(this.scrollTimer);
        this.scrollTimer = window.setTimeout(() => {
            this.isScrolling = false;
            this.update();
        }, SCROLL_END_MS);
    };

    private onContextLost = (): void => {
        this.isUnavailable = true;
        this.release();
        this.updateLoop();
    };

    /** Nearest the middle of the scrolling area first, and in gallery order where two are as near. */
    private chooseTiles(): LiveTile[] {
        const middle = middleOf(this.scroller ?? document.documentElement);
        return [...this.visible]
            .filter(({ artwork }) => !hasArtworkFailed(artwork.id) && !this.missing.has(artwork.id))
            .map((tile) => {
                const { x, y } = middleOf(tile.element);
                return { tile, distance: Math.round(Math.hypot(x - middle.x, y - middle.y)) };
            })
            .sort(
                (a, b) =>
                    a.distance - b.distance ||
                    (a.tile.element.compareDocumentPosition(b.tile.element) & Node.DOCUMENT_POSITION_FOLLOWING
                        ? -1
                        : 1),
            )
            .slice(0, MAX_ANIMATED_TILES)
            .map(({ tile }) => tile);
    }

    private update(): void {
        const chosen = this.chooseTiles();
        for (const [tile, animated] of this.animated) animated.isHeld = !chosen.includes(tile);
        this.updateLoop();
        if (this.canStart) {
            for (const tile of chosen) if (!this.animated.has(tile)) void this.download(tile);
        }
        void this.startTiles();
    }

    private get canStart(): boolean {
        return this.motion === "animating" && !this.isScrolling && !this.isUnavailable;
    }

    /** Called for every waiting tile at once, so that a slow download holds up no other tile. */
    private async download(tile: LiveTile): Promise<void> {
        const surface = this.openSurface();
        const key = filesKey(tile);
        if (!surface || surface.files.has(key)) return;
        surface.files.set(key, undefined);
        const { id } = tile.artwork;
        const url = plateUrl(id, tile.dark);
        try {
            const [{ default: frag }, plate] = await Promise.all([
                LIVE_SHADERS.get(id)!(),
                url ? downloadPlate(url, surface.abort.signal) : undefined,
            ]);
            surface.files.set(key, { frag, plate });
        } catch (error) {
            if (this.surface !== surface) return;
            logger.warn(`Could not load the live wallpaper ${id}`, error);
            this.missing.add(id);
        }
        void this.startTiles();
    }

    /** One tile a frame, and none while something scrolls, so that scrolling stays smooth. */
    private async startTiles(): Promise<void> {
        if (this.isStarting) return;
        this.isStarting = true;
        for (let tile = this.nextTile(); tile; tile = this.nextTile()) {
            await whileThumbnailStarts(this.start(tile).then(nextAnimationFrame));
        }
        this.isStarting = false;
    }

    private nextTile(): LiveTile | undefined {
        if (!this.canStart) return undefined;
        return this.chooseTiles().find((tile) => !this.animated.has(tile) && this.surface?.files.get(filesKey(tile)));
    }

    private async start(tile: LiveTile): Promise<void> {
        const surface = this.surface!;
        const renderer = await this.prepare(surface, tile);
        if (this.surface !== surface) return;
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { alpha: false });
        if (!renderer || !context) {
            this.missing.add(tile.artwork.id);
            return;
        }
        if (this.isScrolling || !this.chooseTiles().includes(tile)) return;

        canvas.className = "mx_GuaWallpaper_live mx_GuaWallpaper_liveThumbnail";
        canvas.width = tile.frame.canvasWidth;
        canvas.height = tile.frame.canvasHeight;
        canvas.style.objectPosition = `${tile.artwork.anchor.x * 100}% ${tile.artwork.anchor.y * 100}%`;
        const animated = { context, renderer, elapsedSeconds: 0, isHeld: false };
        this.animated.set(tile, animated);
        this.draw(surface, tile, animated);
        tile.element.appendChild(canvas);
        this.updateLoop();
    }

    private stop(tile: LiveTile): void {
        this.animated.get(tile)?.context.canvas.remove();
        this.animated.delete(tile);
    }

    private openSurface(): Surface | null {
        if (this.surface || this.isUnavailable) return this.surface;
        const canvas = document.createElement("canvas");
        const gl = openContext(canvas);
        // Without it every shader would block the page while it builds.
        if (!gl?.getExtension("KHR_parallel_shader_compile")) {
            if (gl) releaseContext(gl);
            this.isUnavailable = true;
            return null;
        }
        canvas.addEventListener("webglcontextlost", this.onContextLost);
        this.surface = {
            canvas,
            gl,
            renderers: new Map(),
            files: new Map(),
            plates: new Map(),
            abort: new AbortController(),
        };
        return this.surface;
    }

    /** Frees everything the tiles hold. */
    private release(): void {
        for (const tile of this.animated.keys()) this.stop(tile);
        if (!this.surface) return;
        const { canvas, gl, abort } = this.surface;
        this.surface = null;
        abort.abort();
        canvas.removeEventListener("webglcontextlost", this.onContextLost);
        releaseContext(gl);
    }

    /** The artwork's renderer with the plate its appearance needs, or null when one of them cannot be had. */
    private async prepare(surface: Surface, tile: LiveTile): Promise<LiveWallpaperRenderer | null> {
        const { gl, renderers, files, plates, abort } = surface;
        const { id } = tile.artwork;
        const key = filesKey(tile);
        const { frag, plate } = files.get(key)!;
        let renderer = renderers.get(id) ?? null;
        if (!renderer) {
            try {
                renderer = await buildInTurn(() => LiveWallpaperRenderer.create(gl, id, frag), true);
            } catch (error) {
                logger.warn(`Could not build the live wallpaper ${id}`, error);
            }
            if (!renderer) return null;
            renderers.set(id, renderer);
        }
        const { resolution } = tile.frame;
        const loaded = `${key} ${resolution}`;
        if (plate && plates.get(id) !== loaded) {
            if (!(await setPlate(renderer, id, plate, resolution, abort.signal))) return null;
            plates.set(id, loaded);
        }
        return renderer;
    }

    private updateLoop(): void {
        const shouldRun = this.motion === "animating" && [...this.animated.values()].some(({ isHeld }) => !isHeld);
        if (shouldRun === !!this.stopLoop) return;
        if (!shouldRun) {
            this.stopLoop?.();
            this.stopLoop = undefined;
            animating.delete(this);
            return;
        }
        animating.add(this);
        this.clock.resume();
        const check = new SlowFrameCheck(LIVE_THUMBNAIL_FPS);
        let drawnSeconds = this.clock.elapsedSeconds;
        this.stopLoop = runFrameLoop(this.clock, (now) => {
            const passedSeconds = this.clock.elapsedSeconds - drawnSeconds;
            drawnSeconds += passedSeconds;
            for (const [tile, animated] of this.animated) {
                if (animated.isHeld) continue;
                animated.elapsedSeconds += passedSeconds;
                this.draw(this.surface!, tile, animated);
            }
            if (check.onFrame(now)) thumbnailSlowFrames.report();
        });
    }

    private draw({ canvas }: Surface, tile: LiveTile, { context, renderer, elapsedSeconds }: AnimatedTile): void {
        const { canvasWidth, canvasHeight, resolution, offset } = tile.frame;
        if (canvas.width !== canvasWidth) canvas.width = canvasWidth;
        if (canvas.height !== canvasHeight) canvas.height = canvasHeight;
        const stillTime = tile.artwork.stillTime ?? 0;
        renderer.bind();
        renderer.draw({
            resolution,
            offset,
            time: liveWallpaperTime(stillTime, elapsedSeconds),
            dark: tile.dark,
            pulse: 0,
            origin: [0, 0],
        });
        // The context keeps no frame, so the copy must follow in the same task.
        context.drawImage(canvas, 0, 0);
        context.canvas.style.opacity = String(liveWallpaperRestartOpacity(stillTime, elapsedSeconds));
    }
}
