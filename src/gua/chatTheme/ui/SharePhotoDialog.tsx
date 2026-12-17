/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useId } from "react";

import { _t } from "../../../languageHandler";
import BaseDialog from "../../../components/views/dialogs/BaseDialog";
import { ChatThemeActions } from "./ChatThemeSubView";

interface Props {
    onFinished: (share?: boolean) => void;
}

/** Shown over the settings dialog, whose title has BaseDialog's fixed title id, so the label is given as text. */
export function SharePhotoDialog({ onFinished }: Props): JSX.Element {
    const title = _t("gua|chat_theme|photo_share_title");
    const messageId = useId();
    const onCancel = (): void => onFinished(false);
    return (
        <BaseDialog
            className="mx_GuaSharePhotoDialog"
            title={title}
            aria-label={title}
            contentId={messageId}
            fixedWidth={false}
            onFinished={onCancel}
        >
            <p id={messageId}>{_t("gua|chat_theme|photo_share_message")}</p>
            <details>
                <summary>{_t("gua|chat_theme|photo_share_about")}</summary>
                <ul>
                    <li>{_t("gua|chat_theme|photo_share_link")}</li>
                    <li>{_t("gua|chat_theme|photo_share_admins")}</li>
                    <li>{_t("gua|chat_theme|photo_share_members")}</li>
                    <li>{_t("gua|chat_theme|photo_share_retention")}</li>
                </ul>
            </details>
            <ChatThemeActions
                setLabel={_t("gua|chat_theme|photo_share_confirm")}
                saving={false}
                disabled={false}
                error={null}
                onCancel={onCancel}
                onSet={(event) => {
                    // The second click of a double click on Set can land here.
                    if (event.detail < 2) onFinished(true);
                }}
            />
        </BaseDialog>
    );
}
