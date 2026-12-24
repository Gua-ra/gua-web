/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room, RoomEvent } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";
import { mocked } from "jest-mock";
import userEvent from "@testing-library/user-event";

import MatrixClientContext from "../../../../src/contexts/MatrixClientContext";
import { ExpressionPanel } from "../../../../src/gua/expressions/ExpressionPanel";
import { type GifProvider } from "../../../../src/gua/expressions/gifs";
import { KLIPY_DESCRIPTION } from "../../../../src/gua/expressions/klipy";
import { rememberSeenGif, seenGifs } from "../../../../src/gua/expressions/seenGifs";
import { sendSeenGif } from "../../../../src/gua/expressions/senders";
import Modal from "../../../../src/Modal";
import { decryptFile } from "../../../../src/utils/DecryptFile";
import { clearAllModals, stubClient } from "../../../test-utils";

jest.mock("../../../../src/gua/expressions/senders", () => ({
    ...jest.requireActual("../../../../src/gua/expressions/senders"),
    sendSeenGif: jest.fn(),
}));
jest.mock("../../../../src/utils/DecryptFile", () => ({
    ...jest.requireActual("../../../../src/utils/DecryptFile"),
    decryptFile: jest.fn(),
}));
jest.mock("../../../../src/Keyboard", () => ({
    ...jest.requireActual("../../../../src/Keyboard"),
    IS_MAC: true,
}));

const ME = "@userId:matrix.org";

describe("From your chats", () => {
    let client: MatrixClient;
    let rooms: Map<string, Room>;
    let provider: GifProvider;
    let server: jest.Mock;
    let onFinished: jest.Mock;

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem("mx_gua_expressions_last_tab", "gif");
        client = stubClient();
        mocked(client.getAccountData).mockReturnValue(undefined);
        rooms = new Map(["Pets", "Work"].map((name) => [name, chat(name)]));
        client.getRoom = (roomId) => [...rooms.values()].find((room) => room.roomId === roomId) ?? null;
        server = jest.fn().mockRejectedValue(new Error("offline"));
        const http = { baseUrl: "https://matrix.gua.global", prefix: "/v3", onlyData: true, fetchFn: server };
        client.http = { opts: http } as unknown as MatrixClient["http"];
        provider = {
            description: { ...KLIPY_DESCRIPTION, attribution: { text: "Powered by KLIPY" } },
            search: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
            trending: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
            items: jest.fn(async () => []),
        };
        onFinished = jest.fn();
        mocked(sendSeenGif).mockReset().mockResolvedValue();
    });

    afterEach(async () => {
        await clearAllModals();
        jest.restoreAllMocks();
    });

    function chat(name: string): Room {
        const room = new Room(`!${name}:gua.global`, client, ME);
        room.name = name;
        room.updateMyMembership(KnownMembership.Join);
        return room;
    }

    /** Remembers a GIF, and unless `isLoaded` is false its message is in the timeline of its chat. */
    async function see(name: string, id: string, content: object = {}, isLoaded = true): Promise<MatrixEvent> {
        const room = rooms.get(name)!;
        const event = new MatrixEvent({
            type: "m.room.message",
            event_id: `$${id}`,
            room_id: room.roomId,
            sender: "@ana:gua.global",
            content: {
                msgtype: "m.image",
                body: `${id}.webp`,
                url: `mxc://gua.global/${id}`,
                info: { mimetype: "image/webp", is_animated: true },
                ...content,
            },
        });
        if (isLoaded) await room.addLiveEvents([event], { addToState: false });
        rememberSeenGif(ME, { roomId: room.roomId, eventId: `$${id}`, seenAt: 1, width: 200, height: 100 });
        return event;
    }

    async function open(): Promise<ReturnType<typeof render>> {
        const view = render(
            <MatrixClientContext.Provider value={client}>
                <ExpressionPanel
                    room={rooms.get("Work")!}
                    target={{ roomId: "!Work:gua.global" }}
                    addEmoji={jest.fn()}
                    onFinished={onFinished}
                    onCreateSticker={jest.fn()}
                    gifProviders={[provider]}
                />
            </MatrixClientContext.Provider>,
        );
        await act(async () => {});
        for (const ask of [provider.trending, provider.search, provider.items]) mocked(ask).mockClear();
        fireEvent.click(screen.getByRole("button", { name: "From your chats" }));
        await act(async () => {});
        return view;
    }

    const aspectRatio = (tile: HTMLElement): number => {
        const [width, height = 1] = tile.style.aspectRatio.split("/").map(Number);
        return width / height;
    };
    const tiles = (): HTMLElement[] => screen.queryAllByRole("button", { name: /^GIF from / });
    const pictures = (): string[] =>
        tiles().map((tile) => tile.querySelector("img")?.src.replace("http://this.is.a.url/gua.global/", "") ?? "");

    async function chooseOption(name: string): Promise<void> {
        await userEvent.click(screen.getByRole("button", { name: "Options" }));
        await userEvent.click(await screen.findByRole("menuitem", { name }));
    }

    it("shows each picture once, says which chat it is from, and asks no GIF service", async () => {
        await see("Pets", "cat");
        await see("Work", "party", { info: { size: 5000, w: 200, h: 100, is_animated: true } });
        await see("Work", "forwarded", { url: "mxc://gua.global/cat" });
        await see("Pets", "again", { info: { size: 5000, w: 200, h: 100, is_animated: true } });
        await open();

        expect(tiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["GIF from Pets", "GIF from Work"]);
        expect(pictures()).toEqual(["again", "cat"]);
        expect(screen.getByRole("button", { name: "From your chats" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.queryByText("Powered by KLIPY")).toBeNull();
        for (const ask of [provider.trending, provider.search, provider.items]) expect(ask).not.toHaveBeenCalled();
    });

    it("says what will show up while there is nothing", async () => {
        await open();
        expect(
            screen.getByText("GIFs you see in your chats will show up here. This stays on this device."),
        ).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Options" })).toBeNull();
    });

    it("loads more on scroll", async () => {
        for (let index = 0; index < 45; index++) await see("Pets", `${index}`);
        const { container } = await open();
        expect(tiles()).toHaveLength(20);
        fireEvent.scroll(container.querySelector(".mx_GuaGifsTab_results")!);
        await waitFor(() => expect(tiles()).toHaveLength(40));
    });

    it("offers to try again when the homeserver cannot be reached, and forgets nothing", async () => {
        const event = await see("Pets", "cat", {}, false);
        await open();
        expect(screen.getByText("Couldn't load GIFs")).toBeInTheDocument();
        expect(seenGifs(ME).gifs).toHaveLength(1);

        await rooms.get("Pets")!.addLiveEvents([event], { addToState: false });
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(tiles()).toHaveLength(1));
    });

    it("hides the GIFs of a chat from the menu of a tile, and shows them again", async () => {
        await see("Work", "party");
        for (let index = 0; index < 20; index++) await see("Pets", `${index}`);
        await open();
        fireEvent.contextMenu(tiles()[0]);
        fireEvent.click(await screen.findByRole("menuitem", { name: "Hide GIFs from this chat" }));

        // The next page takes the place of one with nothing left.
        await waitFor(() => expect(pictures()).toEqual(["party"]));
        expect(seenGifs(ME).hiddenChats).toEqual(["!Pets:gua.global"]);

        await userEvent.click(screen.getByRole("button", { name: "Options" }));
        const menu = await screen.findByRole("menu");
        expect(within(menu).getByText("1 chat hidden")).toBeInTheDocument();
        fireEvent.click(within(menu).getByRole("menuitem", { name: "Show them again" }));
        expect(seenGifs(ME).hiddenChats).toEqual([]);
        expect(pictures()).toEqual(["party"]);
    });

    it("opens the menu of a tile from the keyboard on a Mac, where browsers do not", async () => {
        await see("Pets", "cat");
        await open();
        fireEvent.keyDown(tiles()[0], { key: "F10", shiftKey: true });
        expect(await screen.findByRole("menuitem", { name: "Hide GIFs from this chat" })).toBeInTheDocument();
    });

    it("is cleared only after a confirmation, even when the panel has closed by then", async () => {
        await see("Pets", "cat");
        const { unmount } = await open();
        await chooseOption("Clear");
        let dialog = await screen.findByRole("dialog", { name: "Clear the GIFs from your chats?" });
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
        await act(async () => {});
        expect(tiles()).toHaveLength(1);

        await chooseOption("Clear");
        dialog = await screen.findByRole("dialog", { name: "Clear the GIFs from your chats?" });
        unmount();
        fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
        await waitFor(() => expect(seenGifs(ME).gifs).toEqual([]));
    });

    it("sends a GIF after a preview, then puts it first here and not in the recents of a service", async () => {
        const event = await see("Pets", "cat");
        await see("Work", "party");
        await open();
        fireEvent.click(tiles()[1]);
        expect(screen.queryByPlaceholderText("Add a caption")).toBeNull();
        expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
        fireEvent.click(screen.getByRole("button", { name: "Send" }));

        await waitFor(() => expect(onFinished).toHaveBeenCalled());
        expect(sendSeenGif).toHaveBeenCalledWith(client, { roomId: "!Work:gua.global" }, event);
        expect(seenGifs(ME).gifs.map(({ eventId }) => eventId)).toEqual(["$cat", "$party"]);
        expect(Object.keys(localStorage).filter((key) => key.includes("recent"))).toEqual([]);
    });

    it("sends nothing when the message was removed since the section was opened", async () => {
        const event = await see("Pets", "cat");
        await open();
        fireEvent.click(tiles()[0]);
        act(() => event.makeRedacted(new MatrixEvent({ type: "m.room.redaction" }), rooms.get("Pets")!));
        fireEvent.click(screen.getByRole("button", { name: "Send" }));

        expect(await screen.findByText("Couldn't send the GIF")).toBeInTheDocument();
        expect(sendSeenGif).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(tiles()).toEqual([]);
        expect(seenGifs(ME).gifs).toEqual([]);
    });

    it.each([true, false])(
        "drops a GIF deleted while the section is open, loaded in its chat: %s",
        async (isLoaded) => {
            const pets = rooms.get("Pets")!;
            const event = await see("Pets", "cat", {}, isLoaded);
            server.mockResolvedValue({
                ok: true,
                headers: new Headers({ "Content-Type": "application/json" }),
                json: async () => event.event,
            });
            client.getEventMapper = () => (json) => new MatrixEvent(json);
            await see("Work", "party");
            await open();
            expect(pictures()).toEqual(["party", "cat"]);

            const redaction = new MatrixEvent({ type: "m.room.redaction", room_id: pets.roomId, redacts: "$cat" });
            if (isLoaded) event.makeRedacted(redaction, pets);
            act(() => void client.emit(RoomEvent.Redaction, redaction, pets));
            expect(pictures()).toEqual(["party"]);
            expect(seenGifs(ME).gifs.map(({ eventId }) => eventId)).toEqual(["$party"]);
        },
    );

    it("keeps the tile of a GIF in proportion, whatever size its sender wrote", async () => {
        const room = rooms.get("Pets")!;
        const sizes = [
            [200, 100],
            [1, 1_000_000],
            [1_000_000, 1],
            [-5, 100],
        ];
        for (const [index, [width, height]] of sizes.entries()) {
            await see("Pets", `${index}`);
            rememberSeenGif(ME, { roomId: room.roomId, eventId: `$${index}`, seenAt: 1, width, height });
        }
        await open();
        const ratios = tiles().map((tile) => [tile.querySelector("img")!.src.slice(-1), aspectRatio(tile)]);
        expect(Object.fromEntries(ratios)).toEqual({ 0: 2, 1: 0.4, 2: 2.5, 3: 1 });
    });

    it("gives way to a search with the provider, and is back once that is cleared", async () => {
        await see("Pets", "cat");
        await open();
        const search = screen.getByPlaceholderText("Search KLIPY");
        search.focus();
        fireEvent.change(search, { target: { value: "dog" } });
        await waitFor(() => expect(provider.search).toHaveBeenCalledWith("dog", 1, expect.any(AbortSignal)));
        expect(tiles()).toEqual([]);

        fireEvent.change(search, { target: { value: "" } });
        await waitFor(() => expect(tiles()).toHaveLength(1));
        expect(screen.getByPlaceholderText("Search KLIPY")).toBe(search);
        expect(search).toHaveFocus();
        expect(provider.search).toHaveBeenCalledTimes(1);
    });

    it("decrypts the picture of an encrypted chat, and drops it when the panel closes", async () => {
        const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
        URL.createObjectURL = jest.fn(() => "blob:cat");
        URL.revokeObjectURL = jest.fn();
        try {
            const file = { url: "mxc://gua.global/secret" };
            mocked(decryptFile).mockResolvedValue(new Blob());
            await see("Pets", "cat", { url: undefined, file });
            const { unmount } = await open();
            expect(tiles()[0].querySelector("img")).toHaveAttribute("src", "blob:cat");
            expect(decryptFile).toHaveBeenCalledWith(file, expect.anything());
            unmount();
            expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:cat");
        } finally {
            [URL.createObjectURL, URL.revokeObjectURL] = [create, revoke];
        }
    });

    it("shows a still when GIFs should not move", async () => {
        const query = { matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() };
        jest.spyOn(window, "matchMedia").mockReturnValue(query as unknown as MediaQueryList);
        await see("Pets", "cat", { info: { is_animated: true, thumbnail_url: "mxc://gua.global/still" } });
        await open();
        expect(pictures()).toEqual(["still"]);
    });

    it("writes nothing to account data or the log, not even when something fails", async () => {
        const logs = (["trace", "debug", "info", "warn", "error"] as const).map((level) => jest.spyOn(logger, level));
        mocked(decryptFile).mockRejectedValue(new Error("mxc://gua.global/secret"));
        mocked(sendSeenGif).mockRejectedValue(new Error("mxc://gua.global/secret"));
        await see("Pets", "unreachable", {}, false);
        await see("Pets", "cat", { url: undefined, file: { url: "mxc://gua.global/secret" } });
        await open();
        fireEvent.click(tiles()[0]);
        fireEvent.click(screen.getByRole("button", { name: "Send" }));
        expect(await screen.findByText("Couldn't send the GIF")).toBeInTheDocument();
        expect(server).toHaveBeenCalled();

        const written = JSON.stringify(logs.flatMap((log) => log.mock.calls.map((call) => call.map(String))));
        expect(written).not.toMatch(/\$cat|\$unreachable|!Pets|secret/);
        expect(client.setAccountData).not.toHaveBeenCalled();
        expect(Modal.hasDialogs()).toBe(false);
    });
});
