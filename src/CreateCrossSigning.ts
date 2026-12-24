/*
Copyright 2024 New Vector Ltd.
Copyright 2019, 2020 The Matrix.org Foundation C.I.C.
Copyright 2018, 2019 New Vector Ltd

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { type AuthDict, type MatrixClient, MatrixError } from "matrix-js-sdk/src/matrix";

import { SSOAuthEntry } from "./components/views/auth/InteractiveAuthEntryComponents";
import Modal from "./Modal";
import { _t } from "./languageHandler";
import InteractiveAuthDialog from "./components/views/dialogs/InteractiveAuthDialog";

/**
 * Ensures that cross signing keys are created and uploaded for the user.
 * The homeserver may require user-interactive auth to upload the keys, in
 * which case the user will be prompted to authenticate.
 *
 * This function does not set up backups of the created cross-signing keys
 * (or message keys): the cross-signing keys are stored locally and will be
 * lost requiring a crypto reset, if the user logs out or loses their session.
 *
 * @param cli The Matrix Client to use
 */
export async function createCrossSigning(cli: MatrixClient): Promise<void> {
    const cryptoApi = cli.getCrypto();
    if (!cryptoApi) {
        throw new Error("No crypto API found!");
    }

    await cryptoApi.bootstrapCrossSigning({
        authUploadDeviceSigningKeys: (makeRequest) => uiAuthCallback(cli, makeRequest),
    });
}

/** Thrown by {@link uiAuthCallback} when the user closes the dialog instead of authenticating. */
export class AuthCancelledError extends Error {}

export async function uiAuthCallback(
    matrixClient: MatrixClient,
    makeRequest: (authData: AuthDict | null) => Promise<void>,
): Promise<void> {
    try {
        await makeRequest(null);
    } catch (error) {
        if (!(error instanceof MatrixError) || !error.data || !error.data.flows) {
            // Not a UIA response
            throw error;
        }

        const dialogAesthetics = {
            [SSOAuthEntry.PHASE_PREAUTH]: {
                title: _t("auth|uia|sso_title"),
                body: _t("auth|uia|sso_preauth_body"),
                continueText: _t("auth|sso"),
                continueKind: "primary",
            },
            [SSOAuthEntry.PHASE_POSTAUTH]: {
                title: _t("encryption|confirm_encryption_setup_title"),
                body: _t("encryption|confirm_encryption_setup_body"),
                continueText: _t("action|confirm"),
                continueKind: "primary",
            },
        };

        // Gua: this dialog also drives the MAS/OIDC cross-signing reset.
        // When the homeserver delegates to MAS, the upload-signing-keys request
        // returns a `org.matrix.cross_signing_reset` UIA stage. InteractiveAuth /
        // InteractiveAuthDialog map that stage to `MasUnlockCrossSigningAuthEntry`
        // (see getEntryComponentForLoginType), which renders the
        // `mas_cross_signing_reset_*` "Continue to account" → MAS popup, then
        // "Retry" → submitAuthDict({}) so the key upload completes and persists.
        // That stage is self-contained, so it needs no entry in
        // `aestheticsForStagePhases`; the SSO aesthetics below only style the
        // password/SSO fallback flows.
        const { finished } = Modal.createDialog(InteractiveAuthDialog, {
            title: "",
            matrixClient,
            makeRequest,
            aestheticsForStagePhases: {
                [SSOAuthEntry.LOGIN_TYPE]: dialogAesthetics,
                [SSOAuthEntry.UNSTABLE_LOGIN_TYPE]: dialogAesthetics,
            },
        });
        const [confirmed] = await finished;
        if (!confirmed) {
            throw new AuthCancelledError("Cross-signing key upload auth canceled");
        }
    }
}
