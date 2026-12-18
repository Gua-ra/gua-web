/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type ChangeEvent, type JSX, type RefObject, useEffect, useId, useRef, useState } from "react";
import ImageIcon from "@vector-im/compound-design-tokens/assets/web/icons/image";
import ChevronRightIcon from "@vector-im/compound-design-tokens/assets/web/icons/chevron-right";

import { _t } from "../../../languageHandler";
import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import { type ThemeScreenMode } from "../model/screenModel";
import { maxUploadSize, PhotoTooLargeError, type PreparedPhoto, preparePhoto } from "./photo/preparePhoto";

interface Props {
    mode: ThemeScreenMode;
    disabled: boolean;
    hideCaption?: boolean;
    /** Drops a photo that gets ready now: the credits cover the row, or another wallpaper is being saved. */
    dropsPhoto: boolean;
    buttonRef?: RefObject<HTMLButtonElement | null>;
    onPhoto: (photo: PreparedPhoto) => void;
    onError: (error: string | null) => void;
}

export function ChoosePhotoRow(props: Props): JSX.Element {
    const { mode, disabled, hideCaption, dropsPhoto, buttonRef, onPhoto, onError } = props;
    const client = useMatrixClientContext();
    const [preparing, setPreparing] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);
    const mounted = useRef(false);
    const drops = useRef(dropsPhoto);
    const titleId = useId();
    const captionId = useId();

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        drops.current = dropsPhoto;
    }, [dropsPhoto]);

    const onPhotoChosen = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setPreparing(true);
        onError(null);
        try {
            // The default's photo stays on this device, so the server's upload limit does not apply.
            const limit = mode === "chat" ? await maxUploadSize(client) : undefined;
            const photo = await preparePhoto(file, limit);
            // Unmounted once the user moved on to another view or a preview.
            if (mounted.current && !drops.current) onPhoto(photo);
            else photo.bitmap.close();
        } catch (e) {
            if (!mounted.current) return;
            onError(
                e instanceof PhotoTooLargeError
                    ? _t("gua|chat_theme|photo|too_large")
                    : _t("gua|chat_theme|error_generic"),
            );
        }
        setPreparing(false);
    };

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                className="mx_Dialog_nonDialogButton mx_GuaChoosePhotoRow"
                aria-labelledby={titleId}
                aria-describedby={hideCaption ? undefined : captionId}
                // Not `disabled` while preparing, which would drop keyboard focus.
                aria-disabled={preparing || undefined}
                disabled={disabled}
                onClick={() => {
                    if (!preparing) fileRef.current?.click();
                }}
            >
                <ImageIcon className="mx_GuaChoosePhotoRow_icon" aria-hidden={true} />
                <span className="mx_GuaChoosePhotoRow_text">
                    <span id={titleId}>{_t("gua|chat_theme|choose_photo")}</span>
                    {!hideCaption && (
                        <span id={captionId} className="mx_GuaChoosePhotoRow_caption">
                            {mode === "chat"
                                ? _t("gua|chat_theme|photo_caption_chat")
                                : _t("gua|chat_theme|photo_caption_default")}
                        </span>
                    )}
                </span>
                <ChevronRightIcon className="mx_GuaChoosePhotoRow_icon" aria-hidden={true} />
            </button>
            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="mx_GuaChoosePhotoRow_file"
                tabIndex={-1}
                aria-hidden={true}
                onChange={onPhotoChosen}
            />
        </>
    );
}
