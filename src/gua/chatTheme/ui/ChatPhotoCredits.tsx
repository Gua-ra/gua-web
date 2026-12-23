/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@vector-im/compound-web";

import { _t } from "../../../languageHandler";
import ExternalLink from "../../../components/views/elements/ExternalLink";
import { stillUrl } from "../model/artworkAssets";
import { type Artwork, artworksIn, creditFor, PHOTO_LICENCE_URLS, type PhotoCredit } from "../model/artworks";
import { ARTWORK_NAMES, photoCreditText, photoCreditWithLicence, photoLicenceName } from "../model/names";
import { WallpaperThumbnail } from "../render/WallpaperLayer";
import { type Appearance, useAppearance } from "../state/useAppearance";
import { ChatThemeSubView } from "./ChatThemeSubView";

/** 9:16, as in the apps' credits. */
const THUMBNAIL_WIDTH = 45;
const THUMBNAIL_HEIGHT = 80;

type OpenCredits = (event: MouseEvent<HTMLElement>) => void;

/** Never disabled, so members who cannot change the theme still reach the credits. */
export function PhotoCreditLine({ credit, onClick }: { credit: PhotoCredit; onClick: OpenCredits }): JSX.Element {
    return (
        <Button
            className="mx_Dialog_nonDialogButton mx_GuaThemePanel_credit"
            kind="tertiary"
            size="sm"
            onClick={onClick}
        >
            {photoCreditWithLicence(credit)}
        </Button>
    );
}

/** The Photography heading carries a credits button, never disabled for the same reason as the credit line. */
export function SectionHeading({
    section,
    id,
    onPhotoCredits,
    children,
}: {
    section: string;
    id: string;
    onPhotoCredits: OpenCredits;
    children: ReactNode;
}): JSX.Element {
    const heading = <h3 id={id}>{children}</h3>;
    if (section !== "photos") return heading;
    return (
        <div className="mx_GuaThemePanel_sectionHeading">
            {heading}
            <Button className="mx_Dialog_nonDialogButton" kind="tertiary" size="sm" onClick={onPhotoCredits}>
                {_t("gua|chat_theme|photo_credits")}
            </Button>
        </div>
    );
}

function PhotoCreditRow({ artwork, appearance }: { artwork: Artwork; appearance: Appearance }): JSX.Element {
    const name = _t(ARTWORK_NAMES[artwork.id]);
    const hasDarkFile = stillUrl(artwork.id, true) !== stillUrl(artwork.id, false);
    return (
        <li className="mx_GuaPhotoCredits_photo">
            {hasDarkFile && <span className="mx_GuaPhotoCredits_name">{name}</span>}
            {(hasDarkFile ? [false, true] : [appearance.dark]).map((dark) => {
                const credit = creditFor(artwork, dark);
                if (!credit) return null;
                const mark = dark ? _t("gua|chat_theme|photo|dark") : _t("gua|chat_theme|photo|light");
                const label = hasDarkFile ? `${name}, ${mark}` : name;
                const licence = photoLicenceName(credit.licence);
                const source = _t("gua|chat_theme|photo_source");
                return (
                    <div key={mark} className="mx_GuaPhotoCredits_file">
                        <span className="mx_GuaPhotoCredits_thumbnail">
                            <WallpaperThumbnail
                                wallpaper={{ kind: "art", art: artwork.id }}
                                appearance={{ ...appearance, dark }}
                                width={THUMBNAIL_WIDTH}
                                height={THUMBNAIL_HEIGHT}
                            />
                        </span>
                        <span className="mx_GuaPhotoCredits_text">
                            <span className={hasDarkFile ? "mx_GuaPhotoCredits_mark" : "mx_GuaPhotoCredits_name"}>
                                {hasDarkFile ? mark : name}
                            </span>
                            <span>{photoCreditText(credit)}</span>
                            <span className="mx_GuaPhotoCredits_links">
                                <ExternalLink
                                    href={PHOTO_LICENCE_URLS[credit.licence]}
                                    aria-label={`${label}, ${licence}`}
                                >
                                    {licence}
                                </ExternalLink>
                                {credit.sourceUrl && (
                                    <ExternalLink href={credit.sourceUrl} aria-label={`${label}, ${source}`}>
                                        {source}
                                    </ExternalLink>
                                )}
                            </span>
                        </span>
                    </div>
                );
            })}
        </li>
    );
}

export function ChatPhotoCredits({ onBack }: { onBack: () => void }): JSX.Element {
    const appearance = useAppearance();
    return (
        <ChatThemeSubView title={_t("gua|chat_theme|photo_credits")} onBack={onBack}>
            <p className="mx_GuaThemePanel_note">{_t("gua|chat_theme|photo_changes")}</p>
            <ul className="mx_GuaPhotoCredits">
                {artworksIn("photos").map((artwork) => (
                    <PhotoCreditRow key={artwork.id} artwork={artwork} appearance={appearance} />
                ))}
            </ul>
        </ChatThemeSubView>
    );
}

export interface PhotoCreditsView {
    open: OpenCredits;
    /** The view that opened the credits hides while they show, staying mounted so its preview or choice survives. */
    shown: boolean;
    view: JSX.Element | null;
}

/** Back returns focus to the button that opened the credits. */
export function usePhotoCredits(): PhotoCreditsView {
    const [shown, setShown] = useState(false);
    const opener = useRef<HTMLElement | null>(null);
    useEffect(() => {
        if (!shown) opener.current?.focus();
    }, [shown]);
    return {
        open: (event) => {
            opener.current = event.currentTarget;
            setShown(true);
        },
        shown,
        view: shown ? <ChatPhotoCredits onBack={() => setShown(false)} /> : null,
    };
}
