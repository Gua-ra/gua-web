/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";
import { Button } from "@vector-im/compound-web";
import ChatSolidIcon from "@vector-im/compound-design-tokens/assets/web/icons/chat-solid";

import { _t } from "../../../languageHandler";
import SettingsStore from "../../../settings/SettingsStore";
import { SettingLevel } from "../../../settings/SettingLevel";
import { Layout } from "../../../settings/enums/Layout";
import { LiveThumbnails } from "../live/LiveThumbnails";
import { bubbleColour } from "../model/bubbles";
import { THEME_GALLERY } from "../model/gallery";
import { bubbleName, SECTION_NAMES, wallpaperName } from "../model/names";
import {
    baseTheme,
    canSave,
    firstTileTheme,
    isFirstTileSelected,
    isTileSelected,
    shownTheme,
    shownWallpaper,
    type ThemeScreenMode,
} from "../model/screenModel";
import { type ChatTheme, isStock, shownBubble, STOCK, themesEqual } from "../model/types";
import { WallpaperThumbnail } from "../render/WallpaperLayer";
import { useLayoutShowsChatThemes } from "../state/flags";
import { type Appearance, useAppearance } from "../state/useAppearance";
import { ChatBubblePicker } from "./ChatBubblePicker";
import { SectionHeading, usePhotoCredits } from "./ChatPhotoCredits";
import { ChatPhotoEditor } from "./ChatPhotoEditor";
import { ChatThemeActions, ThemeError } from "./ChatThemeSubView";
import { ChatThemePreview } from "./ChatThemePreview";
import { ChatThemeTile, TileGroup, tileLabel } from "./ChatThemeTile";
import { ChatWallpaperPicker } from "./ChatWallpaperPicker";
import { ChoosePhotoRow } from "./ChoosePhotoRow";
import { type PreparedPhoto } from "./photo/preparePhoto";
import { useThemeSave } from "./useThemeSave";
import { type ThemeScreen, useThemeScreen } from "./useThemeScreen";

interface Props {
    mode: ThemeScreenMode;
    room?: Room;
}

interface TileEntry {
    theme: ChatTheme;
    name?: string;
    selected: boolean;
    checked: boolean;
    current: boolean;
    onSelect: () => void;
}

interface Preview {
    /** What saving writes: no theme for the Default and Classic tiles. */
    theme: ChatTheme;
    /** What the preview draws: the user's default for the Default tile. */
    shown: ChatTheme;
    label: string;
}

type View =
    | { kind: "panel" }
    | { kind: "bubble" }
    | { kind: "wallpaper" }
    | { kind: "photo"; photo: PreparedPhoto; from: "panel" | "wallpaper" };

type FocusTarget = "bubble" | "wallpaper" | "photo";

const ROUND_BUTTON_SIZE = 64;

function RoundButton({
    buttonRef,
    title,
    value,
    disabled,
    onClick,
    children,
}: {
    buttonRef: RefObject<HTMLButtonElement | null>;
    title: string;
    value: string;
    disabled: boolean;
    onClick: () => void;
    children: ReactNode;
}): JSX.Element {
    return (
        <button
            ref={buttonRef}
            type="button"
            className="mx_Dialog_nonDialogButton mx_GuaThemePanel_roundButton"
            aria-label={_t("gua|chat_theme|button_label", { title, value })}
            disabled={disabled}
            onClick={onClick}
        >
            <span className="mx_GuaThemePanel_circle" aria-hidden={true}>
                {children}
            </span>
            <span aria-hidden={true}>{title}</span>
        </button>
    );
}

const isUploadedPhoto = ({ wallpaper }: ChatTheme): boolean =>
    wallpaper.kind === "photo" && wallpaper.photo.url.startsWith("mxc://");

function BubbleSwatch({ theme, appearance }: { theme: ChatTheme; appearance: Appearance }): JSX.Element {
    const colour = bubbleColour(shownBubble(theme, appearance.dark), appearance.dark);
    return (
        <span className="mx_GuaThemePanel_swatch" style={colour ? { backgroundColor: colour } : undefined}>
            <ChatSolidIcon />
        </span>
    );
}

export function ChatThemePanel({ mode, room }: Props): JSX.Element {
    const screen = useThemeScreen(mode, room);
    const [view, setView] = useState<View>({ kind: "panel" });
    const [announcement, setAnnouncement] = useState("");
    const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);

    const back = (target: FocusTarget): void => {
        setView({ kind: "panel" });
        setFocusTarget(target);
    };
    const saved = (target: FocusTarget): void => {
        setAnnouncement(_t("gua|chat_theme|theme_set"));
        back(target);
    };

    switch (view.kind) {
        case "bubble":
            return <ChatBubblePicker screen={screen} onBack={() => back("bubble")} onSaved={() => saved("bubble")} />;
        case "wallpaper":
            return (
                <ChatWallpaperPicker
                    screen={screen}
                    onBack={() => back("wallpaper")}
                    onSaved={() => saved("wallpaper")}
                    onPhoto={(photo) => setView({ kind: "photo", photo, from: "wallpaper" })}
                />
            );
        case "photo":
            return (
                <ChatPhotoEditor
                    screen={screen}
                    photo={view.photo}
                    onBack={() => (view.from === "panel" ? back("photo") : setView({ kind: "wallpaper" }))}
                    onSaved={() => saved("wallpaper")}
                />
            );
        case "panel":
            return (
                <ThemeGallery
                    mode={mode}
                    screen={screen}
                    announcement={announcement}
                    focusTarget={focusTarget}
                    onFocused={() => setFocusTarget(null)}
                    onAnnounce={setAnnouncement}
                    onOpen={(next) => {
                        setAnnouncement("");
                        setView(next);
                    }}
                />
            );
    }
}

function ThemeGallery({
    mode,
    screen,
    announcement,
    focusTarget,
    onFocused,
    onAnnounce,
    onOpen,
}: {
    mode: ThemeScreenMode;
    screen: ThemeScreen;
    announcement: string;
    focusTarget: FocusTarget | null;
    onFocused: () => void;
    onAnnounce: (announcement: string) => void;
    onOpen: (view: View) => void;
}): JSX.Element {
    const { state, save } = screen;
    const appearance = useAppearance();
    const layoutShowsThemes = useLayoutShowsChatThemes();
    const [preview, setPreview] = useState<Preview | null>(null);
    const { saving, error, run, setError } = useThemeSave();
    const credits = usePhotoCredits();
    const rootRef = useRef<HTMLDivElement>(null);
    const bubbleRef = useRef<HTMLButtonElement>(null);
    const wallpaperRef = useRef<HTMLButtonElement>(null);
    const photoRef = useRef<HTMLButtonElement>(null);
    const group = useId();
    const headingIds = useId();

    const base = baseTheme(state);
    const disabled = !state.canChange || saving;
    const setLabel = mode === "chat" ? _t("gua|chat_theme|set_theme") : _t("gua|chat_theme|set_default");
    const isPhotoOnServer = mode === "default" && isUploadedPhoto(state.current);

    useEffect(() => {
        if (!focusTarget) return;
        const target = { bubble: bubbleRef, wallpaper: wallpaperRef, photo: photoRef }[focusTarget];
        target.current?.focus();
        onFocused();
    }, [focusTarget, onFocused]);

    // The Set button leaves with the preview, so after a save focus moves to the saved tile.
    const [focusChecked, setFocusChecked] = useState(false);
    useEffect(() => {
        if (!focusChecked) return;
        rootRef.current?.querySelector<HTMLInputElement>("input[type='radio']:checked")?.focus();
        setFocusChecked(false);
    }, [focusChecked]);

    const startPreview = (next: Preview): void => {
        setPreview(next);
        setError(null);
        onAnnounce("");
    };

    const onSave = (theme: ChatTheme): Promise<void> =>
        run(
            () => save(isStock(theme) ? { kind: "remove" } : { kind: "theme", theme }),
            () => {
                setPreview(null);
                onAnnounce(_t("gua|chat_theme|theme_set"));
                setFocusChecked(true);
            },
        );

    const status = preview ? _t("gua|chat_theme|previewing", { name: preview.label, action: setLabel }) : announcement;

    // A theme can be in two sections; only its first tile is the checked radio.
    let checkedGiven = false;
    const sections = THEME_GALLERY.map((section) => {
        const tiles: TileEntry[] = section.themes.map((theme) => ({
            theme,
            selected: preview ? themesEqual(theme, preview.theme) : isTileSelected(state, theme),
            checked: false,
            current: !!preview && isTileSelected(state, theme),
            onSelect: () =>
                startPreview({ theme, shown: theme, label: tileLabel(theme.wallpaper, theme, appearance.dark) }),
        }));
        if (section.id === "featured") {
            const name = mode === "chat" ? _t("gua|chat_theme|default_tile") : _t("gua|chat_theme|classic");
            tiles.unshift({
                theme: firstTileTheme(state),
                name,
                selected: preview ? isStock(preview.theme) : isFirstTileSelected(state),
                checked: false,
                current: !!preview && isFirstTileSelected(state),
                onSelect: () => startPreview({ theme: STOCK, shown: shownTheme(state, STOCK), label: name }),
            });
        }
        for (const tile of tiles) {
            tile.checked = tile.selected && !checkedGiven;
            checkedGiven ||= tile.checked;
        }
        return { id: section.id, tiles };
    });

    return (
        <>
            <div ref={rootRef} className="mx_GuaThemePanel" hidden={credits.shown}>
                {!layoutShowsThemes && (
                    <div className="mx_GuaThemePanel_layoutNote">
                        <span>{_t("gua|chat_theme|layout_note")}</span>
                        <Button
                            className="mx_Dialog_nonDialogButton"
                            kind="secondary"
                            size="sm"
                            onClick={() => SettingsStore.setValue("layout", null, SettingLevel.DEVICE, Layout.Bubble)}
                        >
                            {_t("gua|chat_theme|use_bubble_layout")}
                        </Button>
                    </div>
                )}

                <ChatThemePreview
                    theme={preview?.shown ?? shownTheme(state, state.current)}
                    appearance={appearance}
                    live
                    onPhotoCredits={credits.open}
                />

                {preview ? (
                    <ChatThemeActions
                        setLabel={setLabel}
                        saving={saving}
                        disabled={!canSave(state, preview.theme)}
                        error={error}
                        onCancel={() => {
                            setPreview(null);
                            setError(null);
                        }}
                        onSet={() => onSave(preview.theme)}
                    />
                ) : (
                    <>
                        <div className="mx_GuaThemePanel_card">
                            <div className="mx_GuaThemePanel_buttons">
                                <RoundButton
                                    buttonRef={bubbleRef}
                                    title={_t("gua|chat_theme|chat_bubble")}
                                    value={bubbleName(base, appearance.dark)}
                                    disabled={disabled}
                                    onClick={() => onOpen({ kind: "bubble" })}
                                >
                                    <BubbleSwatch theme={base} appearance={appearance} />
                                </RoundButton>
                                <RoundButton
                                    buttonRef={wallpaperRef}
                                    title={_t("gua|chat_theme|wallpaper")}
                                    value={wallpaperName(base.wallpaper)}
                                    disabled={disabled}
                                    onClick={() => onOpen({ kind: "wallpaper" })}
                                >
                                    <WallpaperThumbnail
                                        wallpaper={shownWallpaper(state)}
                                        appearance={appearance}
                                        width={ROUND_BUTTON_SIZE}
                                        height={ROUND_BUTTON_SIZE}
                                    />
                                </RoundButton>
                            </div>
                            <ChoosePhotoRow
                                buttonRef={photoRef}
                                mode={mode}
                                disabled={disabled}
                                hideCaption={isPhotoOnServer}
                                dropsPhoto={credits.shown}
                                onPhoto={(photo) => onOpen({ kind: "photo", photo, from: "panel" })}
                                onError={setError}
                            />
                        </div>
                        <ThemeError error={error} />
                    </>
                )}

                <div className="mx_GuaThemePanel_status" role="status">
                    {status}
                </div>

                <div className="mx_GuaThemePanel_note">
                    <p>{mode === "chat" ? _t("gua|chat_theme|chat_note") : _t("gua|chat_theme|default_note")}</p>
                    {isPhotoOnServer && <p>{_t("gua|chat_theme|default_photo_uploaded_note")}</p>}
                    {!state.canChange && <p>{_t("gua|chat_theme|no_permission")}</p>}
                </div>

                <LiveThumbnails>
                    {sections.map(({ id, tiles }) => {
                        const headingId = `${headingIds}-${id}`;
                        return (
                            <section key={id} className="mx_GuaThemePanel_section">
                                <SectionHeading section={id} id={headingId} onPhotoCredits={credits.open}>
                                    {_t(SECTION_NAMES[id])}
                                </SectionHeading>
                                <TileGroup labelledBy={headingId}>
                                    {tiles.map((tile, index) => (
                                        <ChatThemeTile
                                            key={index}
                                            group={group}
                                            wallpaper={tile.theme.wallpaper}
                                            bubbles={tile.theme}
                                            name={tile.name}
                                            selected={tile.selected}
                                            checked={tile.checked}
                                            current={tile.current}
                                            disabled={disabled}
                                            appearance={appearance}
                                            onSelect={tile.onSelect}
                                        />
                                    ))}
                                </TileGroup>
                            </section>
                        );
                    })}
                </LiveThumbnails>
            </div>
            {credits.view}
        </>
    );
}
