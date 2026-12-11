/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useState } from "react";

import { _t } from "../../../languageHandler";

export interface ThemeSave {
    saving: boolean;
    error: string | null;
    run: (write: () => Promise<void>, onSaved: () => void) => Promise<void>;
    setError: (error: string | null) => void;
}

export function useThemeSave(): ThemeSave {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = useCallback(async (write: () => Promise<void>, onSaved: () => void): Promise<void> => {
        setSaving(true);
        setError(null);
        try {
            await write();
        } catch {
            setSaving(false);
            setError(_t("gua|chat_theme|error_generic"));
            return;
        }
        setSaving(false);
        onSaved();
    }, []);
    return { saving, error, run, setError };
}
