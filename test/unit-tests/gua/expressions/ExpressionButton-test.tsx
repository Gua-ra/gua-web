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
import { ScopedRoomContextProvider } from "../../../../src/contexts/ScopedRoomContext";
import { TimelineRenderingType } from "../../../../src/contexts/RoomContext";
import defaultDispatcher from "../../../../src/dispatcher/dispatcher";
import SettingsStore from "../../../../src/settings/SettingsStore";
import { ExpressionButton } from "../../../../src/gua/expressions/ExpressionButton";
import { type GifProvider } from "../../../../src/gua/expressions/gifs";
import { KLIPY_DESCRIPTION } from "../../../../src/gua/expressions/klipy";
import { getRoomContext, stubClient } from "../../../test-utils";

function provider(isAvailable: boolean): GifProvider {
    return {
        description: KLIPY_DESCRIPTION,
        isAvailable,
        search: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
        trending: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
        items: jest.fn(async () => []),
    };
}

describe("ExpressionButton", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        localStorage.clear();
        client = stubClient();
        mocked(client.getAccountData).mockReturnValue(undefined);
        room = new Room("!room:gua.global", client, "@userId:matrix.org");
    });

    function renderButton(gifProvider?: GifProvider): void {
        render(
            <MatrixClientContext.Provider value={client}>
                <ExpressionButton room={room} addEmoji={jest.fn()} gifProvider={gifProvider} />
            </MatrixClientContext.Provider>,
        );
    }

    it("names GIFs and opens on a panel with a GIF tab while GIFs are available", () => {
        renderButton(provider(true));
        fireEvent.click(screen.getByRole("button", { name: "Emoji, stickers and GIFs" }));
        expect(screen.getByRole("tab", { name: "GIF" })).toBeInTheDocument();
    });

    it("leaves GIFs out of its name and its panel while GIFs are not available", () => {
        renderButton(provider(false));
        expect(screen.queryByRole("button", { name: "Emoji, stickers and GIFs" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Emoji and stickers" }));
        expect(screen.getByRole("tab", { name: "Stickers" })).toBeInTheDocument();
        expect(screen.queryByRole("tab", { name: "GIF" })).toBeNull();
    });

    it("leaves GIFs out with the provider this version bundles", () => {
        renderButton();
        expect(screen.getByRole("button", { name: "Emoji and stickers" })).toBeInTheDocument();
    });

    describe("a sticker sent as a reply", () => {
        const question = (id: string): MatrixEvent =>
            new MatrixEvent({ type: "m.room.message", event_id: id, room_id: room.roomId, sender: "@bob:gua.global" });

        function renderReplying(replyToEvent: MatrixEvent): ReturnType<typeof render> {
            localStorage.setItem(
                "mx_gua_recent_stickers_@userId:matrix.org",
                JSON.stringify([{ body: "Cat", info: { mimetype: "image/png" }, url: "mxc://gua.global/cat" }]),
            );
            return render(button(replyToEvent));
        }

        function button(replyToEvent: MatrixEvent): JSX.Element {
            return (
                <MatrixClientContext.Provider value={client}>
                    <ScopedRoomContextProvider
                        {...getRoomContext(room, { timelineRenderingType: TimelineRenderingType.Thread })}
                    >
                        <ExpressionButton
                            room={room}
                            replyToEvent={replyToEvent}
                            addEmoji={jest.fn()}
                            gifProvider={provider(false)}
                        />
                    </ScopedRoomContextProvider>
                </MatrixClientContext.Provider>
            );
        }

        function sendRecentSticker(): void {
            fireEvent.click(screen.getByRole("button", { name: "Emoji and stickers" }));
            fireEvent.click(screen.getByRole("button", { name: "Sticker, Cat" }));
        }

        const replyEnded = { action: "reply_to_event", event: null, context: TimelineRenderingType.Thread };

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it("ends the reply in the composer's own timeline once the sticker is sent", async () => {
            const dispatch = jest.spyOn(defaultDispatcher, "dispatch");
            renderReplying(question("$question"));
            sendRecentSticker();
            await waitFor(() => expect(dispatch).toHaveBeenCalledWith(replyEnded));
            const [, , , content] = mocked(client.sendEvent).mock.calls[0] as unknown as [
                string,
                null,
                string,
                Record<string, any>,
            ];
            expect(content["m.relates_to"]["m.in_reply_to"]).toEqual({ event_id: "$question" });
        });

        it("keeps the reply when the sticker could not be sent", async () => {
            const dispatch = jest.spyOn(defaultDispatcher, "dispatch");
            mocked(client.sendEvent).mockRejectedValue(new Error("offline"));
            renderReplying(question("$question"));
            sendRecentSticker();
            await waitFor(() => expect(client.sendEvent).toHaveBeenCalled());
            await act(async () => {});
            expect(dispatch).not.toHaveBeenCalledWith(replyEnded);
        });

        function scrollsOnSend(on: boolean): void {
            const getValue = SettingsStore.getValue.bind(SettingsStore) as (...args: unknown[]) => unknown;
            jest.spyOn(SettingsStore, "getValue").mockImplementation(((name: string, ...rest: unknown[]) =>
                name === "scrollToBottomOnMessageSent"
                    ? on
                    : getValue(name, ...rest)) as typeof SettingsStore.getValue);
        }

        const scrolledThread = { action: "scroll_to_bottom", timelineRenderingType: TimelineRenderingType.Thread };

        it("brings the sent sticker into view in its own timeline when that setting is on", async () => {
            scrollsOnSend(true);
            const dispatch = jest.spyOn(defaultDispatcher, "dispatch");
            renderReplying(question("$question"));
            sendRecentSticker();
            await waitFor(() => expect(dispatch).toHaveBeenCalledWith(scrolledThread));
        });

        it("leaves the timeline where it is when that setting is off", async () => {
            scrollsOnSend(false);
            const dispatch = jest.spyOn(defaultDispatcher, "dispatch");
            renderReplying(question("$question"));
            sendRecentSticker();
            await waitFor(() => expect(dispatch).toHaveBeenCalledWith(replyEnded));
            expect(dispatch).not.toHaveBeenCalledWith(scrolledThread);
        });

        it("keeps a reply chosen while the sticker was sending", async () => {
            const dispatch = jest.spyOn(defaultDispatcher, "dispatch");
            let finishSending!: () => void;
            mocked(client.sendEvent).mockReturnValue(
                new Promise((resolve) => (finishSending = () => resolve({ event_id: "$sent" }))) as never,
            );
            const { rerender } = renderReplying(question("$question"));
            sendRecentSticker();
            await waitFor(() => expect(client.sendEvent).toHaveBeenCalled());
            rerender(button(question("$another")));
            await act(async () => finishSending());
            expect(dispatch).not.toHaveBeenCalledWith(replyEnded);
        });
    });
});
