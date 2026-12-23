/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type ComponentProps, type JSX, useId, useState } from "react";

import { _t } from "../../../languageHandler";
import { LiveThumbnails } from "../live/LiveThumbnails";
import { WALLPAPER_GALLERY } from "../model/gallery";
import { SECTION_NAMES } from "../model/names";
import {
    baseTheme,
    canSavePickerChoice,
    isDefaultPhotoUploaded,
    shownTheme,
    themeWithWallpaper,
} from "../model/screenModel";
import { NO_WALLPAPER, type Wallpaper, wallpapersEqual } from "../model/types";
import { useAppearance } from "../state/useAppearance";
import { SectionHeading, usePhotoCredits } from "./ChatPhotoCredits";
import { ChatThemePreview } from "./ChatThemePreview";
import { ChatThemeActions, ChatThemeSubView } from "./ChatThemeSubView";
import { ChatThemeTile, TileGroup } from "./ChatThemeTile";
import { ChoosePhotoRow } from "./ChoosePhotoRow";
import { type PreparedPhoto } from "./photo/preparePhoto";
import { useThemeSave } from "./useThemeSave";
import { type ThemeScreen } from "./useThemeScreen";

interface Props {
    screen: ThemeScreen;
    onBack: () => void;
    onSaved: () => void;
    onPhoto: (photo: PreparedPhoto) => void;
}

export function ChatWallpaperPicker({ screen, onBack, onSaved, onPhoto }: Props): JSX.Element {
    const { state, save } = screen;
    const appearance = useAppearance();
    const base = baseTheme(state);
    const [chosen, setChosen] = useState<Wallpaper | null>(null);
    const { saving, error, run, setError } = useThemeSave();
    const credits = usePhotoCredits();
    const group = useId();
    const headingIds = useId();
    const wallpaper = chosen ?? base.wallpaper;
    const choice = themeWithWallpaper(state, wallpaper);
    const selected = chosen ?? (state.isCurrentUnreadable ? null : base.wallpaper);

    const tile = (w: Wallpaper): ComponentProps<typeof ChatThemeTile> => ({
        group,
        wallpaper: w,
        bubbles: themeWithWallpaper(state, w),
        selected: selected !== null && wallpapersEqual(w, selected),
        current: chosen !== null && !state.isCurrentUnreadable && wallpapersEqual(w, base.wallpaper),
        disabled: saving || !state.canChange,
        appearance,
        onSelect: () => setChosen(w),
    });
    const noWallpaper = _t("gua|chat_theme|no_wallpaper");

    return (
        <>
            <ChatThemeSubView
                title={_t("gua|chat_theme|wallpaper")}
                onBack={onBack}
                saving={saving}
                hidden={credits.shown}
            >
                <ChatThemePreview
                    theme={shownTheme(state, choice)}
                    appearance={appearance}
                    onPhotoCredits={credits.open}
                />
                <ChatThemeActions
                    setLabel={_t("gua|chat_theme|set")}
                    saving={saving}
                    disabled={chosen === null || !canSavePickerChoice(state, choice)}
                    error={error}
                    onCancel={onBack}
                    onSet={() => run(() => save({ kind: "wallpaper", wallpaper }), onSaved)}
                />
                <div className="mx_GuaThemePanel_card">
                    <ChoosePhotoRow
                        mode={state.mode}
                        disabled={saving || !state.canChange}
                        hideCaption={isDefaultPhotoUploaded(state)}
                        dropsPhoto={credits.shown || saving}
                        onPhoto={onPhoto}
                        onError={setError}
                    />
                    <TileGroup label={noWallpaper}>
                        <ChatThemeTile {...tile(NO_WALLPAPER)} name={noWallpaper} row />
                    </TileGroup>
                </div>
                <LiveThumbnails>
                    {WALLPAPER_GALLERY.map(({ id, wallpapers }) => {
                        const headingId = `${headingIds}-${id}`;
                        return (
                            <section key={id} className="mx_GuaThemePanel_section">
                                <SectionHeading section={id} id={headingId} onPhotoCredits={credits.open}>
                                    {_t(SECTION_NAMES[id])}
                                </SectionHeading>
                                <TileGroup labelledBy={headingId}>
                                    {wallpapers.map((w, index) => (
                                        <ChatThemeTile key={index} {...tile(w)} />
                                    ))}
                                </TileGroup>
                            </section>
                        );
                    })}
                </LiveThumbnails>
            </ChatThemeSubView>
            {credits.view}
        </>
    );
}
