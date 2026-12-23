/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type MouseEvent, type ReactNode, useEffect, useRef } from "react";
import { Button, InlineSpinner } from "@vector-im/compound-web";
import ChevronLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/chevron-left";

import { _t } from "../../../languageHandler";

/** Replaces the panel in place. Back takes focus because the button that opened this view is gone. */
export function ChatThemeSubView({
    title,
    onBack,
    saving,
    hidden,
    children,
}: {
    title: string;
    onBack: () => void;
    /** Leaving would not stop the save. */
    saving?: boolean;
    hidden?: boolean;
    children: ReactNode;
}): JSX.Element {
    const headerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        headerRef.current?.querySelector("button")?.focus();
    }, []);
    return (
        <div className="mx_GuaThemePanel mx_GuaThemeSubView" hidden={hidden}>
            <div ref={headerRef} className="mx_GuaThemeSubView_header">
                <Button
                    className="mx_Dialog_nonDialogButton"
                    kind="tertiary"
                    size="sm"
                    Icon={ChevronLeftIcon}
                    disabled={saving}
                    onClick={onBack}
                >
                    {_t("action|back")}
                </Button>
                <h3>{title}</h3>
            </div>
            {children}
        </div>
    );
}

/** The save button stays mounted while saving so it keeps focus. */
export function ChatThemeActions({
    setLabel,
    saving,
    disabled,
    error,
    onCancel,
    onSet,
}: {
    setLabel: string;
    saving: boolean;
    disabled: boolean;
    error: string | null;
    onCancel: () => void;
    onSet: (event: MouseEvent<HTMLButtonElement>) => void;
}): JSX.Element {
    return (
        <>
            <div className="mx_GuaThemePanel_actions">
                <Button
                    className="mx_Dialog_nonDialogButton"
                    kind="secondary"
                    size="sm"
                    disabled={saving}
                    onClick={onCancel}
                >
                    {_t("action|cancel")}
                </Button>
                <Button
                    className="mx_Dialog_nonDialogButton"
                    kind="primary"
                    size="sm"
                    disabled={disabled || saving}
                    aria-busy={saving}
                    onClick={onSet}
                >
                    {saving && <InlineSpinner size={16} aria-hidden={true} />}
                    {setLabel}
                </Button>
            </div>
            <ThemeError error={error} />
        </>
    );
}

export function ThemeError({ error }: { error: string | null }): JSX.Element | null {
    if (!error) return null;
    return (
        <p className="mx_GuaThemePanel_error" role="alert">
            {error}
        </p>
    );
}
