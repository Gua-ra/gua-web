/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";

import { ChatThemePanel } from "../../../../src/gua/chatTheme/ui/ChatThemePanel";
import { Layout } from "../../../../src/settings/enums/Layout";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";
import { overrideSettings } from "./overrideSettings";

const ME = "@me:example.org";
const SMILING = {
    v: 1,
    kind: "art",
    art: "photo-maned-wolf-smiling",
    bubble: "blue",
    bubble_dark: "purple",
    fallback_preset: "mint",
};
/** Sent themes are held per room until their echo, so every test gets its own room. */
let roomCount = 0;

/** Without the private store, as in every build but Gua's official ones. */
describe("Smiling Maned Wolf in a build without the licensed asset store", () => {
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

    beforeEach(() => {
        client = stubClient();
        room = new Room(`!restricted${++roomCount}:example.org`, client, ME);
        jest.spyOn(client, "getAccountData").mockReturnValue(undefined);
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$sent" });
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
        overrideSettings(() => ({ layout: Layout.Bubble }));
    });

    afterEach(() => {
        cleanup();
        jest.restoreAllMocks();
    });

    const renderPanel = () =>
        render(<ChatThemePanel mode="chat" room={room} />, withClientContextRenderOptions(client));

    /** Draws Mint, the fallback, and no still. */
    const expectMint = (element: HTMLElement): void => {
        expect(element.querySelector(".mx_GuaWallpaper_layer")).not.toBeNull();
        expect(element.querySelector("img.mx_GuaWallpaper_still")).toBeNull();
    };

    it("offers no tile and no credit for it, in the gallery, the wallpaper picker or the credits", () => {
        renderPanel();
        const photos = screen.getByRole("radiogroup", { name: "Photos" });
        const standing = "Maned Wolf, Photo: Gil Myers, Smithsonian's National Zoo";
        expect(within(photos).getByRole("radio", { name: standing })).toBeInTheDocument();
        expect(screen.queryAllByRole("radio", { name: /Smiling Maned Wolf/ })).toHaveLength(0);
        expect(document.body).not.toHaveTextContent("Gabriel Bonfa");

        fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
        expect(screen.getAllByRole("radio", { name: /^Maned Wolf/ }).length).toBeGreaterThan(0);
        expect(screen.queryAllByRole("radio", { name: /Smiling Maned Wolf/ })).toHaveLength(0);

        fireEvent.click(screen.getAllByRole("button", { name: "Photo credits" })[0]);
        const credits = screen.getAllByRole("listitem");
        expect(credits.some((row) => row.textContent?.startsWith("Maned Wolf"))).toBe(true);
        expect(credits.filter((row) => row.textContent?.includes("Smiling Maned Wolf"))).toHaveLength(0);
        expect(document.body).not.toHaveTextContent("Gabriel Bonfa");
    });

    it("names a chat themed with it after its fallback, shows no credit and loads no still", () => {
        setRoomTheme(SMILING);
        renderPanel();
        expectMint(screen.getByRole("button", { name: "Wallpaper: Mint" }));
        expectMint(screen.getByRole("group", { name: "Background preview: Mint" }));
        expect(screen.queryByRole("button", { name: /Gabriel Bonfa/ })).toBeNull();
        expect(document.body).not.toHaveTextContent("Smiling Maned Wolf");
        expect(document.body).not.toHaveTextContent("Gabriel Bonfa");

        fireEvent.click(screen.getByRole("button", { name: "Wallpaper: Mint" }));
        expectMint(screen.getByRole("group", { name: "Background preview: Mint" }));
        expect(screen.queryByRole("radio", { checked: true })).toBeNull();
        expect(document.body).not.toHaveTextContent("Gabriel Bonfa");
    });

    it("keeps the artwork on the wire when the bubble changes", async () => {
        setRoomTheme(SMILING);
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: /^Chat bubble/ }));
        fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(client.sendStateEvent).toHaveBeenCalled());
        expect(JSON.stringify(jest.mocked(client.sendStateEvent).mock.calls[0][2])).toBe(
            '{"art":"photo-maned-wolf-smiling","bubble":"green","fallback_preset":"mint","kind":"art","v":1}',
        );
    });
});
