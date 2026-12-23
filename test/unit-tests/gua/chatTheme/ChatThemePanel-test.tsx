/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";

import { ChatThemePanel } from "../../../../src/gua/chatTheme/ui/ChatThemePanel";
import * as preparePhotoModule from "../../../../src/gua/chatTheme/ui/photo/preparePhoto";
import Modal from "../../../../src/Modal";
import SettingsStore from "../../../../src/settings/SettingsStore";
import { Layout } from "../../../../src/settings/enums/Layout";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";
import { overrideSettings } from "./overrideSettings";

const ME = "@me:example.org";
/** Sent themes are held per room until their echo, so every test gets its own room. */
let roomCount = 0;

describe("ChatThemePanel", () => {
    let client: MatrixClient;
    let room: Room;
    let defaultTheme: MatrixEvent | undefined;
    let layout: Layout;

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
        room = new Room(`!room${++roomCount}:example.org`, client, ME);
        defaultTheme = undefined;
        layout = Layout.Bubble;
        jest.spyOn(client, "getAccountData").mockImplementation((type) =>
            type === "global.gua.chat_theme" ? defaultTheme : undefined,
        );
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$sent" });
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
        overrideSettings(() => ({ layout }));
        jest.spyOn(Modal, "createDialog");
    });

    afterEach(() => {
        cleanup();
        document.body.classList.remove("cpd-theme-dark");
        jest.restoreAllMocks();
    });

    const renderPanel = (mode: "chat" | "default" = "chat") =>
        render(
            <ChatThemePanel mode={mode} room={mode === "chat" ? room : undefined} />,
            withClientContextRenderOptions(client),
        );

    it("starts the gallery with the Default tile, selected for a chat without a theme", () => {
        renderPanel();
        const featured = screen.getByRole("radiogroup", { name: "Featured" });
        const [first] = Array.from(featured.querySelectorAll("input[type='radio']"));
        expect(first).toHaveAccessibleName("Default");
        expect(first).toBeChecked();
        expect(screen.getByText("Everyone in the chat sees this theme.")).toBeInTheDocument();
    });

    it("has one card with the two buttons and Choose a photo, which a previewed tile replaces", () => {
        const { container } = renderPanel();
        const card = container.querySelector<HTMLElement>(".mx_GuaThemePanel_card")!;
        const buttons = within(card).getAllByRole("button");
        expect(buttons).toHaveLength(3);
        expect(buttons[0]).toHaveAccessibleName("Chat bubbles: Standard");
        expect(buttons[1]).toHaveAccessibleName("Wallpaper: No wallpaper");
        expect(buttons[2]).toHaveAccessibleName("Choose a photo");
        expect(buttons[2]).toHaveAccessibleDescription("Share a wallpaper with everyone in this chat.");

        fireEvent.click(screen.getAllByRole("radio", { name: "Guará" })[0]);
        expect(card).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Choose a photo" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(screen.getByRole("button", { name: "Choose a photo" })).toBeInTheDocument();
    });

    describe("a photo chosen", () => {
        let photo: preparePhotoModule.PreparedPhoto;
        const file = new File([new Uint8Array(10)], "photo.jpg", { type: "image/jpeg" });

        const choose = (container: HTMLElement): void => {
            fireEvent.change(container.querySelector("input[type='file']")!, { target: { files: [file] } });
        };

        beforeEach(() => {
            jest.spyOn(CanvasRenderingContext2D.prototype, "drawImage").mockImplementation(() => {});
            const bitmap = { width: 1200, height: 1600, close: jest.fn() } as unknown as ImageBitmap;
            photo = { blob: new Blob(), width: 1200, height: 1600, blurhash: "", bitmap };
        });

        it("on this screen opens the editor, and going back returns here", async () => {
            jest.spyOn(preparePhotoModule, "preparePhoto").mockResolvedValue(photo);
            const openPicker = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
            const { container } = renderPanel();
            fireEvent.click(screen.getByRole("button", { name: "Choose a photo" }));
            expect(openPicker).toHaveBeenCalledTimes(1);
            choose(container);
            expect(await screen.findByRole("slider", { name: "Dim in dark mode" })).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Back" }));
            expect(screen.getByRole("radiogroup", { name: "Featured" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Choose a photo" })).toHaveFocus();
        });

        it("in the wallpaper picker opens the editor, and Cancel returns to the picker", async () => {
            jest.spyOn(preparePhotoModule, "preparePhoto").mockResolvedValue(photo);
            const { container } = renderPanel();
            fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
            choose(container);
            await screen.findByRole("slider", { name: "Dim in dark mode" });
            fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
            expect(screen.getByRole("radio", { name: "No wallpaper" })).toBeInTheDocument();
        });

        it("says on this screen why it cannot be used", async () => {
            const prepare = jest
                .spyOn(preparePhotoModule, "preparePhoto")
                .mockRejectedValueOnce(new preparePhotoModule.PhotoTooLargeError());
            const { container } = renderPanel();
            choose(container);
            expect(await screen.findByRole("alert")).toHaveTextContent("This photo is too large. Choose another one.");

            prepare.mockRejectedValueOnce(new Error("not an image"));
            choose(container);
            await waitFor(() =>
                expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t change the background. Try again."),
            );
            fireEvent.click(screen.getAllByRole("radio", { name: "Guará" })[0]);
            expect(screen.queryByRole("alert")).toBeNull();
        });

        describe("does not open the editor over what the user did while it was prepared", () => {
            let finish: () => void;

            beforeEach(() => {
                jest.spyOn(preparePhotoModule, "preparePhoto").mockReturnValue(
                    new Promise((resolve) => (finish = () => resolve(photo))),
                );
            });

            async function startPreparing(container: HTMLElement): Promise<void> {
                choose(container);
                await waitFor(() => expect(preparePhotoModule.preparePhoto).toHaveBeenCalled());
                expect(screen.getByRole("button", { name: "Choose a photo" })).toHaveAttribute("aria-disabled", "true");
            }

            it("when that was to open a picker", async () => {
                await startPreparing(renderPanel().container);
                fireEvent.click(screen.getByRole("button", { name: /^Chat bubbles/ }));
                finish();
                await waitFor(() => expect(photo.bitmap.close).toHaveBeenCalled());
                expect(screen.getByRole("radio", { name: "Green bubble" })).toBeInTheDocument();
            });

            it("when that was to set another wallpaper", async () => {
                jest.spyOn(client, "sendStateEvent").mockReturnValue(new Promise(() => {}));
                const { container } = renderPanel();
                fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
                await startPreparing(container);
                fireEvent.click(screen.getByRole("radio", { name: "Guará" }));
                fireEvent.click(screen.getByRole("button", { name: "Set" }));
                finish();
                await waitFor(() => expect(photo.bitmap.close).toHaveBeenCalled());
                expect(screen.getByRole("radio", { name: "Guará" })).toBeChecked();
            });

            it.each(["theme screen", "wallpaper picker"])(
                "when that was to open the photo credits of the %s, which can choose a photo again",
                async (from) => {
                    const { container } = renderPanel();
                    if (from === "wallpaper picker")
                        fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
                    await startPreparing(container);
                    fireEvent.click(screen.getByRole("button", { name: "Photo credits" }));
                    finish();
                    await waitFor(() => expect(photo.bitmap.close).toHaveBeenCalled());
                    expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
                    fireEvent.click(screen.getByRole("button", { name: "Back" }));
                    const row = screen.getByRole("button", { name: "Choose a photo" });
                    await waitFor(() => expect(row).not.toHaveAttribute("aria-disabled", "true"));
                    choose(container);
                    expect(await screen.findByRole("slider", { name: "Dim in dark mode" })).toBeInTheDocument();
                },
            );
        });
    });

    it("previews a tile, sends the apps' bytes when it is set, and says so", async () => {
        renderPanel();
        fireEvent.click(screen.getAllByRole("radio", { name: "Glacier Lake, Live" })[0]);
        expect(screen.getAllByRole("radio", { name: "Glacier Lake, Live" })[0]).toBeChecked();
        expect(screen.getByRole("radio", { name: "Default, Current" })).not.toBeChecked();
        expect(screen.getByRole("status")).toHaveTextContent(
            "Previewing Glacier Lake, Live. Select “Set theme” to keep it.",
        );

        fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
        await waitFor(() =>
            expect(client.sendStateEvent).toHaveBeenCalledWith(
                room.roomId,
                "global.gua.room.background",
                expect.anything(),
                "",
            ),
        );
        expect(JSON.stringify(jest.mocked(client.sendStateEvent).mock.calls[0][2])).toBe(
            '{"art":"glacier-lake","bubble":"teal","fallback_preset":"ocean","kind":"art","v":1}',
        );
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Theme set"));
        expect(screen.getAllByRole("radio", { name: "Glacier Lake, Live" })[0]).toHaveFocus();
    });

    it("checks a theme shown in two sections only once", () => {
        renderPanel();
        fireEvent.click(screen.getAllByRole("radio", { name: "Glacier Lake, Live" })[1]);
        const [featured, live] = screen.getAllByRole("radio", { name: "Glacier Lake, Live" });
        expect(featured).toBeChecked();
        expect(live).not.toBeChecked();
        expect(live.closest("label")).toHaveClass("mx_GuaThemeTile_selected");
    });

    it("lets every live tile move, the Default tile of a live default too, but no round button", () => {
        defaultTheme = new MatrixEvent({
            type: "global.gua.chat_theme",
            content: { v: 1, kind: "art", art: "silk", bubble: "teal", fallback_preset: "mint" },
        });
        const { container } = renderPanel();
        const moving = Array.from(container.querySelectorAll(".mx_GuaWallpaper_liveFrame"), (frame) =>
            frame.closest("label")?.querySelector("input")?.getAttribute("aria-label"),
        );
        const labels = screen.getAllByRole("radio").map((radio) => radio.getAttribute("aria-label")!);
        expect(moving).toEqual(labels.filter((label) => label.endsWith(", Live")));
        expect(moving[0]).toBe("Default, Live");
    });

    it("names the photo of a default under the Default tile and in its label", () => {
        const setDefault = (art: string): void => {
            const content = { v: 1, kind: "art", art, bubble: "blue", fallback_preset: "mint" };
            defaultTheme = new MatrixEvent({ type: "global.gua.chat_theme", content });
        };
        setDefault("photo-peyto-lake");
        const { unmount } = renderPanel();
        const tile = screen.getByRole("radio", { name: "Default, Peyto Lake" });
        expect(tile.closest(".mx_GuaThemeTile_photo")!.querySelector(".mx_GuaThemeTile_caption")).toHaveTextContent(
            /^Peyto Lake$/,
        );
        unmount();

        // Drawn as its fallback, which is no photo.
        setDefault("photo-maned-wolf-smiling");
        renderPanel();
        expect(screen.getByRole("radio", { name: "Default" }).closest(".mx_GuaThemeTile_photo")).toBeNull();
    });

    it("cannot set the current theme again", () => {
        setRoomTheme({ v: 1, kind: "art", art: "guara", bubble: "green", fallback_preset: "mint" });
        renderPanel();
        expect(screen.getAllByRole("radio", { name: "Guará" })[0]).toBeChecked();
        fireEvent.click(screen.getAllByRole("radio", { name: "Azulejo" })[0]);
        fireEvent.click(screen.getAllByRole("radio", { name: "Guará, Current" })[0]);
        const setTheme = screen.getByRole("button", { name: "Set theme" });
        expect(setTheme).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(setTheme);
        expect(client.sendStateEvent).not.toHaveBeenCalled();
    });

    it("opens the pickers in place, never as a dialog, and comes back to the button that opened them", () => {
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: /^Chat bubbles/ }));
        expect(screen.getByRole("heading", { name: "Chat bubbles" })).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: "Green bubble" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(screen.getByRole("button", { name: /^Chat bubbles/ })).toHaveFocus();

        fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
        expect(screen.getByRole("radio", { name: "No wallpaper" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(screen.getByRole("button", { name: /^Wallpaper/ })).toHaveFocus();
        expect(Modal.createDialog).not.toHaveBeenCalled();
    });

    it("announces a bubble saved from its picker", async () => {
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: /^Chat bubbles/ }));
        fireEvent.click(screen.getByRole("radio", { name: "Teal bubble" }));
        fireEvent.click(screen.getByRole("button", { name: "Set" }));
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Theme set"));
        expect(screen.getByRole("button", { name: "Chat bubbles: Teal" })).toHaveFocus();
    });

    it("removes the chat theme with the Default tile", async () => {
        setRoomTheme({ v: 1, kind: "preset", preset: "ocean", bubble: "blue" });
        renderPanel();
        fireEvent.click(screen.getByRole("radio", { name: "Default" }));
        fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
        await waitFor(() => expect(client.sendStateEvent).toHaveBeenCalled());
        expect(jest.mocked(client.sendStateEvent).mock.calls[0][2]).toEqual({});
    });

    it("disables everything without permission", () => {
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(false);
        renderPanel();
        expect(screen.getByText("Only admins and moderators can change it.")).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: "Default" })).toBeDisabled();
        expect(screen.getByRole("button", { name: /^Wallpaper/ })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Choose a photo" })).toBeDisabled();
    });

    it("names a photo tile without its credit, and previews it from the caption too", () => {
        const { container } = renderPanel();
        const photos = screen.getByRole("radiogroup", { name: "Photography" });
        expect(photos).not.toHaveTextContent("Photo:");
        const lencois = within(photos).getByRole("radio", { name: "Lençóis Maranhenses" });
        const caption = lencois.closest(".mx_GuaThemeTile_photo")!.querySelector(".mx_GuaThemeTile_caption")!;
        expect(caption).toHaveTextContent(/^Lençóis Maranhenses$/);
        expect(container.querySelectorAll(".mx_GuaThemeTile_caption")).toHaveLength(
            within(photos).getAllByRole("radio").length,
        );
        fireEvent.click(caption);
        expect(lencois).toBeChecked();
        expect(screen.getByRole("status")).toHaveTextContent("Previewing Lençóis Maranhenses. Select");
    });

    it("shows a retired artwork as the one that replaced it, selecting its tile only with the same bubbles", () => {
        const dunes = { v: 1, kind: "art", art: "photo-lencois-dunes", fallback_preset: "graphite" };
        const tile = () => screen.getByRole("radio", { name: /^Lençóis Maranhenses/ });

        setRoomTheme({ ...dunes, bubble: "teal", bubble_dark: "purple" });
        const { unmount } = renderPanel();
        expect(screen.getByRole("button", { name: "Wallpaper: Lençóis Maranhenses" })).toBeInTheDocument();
        expect(tile()).toBeChecked();
        fireEvent.click(screen.getAllByRole("radio", { name: "Guará" })[0]);
        fireEvent.click(tile());
        expect(screen.getByRole("button", { name: "Set theme" })).toHaveAttribute("aria-disabled", "true");
        unmount();

        setRoomTheme({ ...dunes, bubble: "blue", bubble_dark: "purple" });
        renderPanel();
        expect(screen.getByRole("button", { name: "Wallpaper: Lençóis Maranhenses" })).toBeInTheDocument();
        expect(tile()).not.toBeChecked();
    });

    it("opens the photo credits from the Photography heading and comes back to it", () => {
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: "Photo credits" }));
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
        expect(screen.queryByRole("radiogroup")).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(screen.queryByRole("heading", { name: "Photo credits" })).toBeNull();
        expect(screen.getByRole("button", { name: "Photo credits" })).toHaveFocus();
    });

    it("shows a previewed photo's credit and licence, which open the credits and keep the preview", () => {
        renderPanel();
        fireEvent.click(screen.getByRole("radio", { name: "Peyto Lake" }));
        const credit = screen.getByRole("button", { name: "Photo: Ezra Jeffrey-Comeau · CC0 1.0" });
        fireEvent.click(credit);
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(credit).toHaveFocus();
        expect(screen.getByRole("radio", { name: "Peyto Lake" })).toBeChecked();
        expect(screen.getByRole("button", { name: "Set theme" })).toBeInTheDocument();
    });

    it("shows no credit line while the theme is not a photo", () => {
        setRoomTheme({ v: 1, kind: "art", art: "guara", bubble: "green", fallback_preset: "mint" });
        renderPanel();
        expect(screen.queryByRole("button", { name: /^Photo:/ })).toBeNull();
        fireEvent.click(screen.getAllByRole("radio", { name: "Glacier Lake, Live" })[0]);
        expect(screen.queryByRole("button", { name: /^Photo:/ })).toBeNull();
    });

    it("lets a member who cannot change a photo theme reach its credits, and nothing else", () => {
        jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(false);
        setRoomTheme({
            v: 1,
            kind: "art",
            art: "photo-gruta-azul",
            bubble: "teal",
            bubble_dark: "blue",
            fallback_preset: "sky",
        });
        renderPanel();
        const tile = screen.getByRole("radio", { name: "Blue Grotto" });
        expect(tile).toBeChecked();
        expect(tile).toBeDisabled();
        expect(screen.getByRole("button", { name: /^Wallpaper/ })).toBeDisabled();

        const credit = screen.getByRole("button", { name: "Photo: Wilfredo Rodriguez (Wilfredor) · CC0 1.0" });
        expect(credit).not.toHaveAttribute("aria-disabled");
        fireEvent.click(credit);
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Back" }));

        const heading = screen.getByRole("button", { name: "Photo credits" });
        expect(heading).not.toHaveAttribute("aria-disabled");
        fireEvent.click(heading);
        expect(screen.getByRole("heading", { name: "Photo credits" })).toBeInTheDocument();
        expect(client.sendStateEvent).not.toHaveBeenCalled();
    });

    it("reports a refused send under the buttons, keeping the preview", async () => {
        jest.spyOn(client, "sendStateEvent").mockRejectedValue(new Error("forbidden"));
        renderPanel();
        fireEvent.click(screen.getAllByRole("radio", { name: "Azulejo" })[0]);
        fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t change the background. Try again.");
        expect(screen.getByRole("button", { name: "Set theme" })).toBeInTheDocument();
        expect(Modal.createDialog).not.toHaveBeenCalled();
    });

    it("needs no other layout in Modern", () => {
        layout = Layout.Group;
        renderPanel();
        expect(screen.queryByRole("button", { name: "Use message bubbles" })).toBeNull();
    });

    it("offers the message bubbles layout in IRC", () => {
        layout = Layout.IRC;
        const setValue = jest.spyOn(SettingsStore, "setValue").mockResolvedValue();
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: "Use message bubbles" }));
        expect(setValue).toHaveBeenCalledWith("layout", null, "device", Layout.Bubble);
    });

    it("sets the personal default from the Classic tile's screen", async () => {
        jest.spyOn(client, "setAccountData").mockResolvedValue({});
        renderPanel("default");
        expect(screen.getByRole("radio", { name: "Classic" })).toBeChecked();
        expect(
            screen.getByText("Choose a default theme for your chats. You can change it for any chat."),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Choose a photo" })).toHaveAccessibleDescription(
            "This wallpaper is only visible on this device.",
        );
        fireEvent.click(screen.getAllByRole("radio", { name: "Paper" })[0]);
        fireEvent.click(screen.getByRole("button", { name: "Set as default" }));
        await waitFor(() => expect(client.setAccountData).toHaveBeenCalled());
        expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
            '{"art":"paper","bubble":"green","fallback_preset":"sand","kind":"art","v":1}',
        );
    });

    it("says a default photo an earlier version uploaded stays on the server", () => {
        const photo = { url: "mxc://gua.global/old", mimetype: "image/jpeg", w: 1200, h: 1600, size: 1000 };
        defaultTheme = new MatrixEvent({ type: "global.gua.chat_theme", content: { v: 1, kind: "photo", photo } });
        const note = /^An earlier version uploaded this photo to your server/;

        const { unmount } = renderPanel("default");
        expect(screen.getByText(note)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Choose a photo" })).not.toHaveAccessibleDescription();
        expect(screen.queryByText("This wallpaper is only visible on this device.")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /^Wallpaper/ }));
        expect(screen.getByRole("button", { name: "Choose a photo" })).not.toHaveAccessibleDescription();
        expect(screen.queryByText("This wallpaper is only visible on this device.")).toBeNull();
        unmount();

        setRoomTheme({ v: 1, kind: "photo", photo });
        renderPanel("chat");
        expect(screen.queryByText(note)).toBeNull();
        expect(screen.getByText("Share a wallpaper with everyone in this chat.")).toBeInTheDocument();
    });

    it("lets the Default tile replace content this build cannot read in full, though it looks the same", async () => {
        setRoomTheme({ v: 2, kind: "preset", preset: "sky" });
        renderPanel();
        const first = screen.getByRole("radio", { name: "Default" });
        expect(first).not.toBeChecked();
        fireEvent.click(first);
        fireEvent.click(screen.getByRole("button", { name: "Set theme" }));
        await waitFor(() => expect(client.sendStateEvent).toHaveBeenCalled());
        expect(jest.mocked(client.sendStateEvent).mock.calls[0][2]).toEqual({});
    });
});
