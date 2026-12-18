/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "core-js/stable/structured-clone";
import "fake-indexeddb/auto";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";

import ChatThemeDefaultSettings from "../../../../src/gua/chatTheme/ui/ChatThemeDefaultSettings";
import { makeLocalDefaultPhoto } from "../../../../src/gua/chatTheme/state/localDefaultPhoto";
import { idbClear, idbSave } from "../../../../src/utils/StorageAccess";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";

describe("ChatThemeDefaultSettings", () => {
    let client: MatrixClient;

    beforeEach(async () => {
        await idbClear("account");
        client = stubClient();
        const content = { v: 1, kind: "preset", preset: "sky", bubble: "blue" };
        jest.spyOn(client, "getAccountData").mockImplementation((type) =>
            type === "global.gua.chat_theme" ? new MatrixEvent({ type, content }) : undefined,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it("draws the sample only once the photo kept on this device is read, never the wallpaper it replaces", async () => {
        const blob = new Blob([new Uint8Array(500)], { type: "image/jpeg" });
        const photo = { blob, width: 1200, height: 1600, blurhash: "" };
        const placement = { dim: 0, alignX: 500, alignY: 500 };
        const basis = '{"kind":"preset","preset":"sky","v":1}';
        await idbSave("account", "gua_chat_theme_default_photo", makeLocalDefaultPhoto(photo, placement, basis));

        const { container } = render(<ChatThemeDefaultSettings />, withClientContextRenderOptions(client));
        expect(container.querySelector(".mx_GuaWallpaper")).toBeNull();
        expect(screen.queryByText("Sky")).toBeNull();

        await waitFor(() => expect(screen.getByText("Photo")).toBeInTheDocument());
        expect(container.querySelector(".mx_GuaThemeTile .mx_GuaWallpaper_none")).not.toBeNull();
    });

    it("draws the account's own default once this device turns out to keep no photo", async () => {
        const { container } = render(<ChatThemeDefaultSettings />, withClientContextRenderOptions(client));
        await waitFor(() => expect(screen.getByText("Sky")).toBeInTheDocument());
        expect(container.querySelector(".mx_GuaThemeTile .mx_GuaWallpaper_fill")).not.toBeNull();
    });

    it("explains the default once, above the closed panel and then inside the open one", async () => {
        const note = "Set the default look for your chats. You can customize individual chats separately.";
        render(<ChatThemeDefaultSettings />, withClientContextRenderOptions(client));
        expect(await screen.findByText("Sky")).toBeInTheDocument();
        expect(screen.getByText(note)).toBeInTheDocument();

        const toggle = screen.getByRole("button", { name: "Change" });
        fireEvent.click(toggle);
        const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
        expect(within(panel).getByText(note)).toBeInTheDocument();
        expect(screen.getAllByText(note)).toHaveLength(1);
    });
});
