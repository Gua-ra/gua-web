/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import fetchMock from "fetch-mock-jest";
import { cleanup, fireEvent, render, screen, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";

import { ChatThemePanel } from "../../../../src/gua/chatTheme/ui/ChatThemePanel";
import { setLanguage } from "../../../../src/languageHandler";
import { Layout } from "../../../../src/settings/enums/Layout";
import en from "../../../../src/i18n/strings/en_EN.json";
import es from "../../../../src/i18n/strings/es.json";
import fr from "../../../../src/i18n/strings/fr.json";
import ptBR from "../../../../src/i18n/strings/pt_BR.json";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";
import { overrideSettings } from "./overrideSettings";

// What scripts/gua/licensed-assets/stage.mjs writes in an official build.
jest.mock("../../../../src/gua/chatTheme/model/licensedArtworkAssets", () => ({
    LICENSED_STILLS: { "photo-maned-wolf-smiling": { light: "smiling-still.webp", dark: "smiling-still.webp" } },
    LICENSED_THUMBNAILS: {
        "photo-maned-wolf-smiling": { light: "smiling-thumbnail.webp", dark: "smiling-thumbnail.webp" },
    },
}));

const ME = "@me:example.org";
const CREDIT = "Foto: Gabriel Bonfa";
const LANGUAGES = [
    { language: "en", strings: en },
    { language: "pt-br", strings: ptBR },
    { language: "es", strings: es },
    { language: "fr", strings: fr },
];
/** Sent themes are held per room until their echo, so every test gets its own room. */
let roomCount = 0;

function chatTheme(strings: object, key: string): string {
    const path = `gua|chat_theme|${key}`.split("|");
    return path.reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], strings) as string;
}

/** With the private store staged, as in Gua's official builds. */
describe("Smiling Maned Wolf in an official build", () => {
    let client: MatrixClient;
    let room: Room;

    function setRoomTheme(content: Record<string, unknown>): void {
        room.currentState.setStateEvents([
            new MatrixEvent({
                type: "global.gua.room.background",
                state_key: "",
                sender: ME,
                room_id: room.roomId,
                event_id: "$theme",
                content,
            }),
        ]);
    }

    beforeAll(() => {
        fetchMock
            .get(
                "/i18n/languages.json",
                { "en": "en_EN.json", "pt-br": "pt_BR.json", "es": "es.json", "fr": "fr.json" },
                { overwriteRoutes: true },
            )
            .get("end:pt_BR.json", ptBR)
            .get("end:es.json", es)
            .get("end:fr.json", fr);
    });

    beforeEach(() => {
        client = stubClient();
        room = new Room(`!staged${++roomCount}:example.org`, client, ME);
        jest.spyOn(client, "getAccountData").mockReturnValue(undefined);
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
        overrideSettings(() => ({ layout: Layout.Bubble }));
    });

    afterEach(async () => {
        cleanup();
        jest.restoreAllMocks();
        await setLanguage("en");
    });

    const renderPanel = () =>
        render(<ChatThemePanel mode="chat" room={room} />, withClientContextRenderOptions(client));

    it("offers its tile, draws its still and names it on the Wallpaper button", () => {
        setRoomTheme({
            v: 1,
            kind: "art",
            art: "photo-maned-wolf-smiling",
            bubble: "blue",
            bubble_dark: "purple",
            fallback_preset: "mint",
        });
        const { container } = renderPanel();
        const photos = screen.getByRole("radiogroup", { name: "Photography" });
        expect(within(photos).getByRole("radio", { name: "Smiling Maned Wolf" })).toBeChecked();
        expect(screen.getByRole("button", { name: "Wallpaper: Smiling Maned Wolf" })).toBeInTheDocument();
        const stills = Array.from(container.querySelectorAll<HTMLImageElement>("img.mx_GuaWallpaper_still"));
        expect(stills.map((img) => img.getAttribute("src"))).toContain("smiling-still.webp");
        expect(stills.map((img) => img.getAttribute("src"))).toContain("smiling-thumbnail.webp");
    });

    it.each(LANGUAGES)(
        "credits it exactly as its licence words it in $language, but not on its tile",
        async ({ language, strings }) => {
            await setLanguage(language);
            setRoomTheme({
                v: 1,
                kind: "art",
                art: "photo-maned-wolf-smiling",
                bubble: "blue",
                bubble_dark: "purple",
                fallback_preset: "mint",
            });
            renderPanel();
            const name = chatTheme(strings, "art|photo_maned_wolf_smiling");
            const licence = chatTheme(strings, "photo_licence_all_rights_reserved");
            const tile = screen.getByRole("radio", { name });
            expect(tile.closest(".mx_GuaThemeTile_photo")!.textContent).toBe(name);

            const credit = screen.getByRole("button", { name: `${CREDIT} · ${licence}` });
            fireEvent.click(credit);
            const rows = screen.getAllByRole("listitem");
            const row = rows.find((item) => item.textContent?.startsWith(name))!;
            expect(within(row).getByText(CREDIT)).toBeInTheDocument();
            // Every other photo keeps the translated credit.
            const other = chatTheme(strings, "photo_credit").replace("%(author)s", "Thyrome");
            expect(rows.some((item) => item.textContent?.includes(other))).toBe(true);
            expect(within(row).getByRole("link", { name: `${name}, ${licence}` })).toHaveAttribute(
                "href",
                "https://github.com/Gua-ra/gua-android/blob/develop/tools/wallpapers/licenses/LicenseRef-Gabriel-Bonfa-Photo.txt",
            );
        },
    );
});
