/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, fireEvent, render, screen, waitFor } from "jest-matrix-react";
import { ClientEvent, type MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { mocked } from "jest-mock";

import MatrixClientContext from "../../../../src/contexts/MatrixClientContext";
import { ExpressionButton } from "../../../../src/gua/expressions/ExpressionButton";
import { gifProviders } from "../../../../src/gua/expressions/gifProviders";
import { KlipyGifProvider } from "../../../../src/gua/expressions/klipy";
import { SettingLevel } from "../../../../src/settings/SettingLevel";
import SettingsStore from "../../../../src/settings/SettingsStore";
import { stubClient } from "../../../test-utils";

const SERVICE = {
    v: 1,
    id: "gua",
    name: "Gua",
    base_url: "https://gifs.example.org/v1/",
    media_hosts: ["gifs.example.org"],
};
const WELL_KNOWN = {
    "m.homeserver": { base_url: "https://matrix.example.org" },
    "global.gua.gif_service": SERVICE,
};

describe("gifProviders", () => {
    const ids = (...args: Parameters<typeof gifProviders>): string[] =>
        gifProviders(...args).map((provider) => provider.description.id);

    it("lists the homeserver's service, then KLIPY when the build has a key", () => {
        const klipy = new KlipyGifProvider("key");
        expect(ids(SERVICE, klipy)).toEqual(["gua", "klipy"]);
        expect(ids(undefined, klipy)).toEqual(["klipy"]);
        expect(ids({ ...SERVICE, v: 2 }, klipy)).toEqual(["klipy"]);
    });

    it("has no KLIPY in this build", () => {
        expect(ids(SERVICE)).toEqual(["gua"]);
        expect(ids(undefined)).toEqual([]);
    });
});

describe("GIF search", () => {
    let client: MatrixClient;
    let fetch: jest.SpyInstance;

    beforeEach(() => {
        localStorage.clear();
        client = stubClient();
        mocked(client.getAccountData).mockReturnValue(undefined);
        mocked(client.getClientWellKnown).mockReturnValue(WELL_KNOWN);
        fetch = jest.spyOn(window, "fetch").mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ result: true, data: { data: [] } }),
        } as Response);
    });

    afterEach(async () => {
        fetch.mockRestore();
        await act(() => SettingsStore.setValue("feature_gua_gif_search", null, SettingLevel.DEVICE, null));
    });

    const turnOn = (): Promise<void> =>
        SettingsStore.setValue("feature_gua_gif_search", null, SettingLevel.DEVICE, true);

    function renderButton(): void {
        const room = new Room("!room:gua.global", client, client.getSafeUserId());
        render(
            <MatrixClientContext.Provider value={client}>
                <ExpressionButton room={room} addEmoji={jest.fn()} />
            </MatrixClientContext.Provider>,
        );
    }

    function loadWellKnown(wellKnown: object): void {
        mocked(client.getClientWellKnown).mockReturnValue(wellKnown);
        act(() => {
            client.emit(ClientEvent.ClientWellKnown, wellKnown);
        });
    }

    const withGifs = "Emoji, stickers and GIFs";
    const withoutGifs = "Emoji and stickers";

    it("is off by default, and then reads no service and requests nothing", async () => {
        // The GIF tab was open last, so it would open again and load at once.
        localStorage.setItem("mx_gua_expressions_last_tab", "gif");
        renderButton();
        fireEvent.click(screen.getByRole("button", { name: withoutGifs }));
        loadWellKnown(WELL_KNOWN);
        await act(async () => {});

        expect(screen.getByRole("tab", { name: "Stickers" })).toHaveAttribute("aria-selected", "true");
        expect(screen.queryByRole("tab", { name: "GIF" })).toBeNull();
        expect(client.getClientWellKnown).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("asks the homeserver's service when it is on", async () => {
        localStorage.setItem("mx_gua_expressions_last_tab", "gif");
        await turnOn();
        renderButton();
        expect(fetch).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: withGifs }));
        await waitFor(() => expect(fetch).toHaveBeenCalled());
        for (const [url] of fetch.mock.calls) expect(new URL(url).host).toBe("gifs.example.org");
        await act(async () => {});
    });

    it("has no GIFs when the homeserver offers no service", async () => {
        mocked(client.getClientWellKnown).mockReturnValue({ "m.homeserver": WELL_KNOWN["m.homeserver"] });
        await turnOn();
        renderButton();
        expect(screen.getByRole("button", { name: withoutGifs })).toBeInTheDocument();
    });

    it("follows the well-known file as it is loaded, and the setting", async () => {
        mocked(client.getClientWellKnown).mockReturnValue(undefined);
        await turnOn();
        renderButton();
        expect(screen.getByRole("button", { name: withoutGifs })).toBeInTheDocument();
        loadWellKnown(WELL_KNOWN);
        expect(screen.getByRole("button", { name: withGifs })).toBeInTheDocument();
        loadWellKnown({ "m.homeserver": WELL_KNOWN["m.homeserver"] });
        expect(screen.getByRole("button", { name: withoutGifs })).toBeInTheDocument();
        loadWellKnown(WELL_KNOWN);
        await act(() => SettingsStore.setValue("feature_gua_gif_search", null, SettingLevel.DEVICE, false));
        expect(screen.getByRole("button", { name: withoutGifs })).toBeInTheDocument();
    });

    it("keeps the service when the file could not be loaded again", async () => {
        await turnOn();
        renderButton();
        loadWellKnown({});
        expect(screen.getByRole("button", { name: withGifs })).toBeInTheDocument();
    });
});
