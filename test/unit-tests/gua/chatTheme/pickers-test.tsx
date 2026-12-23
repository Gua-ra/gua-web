/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";

import { ChatBubblePicker } from "../../../../src/gua/chatTheme/ui/ChatBubblePicker";
import { ChatWallpaperPicker } from "../../../../src/gua/chatTheme/ui/ChatWallpaperPicker";
import * as preparePhotoModule from "../../../../src/gua/chatTheme/ui/photo/preparePhoto";
import { type ThemeScreenMode } from "../../../../src/gua/chatTheme/model/screenModel";
import { useThemeScreen } from "../../../../src/gua/chatTheme/ui/useThemeScreen";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";

const ME = "@me:example.org";
/** Sent themes are held per room until their echo, so every test gets its own room. */
let roomCount = 0;

describe("theme pickers", () => {
    let client: MatrixClient;
    let room: Room;
    let onSaved: jest.Mock;
    let onBack: jest.Mock;
    let defaultTheme: MatrixEvent | undefined;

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

    function setDefaultTheme(content: Record<string, unknown>): void {
        defaultTheme = new MatrixEvent({ type: "global.gua.chat_theme", content });
    }

    function Bubbles({ mode = "chat" }: { mode?: ThemeScreenMode }): React.JSX.Element {
        return <ChatBubblePicker screen={useThemeScreen(mode, room)} onBack={onBack} onSaved={onSaved} />;
    }

    function Wallpapers({ mode = "chat" }: { mode?: ThemeScreenMode }): React.JSX.Element {
        return (
            <ChatWallpaperPicker
                screen={useThemeScreen(mode, room)}
                onBack={onBack}
                onSaved={onSaved}
                onPhoto={jest.fn()}
            />
        );
    }

    const futureArt = {
        v: 1,
        kind: "art",
        art: "future-artwork",
        fallback_preset: "night",
        bubble: "blue",
    };

    const glassDrops = {
        v: 1,
        kind: "art",
        art: "glass-drops",
        bubble: "purple",
        bubble_dark: "pink",
        fallback_preset: "blush",
    };

    const lencoisLagoon = {
        v: 1,
        kind: "art",
        art: "photo-lencois-lagoon",
        bubble: "teal",
        bubble_dark: "purple",
        fallback_preset: "sky",
    };

    const retiredDunes = {
        v: 1,
        kind: "art",
        art: "photo-lencois-dunes",
        bubble: "blue",
        bubble_dark: "purple",
        fallback_preset: "graphite",
    };

    beforeEach(() => {
        client = stubClient();
        room = new Room(`!room${++roomCount}:example.org`, client, ME);
        onSaved = jest.fn();
        onBack = jest.fn();
        defaultTheme = undefined;
        jest.spyOn(client, "getAccountData").mockImplementation((type) =>
            type === "global.gua.chat_theme" ? defaultTheme : undefined,
        );
        jest.spyOn(client, "setAccountData").mockResolvedValue({});
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$sent" });
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
    });

    afterEach(() => {
        cleanup();
        document.body.classList.remove("cpd-theme-dark");
        jest.restoreAllMocks();
    });

    const sent = (): string => JSON.stringify(jest.mocked(client.sendStateEvent).mock.calls[0][2]);

    it("picks one bubble for both appearances and keeps the wallpaper", async () => {
        setRoomTheme(glassDrops);
        render(<Bubbles />, withClientContextRenderOptions(client));
        expect(screen.getByRole("radio", { name: "Purple bubble" })).toBeChecked();
        fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe('{"art":"glass-drops","bubble":"green","fallback_preset":"blush","kind":"art","v":1}');
    });

    it("sends nothing for the bubble it starts from", () => {
        setRoomTheme(glassDrops);
        render(<Bubbles />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Purple bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        expect(client.sendStateEvent).not.toHaveBeenCalled();
    });

    it("checks the bubble dark appearance shows, and lets it pick the light one alone", async () => {
        document.body.classList.add("cpd-theme-dark");
        setRoomTheme(glassDrops);
        render(<Bubbles />, withClientContextRenderOptions(client));
        expect(screen.getByRole("radio", { name: "Pink bubble" })).toBeChecked();
        expect(screen.getByRole("radio", { name: "Purple bubble" })).not.toBeChecked();

        fireEvent.click(screen.getByRole("radio", { name: "Purple bubble" }));
        expect(screen.getByRole("radio", { name: "Purple bubble" })).toBeChecked();
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe('{"art":"glass-drops","bubble":"purple","fallback_preset":"blush","kind":"art","v":1}');
    });

    it("keeps the pair when dark appearance picks the bubble it already shows", () => {
        document.body.classList.add("cpd-theme-dark");
        setRoomTheme(glassDrops);
        render(<Bubbles />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Pink bubble" }));
        expect(screen.getByRole("button", { name: "Set" })).toHaveAttribute("aria-disabled", "true");
    });

    it("keeps the bubble pair when a wallpaper is picked", async () => {
        setRoomTheme(glassDrops);
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
        expect(screen.getByRole("radio", { name: "Glass Drops, Live, Current" })).not.toBeChecked();
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe(
            '{"art":"guara","bubble":"purple","bubble_dark":"pink","fallback_preset":"mint","kind":"art","v":1}',
        );
    });

    it("removes the theme when no wallpaper is left with the standard bubble", async () => {
        setRoomTheme({ v: 1, kind: "preset", preset: "sky" });
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "No wallpaper" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe("{}");
    });

    it("shows a refused save under its buttons and stays open", async () => {
        jest.spyOn(client, "sendStateEvent").mockRejectedValue(new Error("forbidden"));
        setRoomTheme({ v: 1, kind: "preset", preset: "sky" });
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t change the background. Try again.");
        expect(onSaved).not.toHaveBeenCalled();
    });

    it("reads a photo by its name alone, and sends it as art", async () => {
        setRoomTheme(lencoisLagoon);
        render(<Wallpapers />, withClientContextRenderOptions(client));
        expect(screen.getByRole("radio", { name: "Lençóis Maranhenses" })).toBeChecked();
        fireEvent.click(screen.getByRole("radio", { name: "Ipê at Sunset" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe(
            '{"art":"photo-ipe","bubble":"teal","bubble_dark":"purple","fallback_preset":"graphite","kind":"art","v":1}',
        );
    });

    it("checks the photo that replaced a retired one, where picking it again is no change", () => {
        setRoomTheme(retiredDunes);
        render(<Wallpapers />, withClientContextRenderOptions(client));
        const tile = screen.getByRole("radio", { name: "Lençóis Maranhenses" });
        expect(tile).toBeChecked();
        fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
        expect(screen.getByRole("button", { name: "Set" })).not.toHaveAttribute("aria-disabled", "true");
        fireEvent.click(screen.getByRole("radio", { name: /^Lençóis Maranhenses/ }));
        expect(tile).toBeChecked();
        expect(screen.getByRole("button", { name: "Set" })).toHaveAttribute("aria-disabled", "true");
    });

    it("keeps a retired artwork id on the wire when the bubble changes", async () => {
        setRoomTheme(retiredDunes);
        render(<Bubbles />, withClientContextRenderOptions(client));
        expect(screen.getByRole("group", { name: "Background preview: Lençóis Maranhenses" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe(
            '{"art":"photo-lencois-dunes","bubble":"green","fallback_preset":"graphite","kind":"art","v":1}',
        );
    });

    it("opens the photo credits from the preview and the Photography heading, keeping the picked photo", () => {
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Lone Canoe" }));
        const credit = screen.getByRole("button", { name: "Photo: Braxton Stuntz · CC0 1.0" });
        fireEvent.click(credit);
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(credit).toHaveFocus();
        expect(screen.getByRole("radio", { name: "Lone Canoe" })).toBeChecked();

        fireEvent.click(screen.getByRole("button", { name: "Photo credits" }));
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
        expect(onBack).not.toHaveBeenCalled();
    });

    it("shows the credit of a photo wallpaper in the bubble picker", () => {
        setRoomTheme(lencoisLagoon);
        render(<Bubbles />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("button", { name: "Photo: Gerda Arendt · CC0 1.0" }));
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
    });

    it("lets every live tile move", () => {
        const { container } = render(<Wallpapers />, withClientContextRenderOptions(client));
        expect(container.querySelectorAll(".mx_GuaWallpaper_liveFrame")).toHaveLength(
            screen.getAllByRole("radio", { name: /, Live$/ }).length,
        );
    });

    it("names each gallery section from its heading, as one choice", () => {
        render(<Wallpapers />, withClientContextRenderOptions(client));
        const live = screen.getByRole("radiogroup", { name: "Live" });
        expect(live).toHaveAttribute("aria-labelledby", screen.getByRole("heading", { name: "Live" }).id);
        const names = new Set(screen.getAllByRole("radio").map((radio) => radio.getAttribute("name")));
        expect(names.size).toBe(1);
    });

    it("keeps an artwork this build does not know when the bubble changes", async () => {
        setRoomTheme(futureArt);
        render(<Bubbles />, withClientContextRenderOptions(client));
        expect(screen.getByRole("radio", { name: "Blue bubble" })).toBeChecked();
        fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe('{"art":"future-artwork","bubble":"green","fallback_preset":"night","kind":"art","v":1}');
    });

    it("keeps an artwork this build does not know when the default's bubble changes", async () => {
        setDefaultTheme(futureArt);
        render(<Bubbles mode="default" />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
            '{"art":"future-artwork","bubble":"green","fallback_preset":"night","kind":"art","v":1}',
        );
        expect(client.sendStateEvent).not.toHaveBeenCalled();
    });

    it("lets a wallpaper that looks the same replace content this build cannot read in full", async () => {
        setRoomTheme(futureArt);
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Night" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe('{"bubble":"blue","kind":"preset","preset":"night","v":1}');
    });

    it("keeps the bubble the default's photo does not take with it in a chat without a theme", async () => {
        setDefaultTheme({
            v: 1,
            kind: "photo",
            photo: { url: "mxc://gua.global/photo", mimetype: "image/jpeg", w: 1200, h: 1600, size: 1000 },
            bubble: "teal",
        });
        render(<Wallpapers />, withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(sent()).toBe('{"art":"guara","bubble":"teal","fallback_preset":"mint","kind":"art","v":1}');
    });

    describe("start where the write starts", () => {
        const skyPurple = { v: 1, kind: "preset", preset: "sky", bubble: "purple" };
        const outgoingSample = (container: HTMLElement): HTMLElement =>
            container.querySelector<HTMLElement>(".mx_GuaThemePreview_outgoing")!;

        it("in a chat whose own content shows as no theme, not in the default it shows", async () => {
            setDefaultTheme(skyPurple);
            setRoomTheme({ v: 1, kind: "hologram" });
            render(<Bubbles />, withClientContextRenderOptions(client));
            expect(screen.getByRole("radio", { name: "Standard bubble" })).toBeChecked();
            fireEvent.click(screen.getByRole("radio", { name: "Purple bubble" }));
            expect(screen.getByRole("group", { name: "Background preview: Purple" })).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(sent()).toBe('{"bubble":"purple","kind":"hologram","v":1}');
        });

        it("with no bubble of the default's when a wallpaper replaces such content", async () => {
            setDefaultTheme(skyPurple);
            setRoomTheme({ v: 1, kind: "hologram" });
            const { container } = render(<Wallpapers />, withClientContextRenderOptions(client));
            fireEvent.click(screen.getByRole("radio", { name: "Mint" }));
            expect(outgoingSample(container).style.backgroundColor).toBe("");
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(sent()).toBe('{"kind":"preset","preset":"mint","v":1}');
        });

        it("without a default photo this build cannot show", async () => {
            setDefaultTheme({ v: 2, kind: "photo", photo: { url: "mxc://gua.global/photo" }, fallback_preset: "sky" });
            render(<Bubbles />, withClientContextRenderOptions(client));
            fireEvent.click(screen.getByRole("radio", { name: "Green bubble" }));
            expect(screen.getByRole("group", { name: "Background preview: Green" })).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(sent()).toBe('{"bubble":"green","kind":"none","v":1}');
        });
    });

    it("puts No wallpaper directly under Choose a photo in its card, below Cancel and Set", () => {
        const { container } = render(<Wallpapers />, withClientContextRenderOptions(client));
        const card = container.querySelector<HTMLElement>(".mx_GuaThemePanel_card")!;
        expect(within(card).getAllByRole("radio")).toEqual([screen.getByRole("radio", { name: "No wallpaper" })]);
        const controls = Array.from(container.querySelectorAll("button, input[type='radio']"));
        const choosePhoto = screen.getByRole("button", { name: "Choose a photo" });
        const row = controls.indexOf(choosePhoto);
        expect(controls.slice(row - 2, row + 2)).toEqual([
            screen.getByRole("button", { name: "Cancel" }),
            screen.getByRole("button", { name: "Set" }),
            choosePhoto,
            screen.getByRole("radio", { name: "No wallpaper" }),
        ]);
    });

    it("says whether a photo is shared, and checks the server's limit only for a chat", async () => {
        const prepare = jest.spyOn(preparePhotoModule, "preparePhoto").mockRejectedValue(new Error("not an image"));
        jest.spyOn(client, "getMediaConfig").mockResolvedValue({ "m.upload.size": 5000 });
        const file = new File([new Uint8Array(10)], "photo.jpg", { type: "image/jpeg" });

        const chat = render(<Wallpapers />, withClientContextRenderOptions(client));
        expect(screen.getByRole("button", { name: "Choose a photo" })).toHaveAccessibleDescription(
            "Share a wallpaper with everyone in this chat.",
        );
        fireEvent.change(chat.container.querySelector("input[type='file']")!, { target: { files: [file] } });
        await waitFor(() => expect(prepare).toHaveBeenCalledWith(file, 5000));
        chat.unmount();

        const personal = render(<Wallpapers mode="default" />, withClientContextRenderOptions(client));
        expect(screen.getByRole("button", { name: "Choose a photo" })).toHaveAccessibleDescription(
            "This wallpaper is only visible on this device.",
        );
        fireEvent.change(personal.container.querySelector("input[type='file']")!, { target: { files: [file] } });
        await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
        expect(prepare).toHaveBeenLastCalledWith(file, undefined);
        expect(client.getMediaConfig).toHaveBeenCalledTimes(1);
    });

    it("marks No wallpaper like a tile while it is picked or saved", () => {
        render(<Wallpapers />, withClientContextRenderOptions(client));
        const row = screen.getByRole("radio", { name: "No wallpaper" });
        expect(row).toBeChecked();
        expect(row.closest("label")!.querySelector(".mx_GuaThemeTile_check")).not.toBeNull();
        fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
        expect(row).not.toBeChecked();
        expect(row).toHaveAccessibleName("No wallpaper, Current");
        expect(row.closest("label")!.querySelector(".mx_GuaThemeTile_check")).toBeNull();
        fireEvent.click(row);
        expect(row).toBeChecked();
        expect(screen.getByRole("button", { name: "Set" })).toHaveAttribute("aria-disabled", "true");
    });

    it.each([
        ["bubble picker", "Green bubble", () => <Bubbles />],
        ["wallpaper picker", "Guará", () => <Wallpapers />],
    ])("cannot be left from the %s with Cancel or Back while it saves", async (_, option, picker) => {
        const refuse = jest.fn();
        jest.spyOn(client, "sendStateEvent").mockReturnValue(
            new Promise((_, reject) => refuse.mockImplementation(reject)),
        );
        render(picker(), withClientContextRenderOptions(client));
        fireEvent.click(screen.getByRole("radio", { name: option }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        const leave = [screen.getByRole("button", { name: "Cancel" }), screen.getByRole("button", { name: "Back" })];
        for (const button of leave) {
            expect(button).toHaveAttribute("aria-disabled", "true");
            fireEvent.click(button);
        }
        expect(onBack).not.toHaveBeenCalled();

        refuse(new Error("forbidden"));
        expect(await screen.findByRole("alert")).toBeInTheDocument();
        for (const button of leave) fireEvent.click(button);
        expect(onBack).toHaveBeenCalledTimes(2);
    });

    it("goes back with Back and Cancel, and focuses Back when it opens", () => {
        render(<Bubbles />, withClientContextRenderOptions(client));
        expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(onBack).toHaveBeenCalledTimes(2);
    });
});
