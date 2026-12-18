/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type RefObject, useEffect, useState, useSyncExternalStore } from "react";

import Modal, { ModalManagerEvent } from "../../../Modal";
import { type SlowFrames, wallpaperSlowFrames } from "./slowFrames";
import { type MotionConditions } from "./timing";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export type ViewConditions = Omit<MotionConditions, "rendererUnavailable">;

function prefersReducedMotion(): boolean {
    return window.matchMedia?.(REDUCED_MOTION).matches ?? false;
}

/** The settings dialogs are static, so they stay mounted under a dialog opened above them. */
function isCovered(inDialog: boolean): boolean {
    return inDialog ? Modal.hasDialogOverStatic() : Modal.hasDialogs();
}

export function useSlowFrames(slowFrames: SlowFrames): boolean {
    return useSyncExternalStore(slowFrames.subscribe, () => slowFrames.slow);
}

export function useMotionConditions(ref: RefObject<HTMLElement | null>, inDialog: boolean): ViewConditions {
    const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
    const slowFrames = useSlowFrames(wallpaperSlowFrames);
    const [hidden, setHidden] = useState(() => document.visibilityState === "hidden");
    const [unfocused, setUnfocused] = useState(() => !document.hasFocus());
    const [offScreen, setOffScreen] = useState(false);
    const [covered, setCovered] = useState(() => isCovered(inDialog));

    useEffect(() => {
        const query = window.matchMedia?.(REDUCED_MOTION);
        const onMotion = (): void => setReducedMotion(prefersReducedMotion());
        const onVisibility = (): void => setHidden(document.visibilityState === "hidden");
        const onFocus = (): void => setUnfocused(false);
        const onBlur = (): void => setUnfocused(true);
        query?.addEventListener?.("change", onMotion);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", onFocus);
        window.addEventListener("blur", onBlur);
        return () => {
            query?.removeEventListener?.("change", onMotion);
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", onFocus);
            window.removeEventListener("blur", onBlur);
        };
    }, []);

    useEffect(() => {
        const element = ref.current;
        if (!element || typeof IntersectionObserver === "undefined") return;
        const observer = new IntersectionObserver(([entry]) => setOffScreen(!entry.isIntersecting));
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);

    useEffect(() => {
        const update = (): void => setCovered(isCovered(inDialog));
        update();
        Modal.on(ModalManagerEvent.Opened, update);
        Modal.on(ModalManagerEvent.Closed, update);
        return () => {
            Modal.off(ModalManagerEvent.Opened, update);
            Modal.off(ModalManagerEvent.Closed, update);
        };
    }, [inDialog]);

    return { reducedMotion, slowFrames, hidden, unfocused, offScreen, covered };
}
