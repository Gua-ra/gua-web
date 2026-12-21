/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type MouseEvent, useEffect, useMemo, useState } from "react";
import { IconButton, Tooltip } from "@vector-im/compound-web";
import PlaySolidIcon from "@vector-im/compound-design-tokens/assets/web/icons/play-solid";

import { _t } from "../../../languageHandler";
import { stillUrl } from "../model/artworkAssets";
import { bubbleColour } from "../model/bubbles";
import { themeName } from "../model/names";
import { type ChatTheme, photoCredit, shownBubble, type Wallpaper } from "../model/types";
import { SendPulse, type WallpaperMotion } from "../live/timing";
import { WallpaperLayer } from "../render/WallpaperLayer";
import { type Appearance } from "../state/useAppearance";
import { PhotoCreditLine } from "./ChatPhotoCredits";
import { isLiveWallpaper } from "./ChatThemeTile";

interface Props {
    theme: ChatTheme;
    appearance: Appearance;
    live?: boolean;
    localPhoto?: ImageBitmap;
    onPhotoCredits?: (event: MouseEvent<HTMLElement>) => void;
}

/** The photo editor previews either appearance, whatever the app's own. */
function compoundTheme({ dark, increasedContrast }: Appearance): string {
    return `cpd-theme-${dark ? "dark" : "light"}${increasedContrast ? "-hc" : ""}`;
}

/** Loads a photo's other file early, so its credit does not show over the old photo when the appearance changes. */
function usePhotoPreload(wallpaper: Wallpaper, dark: boolean): void {
    const photo = wallpaper.kind === "art" && photoCredit(wallpaper, dark) ? wallpaper.art : undefined;
    useEffect(() => {
        if (!photo) return;
        const other = stillUrl(photo, !dark);
        if (other !== stillUrl(photo, dark)) new Image().src = other;
    }, [photo, dark]);
}

/**
 * The play button shows only while the artwork moves, not while reduced motion, a failed shader or slow frames hold
 * it still.
 */
export function ChatThemePreview({ theme, appearance, live, localPhoto, onPhotoCredits }: Props): JSX.Element {
    const [pulse] = useState(() => new SendPulse());
    const [motion, setMotion] = useState<WallpaperMotion>("still");
    const animates = live && isLiveWallpaper(theme.wallpaper);
    const liveOptions = useMemo(() => ({ inDialog: true, pulse, onMotion: setMotion }), [pulse]);
    const outgoing = bubbleColour(shownBubble(theme, appearance.dark), appearance.dark);
    const credit = photoCredit(theme.wallpaper, appearance.dark);
    const playLabel = _t("gua|chat_theme|preview_send");
    usePhotoPreload(theme.wallpaper, appearance.dark);

    return (
        <>
            <div
                className={`mx_GuaThemePreview ${compoundTheme(appearance)}`}
                data-gua-wallpaper={theme.wallpaper.kind === "none" ? undefined : ""}
                role="group"
                aria-label={_t("gua|chat_theme|preview_label", { name: themeName(theme, appearance.dark) })}
            >
                <WallpaperLayer
                    wallpaper={theme.wallpaper}
                    appearance={appearance}
                    live={animates ? liveOptions : undefined}
                    small
                    localPhoto={localPhoto}
                />
                <div className="mx_GuaThemePreview_messages" aria-hidden={true}>
                    <span className="mx_GuaThemePreview_day">{_t("gua|chat_theme|sample|today")}</span>
                    <span className="mx_GuaThemePreview_bubble mx_GuaThemePreview_incoming">
                        {_t("gua|chat_theme|sample|incoming")}
                    </span>
                    <span
                        className="mx_GuaThemePreview_bubble mx_GuaThemePreview_outgoing"
                        style={outgoing ? { backgroundColor: outgoing } : undefined}
                    >
                        {_t("gua|chat_theme|sample|outgoing")}
                    </span>
                </div>
                {animates && motion !== "still" && (
                    <Tooltip label={playLabel} caption={_t("gua|chat_theme|preview_send_hint")}>
                        <IconButton
                            className="mx_Dialog_nonDialogButton mx_GuaThemePreview_play"
                            size="32px"
                            kind="secondary"
                            aria-label={playLabel}
                            onClick={() => pulse.send(performance.now())}
                        >
                            <PlaySolidIcon />
                        </IconButton>
                    </Tooltip>
                )}
            </div>
            {credit && onPhotoCredits && <PhotoCreditLine credit={credit} onClick={onPhotoCredits} />}
        </>
    );
}
