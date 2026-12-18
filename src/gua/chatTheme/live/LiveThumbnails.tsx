/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, {
    createContext,
    type JSX,
    type ReactNode,
    useContext,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";

import { type Artwork } from "../model/artworks";
import { liveFrame } from "../model/layout";
import { thumbnailSlowFrames } from "./slowFrames";
import { ThumbnailAnimator } from "./ThumbnailAnimator";
import { wallpaperMotion } from "./timing";
import { useMotionConditions, useSlowFrames } from "./useMotionConditions";

const AnimatorContext = createContext<ThumbnailAnimator | null>(null);

/** A gallery in a settings dialog, whose live thumbnails move. Everywhere else they show their stills. */
export function LiveThumbnails({ children }: { children: ReactNode }): JSX.Element {
    const ref = useRef<HTMLDivElement>(null);
    const [animator] = useState(() => new ThumbnailAnimator());
    const view = useMotionConditions(ref, true);
    const areThumbnailsSlow = useSlowFrames(thumbnailSlowFrames);
    const motion = wallpaperMotion({
        ...view,
        rendererUnavailable: false,
        slowFrames: view.slowFrames || areThumbnailsSlow,
    });

    useEffect(() => {
        animator.open(ref.current!);
        return () => animator.close();
    }, [animator]);

    useEffect(() => animator.setMotion(motion), [animator, motion]);

    return (
        <AnimatorContext.Provider value={animator}>
            <div ref={ref} className="mx_GuaThemePanel_gallery">
                {children}
            </div>
        </AnimatorContext.Provider>
    );
}

/** Lies over the still, for the animator's canvas. */
export function LiveThumbnail({
    artwork,
    dark,
    width,
    height,
}: {
    artwork: Artwork;
    dark: boolean;
    width: number;
    height: number;
}): JSX.Element | null {
    const animator = useContext(AnimatorContext);
    const ref = useRef<HTMLDivElement>(null);
    // Before the browser paints, so a tile never shows a frame of the other appearance.
    useLayoutEffect(() => {
        // One render pixel per CSS pixel: half the native pixels of most screens.
        const frame = liveFrame(width, height, artwork.anchor.x, artwork.anchor.y, 1);
        return animator?.add({ element: ref.current!, artwork, dark, frame });
    }, [animator, artwork, dark, width, height]);
    return animator && <div ref={ref} className="mx_GuaWallpaper_liveFrame" />;
}
