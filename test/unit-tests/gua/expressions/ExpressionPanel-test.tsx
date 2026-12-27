/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX } from "react";
import { act, fireEvent, render, screen, waitFor } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { mocked } from "jest-mock";

import MatrixClientContext from "../../../../src/contexts/MatrixClientContext";
import { ExpressionPanel } from "../../../../src/gua/expressions/ExpressionPanel";
import { type GifItem, type GifProvider, type GifProviderDescription } from "../../../../src/gua/expressions/gifs";
import { KLIPY_DESCRIPTION } from "../../../../src/gua/expressions/klipy";
import { sendGif } from "../../../../src/gua/expressions/senders";
import { stubClient } from "../../../test-utils";

jest.mock("../../../../src/gua/expressions/senders", () => ({
    ...jest.requireActual("../../../../src/gua/expressions/senders"),
    sendGif: jest.fn(),
}));

const ME = "@userId:matrix.org";

function gif(id: string): GifItem {
    return {
        id,
        title: `GIF ${id}`,
        renditions: {
            sm: { animated: { url: `https://static.klipy.com/${id}.webp`, width: 200, height: 100, size: 1 } },
        },
    };
}

function provider(overrides: Partial<GifProvider> = {}): GifProvider {
    return {
        description: KLIPY_DESCRIPTION,
        search: jest.fn(async (query: string) => ({ items: [gif(`search-${query}`)], page: 1, hasNext: false })),
        trending: jest.fn(async () => ({ items: [gif("trending")], page: 1, hasNext: false })),
        items: jest.fn(async (ids: string[]) => ids.map(gif)),
        ...overrides,
    };
}

describe("ExpressionPanel", () => {
    let client: MatrixClient;
    let room: Room;
    let onFinished: jest.Mock;
    let onCreateSticker: jest.Mock;

    beforeEach(() => {
        localStorage.clear();
        client = stubClient();
        mocked(client.getAccountData).mockReturnValue(undefined);
        room = new Room("!room:gua.global", client, ME);
        onFinished = jest.fn();
        onCreateSticker = jest.fn();
    });

    function renderPanel(...gifProviders: GifProvider[]): ReturnType<typeof render> {
        return render(panel(gifProviders));
    }

    function panel(gifProviders: GifProvider[]): JSX.Element {
        return (
            <MatrixClientContext.Provider value={client}>
                <ExpressionPanel
                    room={room}
                    target={{ roomId: room.roomId }}
                    addEmoji={jest.fn()}
                    onFinished={onFinished}
                    onCreateSticker={onCreateSticker}
                    gifProviders={gifProviders}
                />
            </MatrixClientContext.Provider>
        );
    }

    it("opens on Stickers first, then on the last tab used", async () => {
        const { unmount } = renderPanel(provider());
        expect(screen.getByRole("tab", { name: "Stickers" })).toHaveAttribute("aria-selected", "true");
        fireEvent.click(screen.getByRole("tab", { name: "GIF" }));
        await screen.findByRole("button", { name: "GIF, GIF trending" });
        unmount();
        renderPanel(provider());
        expect(screen.getByRole("tab", { name: "GIF" })).toHaveAttribute("aria-selected", "true");
        await screen.findByRole("button", { name: "GIF, GIF trending" });
    });

    it("has no word chips", () => {
        renderPanel();
        for (const word of ["Hi", "Haha", "Love", "Sad", "Wow"]) {
            expect(screen.queryByRole("button", { name: word })).toBeNull();
        }
    });

    it("shows Create sticker in Recent even when empty", () => {
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: "Create sticker" }));
        expect(onCreateSticker).toHaveBeenCalled();
    });

    it("sends a recent sticker on click and closes", async () => {
        localStorage.setItem(
            `mx_gua_recent_stickers_${ME}`,
            JSON.stringify([
                { body: "Cat", info: { h: 128, w: 128, mimetype: "image/png", size: 1 }, url: "mxc://gua.global/cat" },
            ]),
        );
        renderPanel();
        fireEvent.click(screen.getByRole("button", { name: "Sticker, Cat" }));
        expect(onFinished).toHaveBeenCalled();
        await waitFor(() =>
            expect(client.sendEvent).toHaveBeenCalledWith("!room:gua.global", null, "m.sticker", {
                body: "Cat",
                info: { h: 128, w: 128, mimetype: "image/png", size: 1 },
                url: "mxc://gua.global/cat",
            }),
        );
    });

    it("shows My stickers and chat packs as sections", () => {
        mocked(client.getAccountData).mockImplementation((type) =>
            type === "global.gua.stickers"
                ? new MatrixEvent({
                      type,
                      content: { images: { s1: { body: "Mine", url: "mxc://gua.global/mine" } }, v: 1 },
                  })
                : undefined,
        );
        room.currentState.setStateEvents([
            new MatrixEvent({
                type: "m.room.image_pack",
                state_key: "pets",
                room_id: room.roomId,
                sender: ME,
                event_id: "$pack",
                content: { pack: { display_name: "Pets" }, images: { wave: { url: "mxc://gua.global/wave" } } },
            }),
        ]);
        renderPanel();
        expect(screen.getByRole("region", { name: "My stickers" })).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "Pets" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Sticker, wave" })).toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();
    });

    describe("GIF tab", () => {
        beforeEach(() => localStorage.setItem("mx_gua_expressions_last_tab", "gif"));

        it("has no GIF tab without a provider", () => {
            renderPanel();
            expect(screen.queryByRole("tab", { name: "GIF" })).toBeNull();
            expect(screen.getByRole("tab", { name: "Stickers" })).toHaveAttribute("aria-selected", "true");
        });

        it("starts on Trending", async () => {
            renderPanel(provider());
            expect(await screen.findByRole("button", { name: "GIF, GIF trending" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Trending" })).toHaveAttribute("aria-pressed", "true");
        });

        it("returns to stickers when the provider goes away", async () => {
            const { rerender } = renderPanel(provider());
            await screen.findByRole("button", { name: "GIF, GIF trending" });

            rerender(panel([]));

            expect(screen.queryByRole("tab", { name: "GIF" })).toBeNull();
            expect(screen.getByRole("tab", { name: "Stickers" })).toHaveAttribute("aria-selected", "true");
            expect(screen.queryByPlaceholderText("Search KLIPY")).toBeNull();
            expect(screen.getByRole("button", { name: "Create sticker" })).toBeInTheDocument();
        });

        it("searches 300 ms after typing stops, once", async () => {
            jest.useFakeTimers();
            try {
                const gifs = provider();
                renderPanel(gifs);
                const search = screen.getByPlaceholderText("Search KLIPY");
                fireEvent.change(search, { target: { value: "ca" } });
                act(() => jest.advanceTimersByTime(200));
                fireEvent.change(search, { target: { value: "cat" } });
                act(() => jest.advanceTimersByTime(300));
                await act(async () => {});
                expect(gifs.search).toHaveBeenCalledTimes(1);
                expect(gifs.search).toHaveBeenCalledWith("cat", 1, expect.any(AbortSignal));
            } finally {
                jest.useRealTimers();
            }
        });

        it("offers Try again after an error", async () => {
            const gifs = provider({ trending: jest.fn().mockRejectedValueOnce(new Error("offline")) });
            mocked(gifs.trending).mockResolvedValue({ items: [gif("again")], page: 1, hasNext: false });
            renderPanel(gifs);
            fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
            expect(await screen.findByRole("button", { name: "GIF, GIF again" })).toBeInTheDocument();
        });

        it("previews a GIF and sends it with its caption", async () => {
            mocked(sendGif).mockResolvedValue();
            renderPanel(provider());
            fireEvent.click(await screen.findByRole("button", { name: "GIF, GIF trending" }));
            fireEvent.change(screen.getByPlaceholderText("Add a caption"), { target: { value: "oi" } });
            fireEvent.click(screen.getByRole("button", { name: "Send" }));
            await waitFor(() => expect(onFinished).toHaveBeenCalled());
            expect(sendGif).toHaveBeenCalledWith(
                client,
                { roomId: room.roomId },
                KLIPY_DESCRIPTION,
                gif("trending"),
                "oi",
            );
            expect(JSON.parse(localStorage.getItem(`mx_gua_recent_gifs_${ME}`)!)).toEqual(["trending"]);
        });

        it("toggles a favourite on right-click", async () => {
            renderPanel(provider());
            fireEvent.contextMenu(await screen.findByRole("button", { name: "GIF, GIF trending" }));
            await waitFor(() =>
                expect(client.setAccountData).toHaveBeenCalledWith("global.gua.gifs", {
                    favourites: [{ id: "trending", p: "klipy" }],
                    v: 1,
                }),
            );
        });

        it("shows the credit and licence in the preview when the item requires them", async () => {
            const credited = { ...gif("credited"), requiredCredit: { credit: "Ana", licence: "CC-BY-4.0" } };
            const items = [credited, gif("free")];
            renderPanel(provider({ trending: jest.fn(async () => ({ items, page: 1, hasNext: false })) }));
            fireEvent.click(await screen.findByRole("button", { name: "GIF, GIF credited" }));
            expect(screen.getByText("Ana, CC-BY-4.0")).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Back" }));
            fireEvent.click(await screen.findByRole("button", { name: "GIF, GIF free" }));
            expect(screen.queryByText("Ana, CC-BY-4.0")).toBeNull();
        });
    });

    describe("GIF sources", () => {
        const GUA: GifProviderDescription = {
            id: "gua",
            name: "Gua",
            searchPlaceholder: {},
            attribution: { text: "GIFs by Gua", url: "https://gifs.example.org/about" },
            allowedHosts: ["gifs.example.org"],
        };

        /** Its items say which source they are from. */
        function source(description: GifProviderDescription, overrides: Partial<GifProvider> = {}): GifProvider {
            const item = (id: string): GifItem => gif(`${description.id}-${id}`);
            return provider({
                description,
                trending: jest.fn(async () => ({ items: [item("trending")], page: 1, hasNext: false })),
                items: jest.fn(async (ids: string[]) => ids.map(item)),
                ...overrides,
            });
        }

        const press = (name: string): void => {
            fireEvent.click(screen.getByRole("button", { name }));
        };

        beforeEach(() => localStorage.setItem("mx_gua_expressions_last_tab", "gif"));

        it("has no switch for one source", async () => {
            renderPanel(source(GUA));
            await screen.findByRole("button", { name: "GIF, GIF gua-trending" });
            expect(screen.queryByRole("group", { name: "GIF source" })).toBeNull();
        });

        it("starts on the first source and remembers the one chosen", async () => {
            const [gua, klipy] = [source(GUA), source(KLIPY_DESCRIPTION)];
            const { unmount } = renderPanel(gua, klipy);
            await screen.findByRole("button", { name: "GIF, GIF gua-trending" });
            expect(screen.getByRole("group", { name: "GIF source" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Gua" })).toHaveAttribute("aria-pressed", "true");
            expect(screen.getByPlaceholderText("Search GIFs")).toBeInTheDocument();
            expect(screen.getByRole("link", { name: "GIFs by Gua" })).toHaveAttribute(
                "href",
                "https://gifs.example.org/about",
            );
            expect(klipy.trending).not.toHaveBeenCalled();

            press("KLIPY");
            await screen.findByRole("button", { name: "GIF, GIF klipy-trending" });
            expect(screen.queryByRole("button", { name: "GIF, GIF gua-trending" })).toBeNull();
            expect(screen.getByRole("button", { name: "KLIPY" })).toHaveAttribute("aria-pressed", "true");
            expect(screen.getByPlaceholderText("Search KLIPY")).toBeInTheDocument();
            expect(screen.queryByRole("link", { name: "GIFs by Gua" })).toBeNull();

            unmount();
            const again = renderPanel(gua, klipy);
            await screen.findByRole("button", { name: "GIF, GIF klipy-trending" });
            again.unmount();
            // The one remembered is gone.
            renderPanel(gua);
            await screen.findByRole("button", { name: "GIF, GIF gua-trending" });
        });

        it("asks no other source when one fails", async () => {
            const gua = source(GUA, { trending: jest.fn().mockRejectedValue(new Error("offline")) });
            const klipy = source(KLIPY_DESCRIPTION);
            renderPanel(gua, klipy);
            await screen.findByText("Couldn't load GIFs");
            press("Try again");
            await waitFor(() => expect(gua.trending).toHaveBeenCalledTimes(2));
            await screen.findByText("Couldn't load GIFs");
            for (const ask of [klipy.trending, klipy.search, klipy.items]) expect(ask).not.toHaveBeenCalled();
        });

        it("shows the recents and favourites of the open source", async () => {
            localStorage.setItem(`mx_gua_recent_gifs_${ME}`, JSON.stringify(["old"]));
            localStorage.setItem(`mx_gua_recent_gifs_gua_${ME}`, JSON.stringify(["new"]));
            const favourites = [
                { id: "1", p: "gua" },
                { id: "2", p: "klipy" },
                { id: "3", p: "future" },
            ];
            mocked(client.getAccountData).mockImplementation((type) =>
                type === "global.gua.gifs" ? new MatrixEvent({ type, content: { v: 1, favourites } }) : undefined,
            );
            renderPanel(source(GUA), source(KLIPY_DESCRIPTION));
            press("Recent");
            await screen.findByRole("button", { name: "GIF, GIF gua-new" });
            press("Favourites");
            await screen.findByRole("button", { name: "GIF, GIF gua-1" });
            expect(screen.queryAllByRole("button", { name: /^GIF, / })).toHaveLength(1);

            press("KLIPY");
            await screen.findByRole("button", { name: "GIF, GIF klipy-trending" });
            press("Recent");
            await screen.findByRole("button", { name: "GIF, GIF klipy-old" });
            press("Favourites");
            await screen.findByRole("button", { name: "GIF, GIF klipy-2" });
            expect(screen.queryAllByRole("button", { name: /^GIF, / })).toHaveLength(1);
        });

        it("has a button for each category", async () => {
            const categories = [
                { id: "greetings", title: "Greetings", cover: gif("cover") },
                { id: "laughing", title: "Laughing", cover: gif("cover") },
            ];
            const gua = source(GUA, {
                categories: jest.fn(async () => categories),
                category: jest.fn(async (id: string) => ({ items: [gif(id)], page: 1, hasNext: false })),
            });
            renderPanel(gua);
            fireEvent.click(await screen.findByRole("button", { name: "Laughing" }));
            await screen.findByRole("button", { name: "GIF, GIF laughing" });
            expect(gua.category).toHaveBeenCalledWith("laughing", 1, expect.any(AbortSignal));
            expect(screen.getByRole("button", { name: "Laughing" })).toHaveAttribute("aria-pressed", "true");
            expect(screen.getByRole("button", { name: "Greetings" })).toHaveAttribute("aria-pressed", "false");
            expect(screen.getByRole("button", { name: "Trending" })).toHaveAttribute("aria-pressed", "false");
        });

        it("still has its other sections when the categories cannot be loaded", async () => {
            renderPanel(source(GUA, { categories: jest.fn().mockRejectedValue(new Error("offline")) }));
            await screen.findByRole("button", { name: "GIF, GIF gua-trending" });
        });

        it("asks for categories that could not be loaded again once the provider answers", async () => {
            const categories = jest
                .fn()
                .mockRejectedValueOnce(new Error("offline"))
                .mockResolvedValue([{ id: "greetings", title: "Greetings", cover: gif("cover") }]);
            const trending = jest
                .fn()
                .mockRejectedValueOnce(new Error("offline"))
                .mockResolvedValue({ items: [gif("trending")], page: 1, hasNext: false });
            renderPanel(source(GUA, { categories, trending }));
            await screen.findByText("Couldn't load GIFs");
            expect(screen.queryByRole("button", { name: "Greetings" })).not.toBeInTheDocument();

            press("Recent");
            await screen.findByRole("button", { name: "Greetings" });
            press("Trending");
            await screen.findByRole("button", { name: "GIF, GIF trending" });
            expect(categories).toHaveBeenCalledTimes(2);
        });
    });
});
