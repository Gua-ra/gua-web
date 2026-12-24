/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act, render, screen } from "jest-matrix-react";
import { type MatrixClient, MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";
import { mocked } from "jest-mock";

import { MediaPreviewValue } from "../../../../src/@types/media_preview";
import MImageBody from "../../../../src/components/views/messages/MImageBody";
import MatrixClientContext from "../../../../src/contexts/MatrixClientContext";
import { TimelineRenderingType } from "../../../../src/contexts/RoomContext";
import { ScopedRoomContextProvider } from "../../../../src/contexts/ScopedRoomContext";
import SettingsStore from "../../../../src/settings/SettingsStore";
import { RoomPermalinkCreator } from "../../../../src/utils/permalinks/Permalinks";
import { getRoomContext, stubClient } from "../../../test-utils";

const ME = "@userId:matrix.org";
const KEY = `mx_gua_seen_gifs_${ME}`;
const SERVICE = {
    v: 1,
    id: "gua",
    name: "Gua",
    base_url: "https://gifs.example.org/v1/",
    media_hosts: ["gifs.example.org"],
};

/** Reports how much of the image is on screen when a test says so. */
let watched: Map<Element, IntersectionObserverCallback>;
class FakeIntersectionObserver {
    private element?: Element;
    public constructor(private readonly callback: IntersectionObserverCallback) {}
    public observe(element: Element): void {
        this.element = element;
        watched.set(element, this.callback);
    }
    public disconnect(): void {
        if (this.element) watched.delete(this.element);
    }
}

function scrollTo(intersectionRatio: number, stayMs = 500): void {
    act(() => {
        watched.forEach((callback) =>
            callback([{ intersectionRatio } as IntersectionObserverEntry], {} as IntersectionObserver),
        );
        jest.advanceTimersByTime(stayMs);
    });
}

describe("GIFs seen in a chat", () => {
    const RealIntersectionObserver = window.IntersectionObserver;
    let client: MatrixClient;
    let room: Room;
    let settings: Record<string, any>;

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        watched = new Map();
        window.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver;
        client = stubClient();
        mocked(client.getClientWellKnown).mockReturnValue({ "global.gua.gif_service": SERVICE });
        room = new Room("!pets:gua.global", client, ME);
        room.updateMyMembership(KnownMembership.Join);
        settings = {
            feature_gua_expressions: true,
            feature_gua_gif_search: true,
            mediaPreviewConfig: { media_previews: MediaPreviewValue.On },
            showMediaEventIds: {},
        };
        const getValue = SettingsStore.getValue;
        jest.spyOn(SettingsStore, "getValue").mockImplementation((name, ...args) =>
            name in settings ? settings[name] : getValue(name, ...args),
        );
    });

    afterEach(() => {
        window.IntersectionObserver = RealIntersectionObserver;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function gif(overrides: object = {}): MatrixEvent {
        return new MatrixEvent({
            type: "m.room.message",
            event_id: "$cat",
            room_id: room.roomId,
            sender: "@ana:gua.global",
            content: {
                msgtype: "m.image",
                body: "Cat.webp",
                url: "mxc://gua.global/cat",
                info: { w: 200, h: 100, mimetype: "image/webp", is_animated: true },
            },
            ...overrides,
        });
    }

    function show(event: MatrixEvent, timelineRenderingType = TimelineRenderingType.Room): ReturnType<typeof render> {
        return render(<MImageBody mxEvent={event} permalinkCreator={new RoomPermalinkCreator(room)} />, {
            wrapper: ({ children }) => (
                <MatrixClientContext.Provider value={client}>
                    <ScopedRoomContextProvider {...getRoomContext(room, { timelineRenderingType })}>
                        {children}
                    </ScopedRoomContextProvider>
                </MatrixClientContext.Provider>
            ),
        });
    }

    const stored = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? "null");

    it("are remembered once at least half is on screen, with nothing about the picture or its sender", () => {
        jest.spyOn(Date, "now").mockReturnValue(1234);
        show(gif());
        expect(stored()).toBeNull();
        scrollTo(0.4);
        expect(stored()).toBeNull();
        scrollTo(0.5);
        expect(stored()).toEqual({
            gifs: [{ roomId: room.roomId, eventId: "$cat", seenAt: 1234, width: 200, height: 100 }],
            hiddenChats: [],
        });
    });

    it("are not remembered when they only scroll past, nor when their chat closes at once", () => {
        const { unmount } = show(gif());
        scrollTo(1, 499);
        scrollTo(0.4, 500);
        expect(stored()).toBeNull();
        scrollTo(1, 499);
        unmount();
        jest.advanceTimersByTime(500);
        expect(stored()).toBeNull();
    });

    it("are remembered in a thread too", () => {
        show(gif(), TimelineRenderingType.Thread);
        scrollTo(1);
        expect(stored()).not.toBeNull();
    });

    it("are not watched once they leave the screen for good", () => {
        const { unmount } = show(gif());
        expect(watched.size).toBe(1);
        unmount();
        expect(watched.size).toBe(0);
    });

    it.each([
        TimelineRenderingType.Search,
        TimelineRenderingType.File,
        TimelineRenderingType.Pinned,
        TimelineRenderingType.Notification,
        TimelineRenderingType.ThreadsList,
    ])("are not remembered from the list %s", (type) => {
        show(gif(), type);
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it("are not remembered from another room than the open one", () => {
        show(gif({ room_id: "!other:gua.global" }));
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it("are not still images", () => {
        show(
            gif({
                content: { msgtype: "m.image", url: "mxc://gua.global/cat", info: { mimetype: "image/png" } },
            }),
        );
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it.each([
        ["GIF search is off", () => (settings.feature_gua_gif_search = false)],
        ["the expressions panel is off", () => (settings.feature_gua_expressions = false)],
        ["no GIF service is available", () => mocked(client.getClientWellKnown).mockReturnValue(undefined)],
        ["the room was left", () => room.updateMyMembership(KnownMembership.Leave)],
    ])("are not remembered when %s", (_name, change) => {
        change();
        show(gif());
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it("are not remembered when the room hides media, not even one's own or one revealed by hand", () => {
        settings.mediaPreviewConfig = { media_previews: MediaPreviewValue.Off };
        show(gif());
        show(gif({ event_id: "$mine", sender: ME }));
        expect(screen.getAllByRole("button", { name: "Show image" })).toHaveLength(1);
        settings.showMediaEventIds = { $revealed: true };
        show(gif({ event_id: "$revealed" }));
        expect(screen.getAllByRole("button", { name: "Show image" })).toHaveLength(1);
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it("are not remembered when hidden by hand", () => {
        settings.showMediaEventIds = { $cat: false };
        show(gif());
        scrollTo(1);
        expect(stored()).toBeNull();
    });

    it("are remembered by the id of the sent message, not by a temporary one", () => {
        const event = gif({ event_id: `~${room.roomId}:1`, sender: ME });
        const { rerender } = show(event);
        scrollTo(1);
        expect(stored()).toBeNull();

        event.replaceLocalEventId("$sent");
        rerender(<MImageBody mxEvent={event} permalinkCreator={new RoomPermalinkCreator(room)} />);
        scrollTo(1);
        expect(stored()).toMatchObject({ gifs: [{ eventId: "$sent" }] });
    });

    it("reach neither account data, nor a room, nor the network, nor the log", () => {
        const logs = (["trace", "debug", "info", "warn", "error"] as const).map((level) => jest.spyOn(logger, level));
        const fetch = jest.spyOn(window, "fetch");
        show(gif());
        scrollTo(1);
        expect(stored()).not.toBeNull();
        expect(client.setAccountData).not.toHaveBeenCalled();
        expect(client.sendEvent).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        for (const log of logs) expect(log).not.toHaveBeenCalled();
    });
});
