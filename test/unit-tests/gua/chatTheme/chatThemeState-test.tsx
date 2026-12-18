/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "core-js/stable/structured-clone";
import "fake-indexeddb/auto";
import { act, renderHook, waitFor } from "jest-matrix-react";
import * as MatrixJs from "matrix-js-sdk/src/matrix";
import { ClientEvent, type MatrixClient, MatrixEvent, Room, SyncState } from "matrix-js-sdk/src/matrix";

import {
    DefaultChatThemeStore,
    useDefaultChatTheme,
    useDefaultChatThemePending,
} from "../../../../src/gua/chatTheme/state/defaultChatTheme";
import { loadLocalDefaultPhotoBlob } from "../../../../src/gua/chatTheme/state/localDefaultPhoto";
import { sendChatTheme, useRoomChatTheme } from "../../../../src/gua/chatTheme/state/roomChatTheme";
import { ARTWORK_ALIASES } from "../../../../src/gua/chatTheme/model/artworks";
import { makeTheme, type PhotoWallpaper, presetTheme, STOCK } from "../../../../src/gua/chatTheme/model/types";
import { onLoggedOut } from "../../../../src/Lifecycle";
import { idbClear, idbLoad, idbSave } from "../../../../src/utils/StorageAccess";
import { stubClient } from "../../../test-utils";

const ME = "@me:example.org";
/** Sent themes are held per room until their echo, so every test gets its own room. */
let roomCount = 0;

function accountData(content: Record<string, unknown>): MatrixEvent {
    return new MatrixEvent({ type: "global.gua.chat_theme", content });
}

const FUTURE_ART = { v: 1, kind: "art", art: "future-artwork", fallback_preset: "night", bubble: "blue" };
const KEEPS_FUTURE_ART = '{"art":"future-artwork","bubble":"green","fallback_preset":"night","kind":"art","v":1}';
const GREEN = { kind: "bubbles", bubble: "green", bubbleDark: null } as const;

const PHOTO = {
    mimetype: "image/jpeg",
    w: 1200,
    h: 1600,
    size: 200000,
    blurhash: null,
    dim: 35,
    alignX: 500,
    alignY: 500,
};
const localPhotoTheme = (url: string): ReturnType<typeof makeTheme> =>
    makeTheme({ kind: "photo", photo: { ...PHOTO, url } as PhotoWallpaper });

const PHOTO_KEY = "gua_chat_theme_default_photo";

const afterStoreRead = (): Promise<unknown> => act(() => idbLoad("account", PHOTO_KEY));

beforeEach(async () => {
    await idbClear("account");
});

describe("personal default theme", () => {
    let client: MatrixClient;
    let stored: MatrixEvent | undefined;

    beforeEach(() => {
        client = stubClient();
        stored = undefined;
        jest.spyOn(client, "getAccountData").mockImplementation(() => stored);
    });

    it("reads the account data and follows changes", () => {
        stored = accountData({ v: 1, kind: "preset", preset: "dusk", bubble: "purple" });
        const { result } = renderHook(() => useDefaultChatTheme(client));
        expect(result.current).toEqual(presetTheme("dusk", "purple"));

        act(() => {
            stored = accountData({});
            client.emit(ClientEvent.AccountData, stored);
        });
        expect(result.current).toEqual(STOCK);
    });

    it("is pending until this device's storage is read, also when it keeps no photo", async () => {
        const { result } = renderHook(() => useDefaultChatThemePending(client));
        expect(result.current).toBe(true);
        await afterStoreRead();
        expect(result.current).toBe(false);
    });

    it("shows a write at once and writes the apps' bytes", async () => {
        let finish!: () => void;
        jest.spyOn(client, "setAccountData").mockReturnValue(new Promise((resolve) => (finish = () => resolve({}))));
        const { result } = renderHook(() => useDefaultChatTheme(client));

        let write!: Promise<void>;
        act(() => {
            write = DefaultChatThemeStore.for(client).edit({ kind: "theme", theme: presetTheme("aurora", "green") });
        });
        expect(result.current).toEqual(presetTheme("aurora", "green"));
        expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
            '{"bubble":"green","kind":"preset","preset":"aurora","v":1}',
        );

        await act(async () => {
            stored = accountData({ v: 1, kind: "preset", preset: "aurora", bubble: "green" });
            finish();
            await write;
        });
        expect(result.current).toEqual(presetTheme("aurora", "green"));
    });

    it("never brings back a finished write when a later one is refused", async () => {
        const writes: { resolve: () => void; reject: () => void }[] = [];
        jest.spyOn(client, "setAccountData").mockImplementation(
            () =>
                new Promise((resolve, reject) =>
                    writes.push({ resolve: () => resolve({}), reject: () => reject(new Error("refused")) }),
                ),
        );
        const { result } = renderHook(() => useDefaultChatTheme(client));
        const store = DefaultChatThemeStore.for(client);

        let first!: Promise<void>;
        let second!: Promise<void>;
        act(() => {
            first = store.edit({ kind: "theme", theme: presetTheme("aurora", "green") });
            second = store.edit({ kind: "theme", theme: presetTheme("dusk", "purple") });
        });
        expect(result.current).toEqual(presetTheme("dusk", "purple"));

        await act(async () => {
            stored = accountData({ v: 1, kind: "preset", preset: "aurora", bubble: "green" });
            writes[0].resolve();
            await first;
        });
        expect(result.current).toEqual(presetTheme("dusk", "purple"));

        await act(async () => {
            writes[1].reject();
            await expect(second).rejects.toThrow("refused");
        });
        expect(result.current).toEqual(presetTheme("aurora", "green"));

        act(() => {
            stored = accountData({ v: 1, kind: "preset", preset: "ocean", bubble: "blue" });
            client.emit(ClientEvent.AccountData, stored);
        });
        expect(result.current).toEqual(presetTheme("ocean", "blue"));
    });

    it("rolls back a refused write", async () => {
        stored = accountData({ v: 1, kind: "preset", preset: "night" });
        jest.spyOn(client, "setAccountData").mockRejectedValue(new Error("refused"));
        const { result } = renderHook(() => useDefaultChatTheme(client));

        await act(async () => {
            await expect(DefaultChatThemeStore.for(client).edit({ kind: "remove" })).rejects.toThrow("refused");
        });
        expect(result.current).toEqual(presetTheme("night", "standard"));
    });

    it("keeps an artwork it does not know when the bubble changes", async () => {
        stored = accountData(FUTURE_ART);
        jest.spyOn(client, "setAccountData").mockResolvedValue({});
        await DefaultChatThemeStore.for(client).edit(GREEN);
        expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(KEEPS_FUTURE_ART);
    });

    it.each([...ARTWORK_ALIASES])(
        "shows the retired %s as %s and keeps its id when the bubble changes",
        async (art, id) => {
            stored = accountData({ v: 1, kind: "art", art, bubble: "blue", fallback_preset: "mint" });
            jest.spyOn(client, "setAccountData").mockResolvedValue({});
            const store = DefaultChatThemeStore.for(client);
            expect(store.theme.wallpaper).toEqual({ kind: "art", art: id });
            await store.edit(GREEN);
            expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
                `{"art":"${art}","bubble":"green","fallback_preset":"mint","kind":"art","v":1}`,
            );
        },
    );

    it("never writes a photo without an mxc url", async () => {
        jest.spyOn(client, "setAccountData").mockResolvedValue({});
        const theme = localPhotoTheme("gua-local:default-photo/abc");
        await expect(DefaultChatThemeStore.for(client).edit({ kind: "theme", theme })).rejects.toThrow();
        await expect(
            DefaultChatThemeStore.for(client).edit({ kind: "wallpaper", wallpaper: theme.wallpaper }),
        ).rejects.toThrow();
        expect(client.setAccountData).not.toHaveBeenCalled();
    });

    describe("photo kept on this device", () => {
        const prepared = {
            blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }),
            width: 1200,
            height: 1600,
            blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
        };
        const placement = { dim: 50, alignX: 400, alignY: 600 };

        beforeEach(() => {
            stored = accountData({ v: 1, kind: "preset", preset: "sky", bubble: "blue" });
            jest.spyOn(client, "setAccountData").mockResolvedValue({});
            jest.spyOn(client, "uploadContent");
        });

        async function setPhoto(): Promise<string> {
            const { result } = renderHook(() => useDefaultChatTheme(client));
            await act(() => DefaultChatThemeStore.for(client).setLocalPhoto(prepared, placement));
            const { wallpaper } = result.current;
            if (wallpaper.kind !== "photo") throw new Error("No photo shown");
            return wallpaper.photo.url;
        }

        it("stores it with its wallpaper basis and shows it with the stored bubbles, uploading and writing nothing", async () => {
            const { result } = renderHook(() => useDefaultChatTheme(client));
            await act(() => DefaultChatThemeStore.for(client).setLocalPhoto(prepared, placement));

            const record = await idbLoad("account", PHOTO_KEY);
            expect(record).toEqual({
                id: expect.any(String),
                blob: expect.any(Blob),
                w: 1200,
                h: 1600,
                size: 500,
                blurhash: prepared.blurhash,
                dim: 50,
                align: { x: 400, y: 600 },
                basis: '{"kind":"preset","preset":"sky","v":1}',
            });
            expect(result.current).toEqual(
                makeTheme(
                    {
                        kind: "photo",
                        photo: {
                            url: `gua-local:default-photo/${record.id}`,
                            mimetype: "image/jpeg",
                            w: 1200,
                            h: 1600,
                            size: 500,
                            blurhash: prepared.blurhash,
                            dim: 50,
                            alignX: 400,
                            alignY: 600,
                        },
                    },
                    "blue",
                ),
            );
            expect(client.uploadContent).not.toHaveBeenCalled();
            expect(client.setAccountData).not.toHaveBeenCalled();
        });

        it("keeps it through a bubble change, which writes only the bubble", async () => {
            const url = await setPhoto();
            const { result } = renderHook(() => useDefaultChatTheme(client));
            await act(async () => {
                await DefaultChatThemeStore.for(client).edit(GREEN);
                stored = accountData({ v: 1, kind: "preset", preset: "sky", bubble: "green" });
                client.emit(ClientEvent.AccountData, stored);
            });
            expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
                '{"bubble":"green","kind":"preset","preset":"sky","v":1}',
            );
            expect(result.current.bubble).toBe("green");
            expect(result.current.wallpaper).toEqual(
                expect.objectContaining({ photo: expect.objectContaining({ url }) }),
            );
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();
        });

        it("deletes it when another device picks another wallpaper", async () => {
            await setPhoto();
            const { result } = renderHook(() => useDefaultChatTheme(client));
            act(() => {
                stored = accountData({ v: 1, kind: "preset", preset: "mint", bubble: "blue" });
                client.emit(ClientEvent.AccountData, stored);
            });
            expect(result.current).toEqual(presetTheme("mint", "blue"));
            await waitFor(async () => expect(await idbLoad("account", PHOTO_KEY)).toBeUndefined());
        });

        it("keeps it through account data read before the first sync", async () => {
            const other = stubClient();
            const cached = accountData({ v: 1, kind: "preset", preset: "mint" });
            let live: MatrixEvent | undefined;
            jest.spyOn(other, "getAccountData").mockImplementation(() => live ?? cached);
            jest.mocked(other.getSyncState).mockReturnValue(SyncState.Prepared);
            jest.mocked(other.getSyncStateData).mockReturnValue({ fromCache: true });
            await idbSave("account", PHOTO_KEY, {
                id: "kept",
                blob: prepared.blob,
                w: 1200,
                h: 1600,
                size: 500,
                blurhash: null,
                dim: 35,
                align: { x: 500, y: 500 },
                basis: '{"kind":"preset","preset":"sky","v":1}',
            });

            const { result } = renderHook(() => useDefaultChatTheme(other));
            act(() => other.emit(ClientEvent.AccountData, cached));
            await afterStoreRead();
            expect(result.current).toEqual(presetTheme("mint", "standard"));
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();

            act(() => {
                live = accountData({ v: 1, kind: "preset", preset: "sky", bubble: "teal" });
                other.emit(ClientEvent.AccountData, live);
                other.emit(ClientEvent.Sync, SyncState.Prepared, null, {});
            });
            expect(result.current.wallpaper).toEqual(
                expect.objectContaining({ photo: expect.objectContaining({ url: "gua-local:default-photo/kept" }) }),
            );
            expect(result.current.bubble).toBe("teal");
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();
        });

        function holdWrite(): () => void {
            let finish!: () => void;
            jest.spyOn(client, "setAccountData").mockReturnValue(
                new Promise((resolve) => (finish = () => resolve({}))),
            );
            return () => finish();
        }

        it("writes the account data when a preset is chosen, showing the preset meanwhile, then deletes it", async () => {
            await setPhoto();
            const finish = holdWrite();
            const { result } = renderHook(() => useDefaultChatTheme(client));
            let write!: Promise<void>;
            act(() => {
                write = DefaultChatThemeStore.for(client).edit({
                    kind: "wallpaper",
                    wallpaper: { kind: "preset", preset: "mint" },
                });
            });
            expect(JSON.stringify(jest.mocked(client.setAccountData).mock.calls[0][1])).toBe(
                '{"bubble":"blue","kind":"preset","preset":"mint","v":1}',
            );
            expect(result.current).toEqual(presetTheme("mint", "blue"));
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();

            await act(async () => {
                stored = accountData({ v: 1, kind: "preset", preset: "mint", bubble: "blue" });
                finish();
                await write;
            });
            expect(result.current).toEqual(presetTheme("mint", "blue"));
            await waitFor(async () => expect(await idbLoad("account", PHOTO_KEY)).toBeUndefined());
        });

        it("deletes it once written even when the theme written has the wallpaper it was set over", async () => {
            await setPhoto();
            const finish = holdWrite();
            const { result } = renderHook(() => useDefaultChatTheme(client));
            let write!: Promise<void>;
            act(() => {
                write = DefaultChatThemeStore.for(client).edit({ kind: "theme", theme: presetTheme("sky", "blue") });
            });
            expect(result.current).toEqual(presetTheme("sky", "blue"));
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();

            await act(async () => {
                finish();
                await write;
            });
            expect(result.current).toEqual(presetTheme("sky", "blue"));
            await waitFor(async () => expect(await idbLoad("account", PHOTO_KEY)).toBeUndefined());
        });

        it("keeps it and shows it again when the write that would replace it fails", async () => {
            const url = await setPhoto();
            jest.spyOn(client, "setAccountData").mockRejectedValue(new Error("refused"));
            const { result } = renderHook(() => useDefaultChatTheme(client));
            await act(async () => {
                await expect(
                    DefaultChatThemeStore.for(client).edit({
                        kind: "wallpaper",
                        wallpaper: { kind: "preset", preset: "mint" },
                    }),
                ).rejects.toThrow("refused");
            });
            expect(result.current.wallpaper).toEqual(
                expect.objectContaining({ photo: expect.objectContaining({ url }) }),
            );
            expect(result.current.bubble).toBe("blue");
            await afterStoreRead();
            expect(await idbLoad("account", PHOTO_KEY)).toBeDefined();
            await expect(loadLocalDefaultPhotoBlob(url.slice("gua-local:default-photo/".length))).resolves.toBe(
                prepared.blob,
            );
        });

        it("shows an uploaded default photo from account data as before, and leaves it alone", async () => {
            const { mimetype, w, h, size } = PHOTO;
            const url = "mxc://gua.global/old";
            stored = accountData({ v: 1, kind: "photo", photo: { url, mimetype, w, h, size } });
            const { result } = renderHook(() => useDefaultChatTheme(client));
            await afterStoreRead();
            expect(result.current).toEqual(makeTheme({ kind: "photo", photo: { ...PHOTO, url } as PhotoWallpaper }));
            expect(client.setAccountData).not.toHaveBeenCalled();
            expect(client.uploadContent).not.toHaveBeenCalled();
        });

        it("is gone after sign-out, from storage and from memory", async () => {
            const url = await setPhoto();
            const id = url.slice("gua-local:default-photo/".length);
            await expect(loadLocalDefaultPhotoBlob(id)).resolves.toBeInstanceOf(Blob);
            Object.assign(client, { stopClient: jest.fn(), removeAllListeners: jest.fn() });
            Object.assign(client.store, { destroy: jest.fn() });
            jest.spyOn(MatrixJs, "createClient").mockReturnValue({ clearStores: jest.fn() } as unknown as MatrixClient);

            await act(() => onLoggedOut());

            expect(await idbLoad("account", PHOTO_KEY)).toBeUndefined();
            await expect(loadLocalDefaultPhotoBlob(id)).rejects.toThrow();
            const next = stubClient();
            const { result } = renderHook(() => useDefaultChatTheme(next));
            await afterStoreRead();
            expect(result.current).toEqual(STOCK);
        });
    });
});

describe("room theme", () => {
    let client: MatrixClient;
    let room: Room;

    function setTheme(eventId: string, content: Record<string, unknown>): void {
        const event = new MatrixEvent({
            type: "global.gua.room.background",
            state_key: "",
            sender: ME,
            room_id: room.roomId,
            event_id: eventId,
            content,
        });
        room.currentState.setStateEvents([event]);
    }

    beforeEach(() => {
        client = stubClient();
        room = new Room(`!room${++roomCount}:example.org`, client, ME);
    });

    it("reads the room state and treats unreadable content as no theme", () => {
        setTheme("$1", { v: 1, kind: "preset", preset: "ocean", bubble: "teal" });
        const { result } = renderHook(() => useRoomChatTheme(room));
        expect(result.current).toEqual(presetTheme("ocean", "teal"));

        act(() => setTheme("$2", { v: 1, kind: "hologram" }));
        expect(result.current).toEqual(STOCK);
    });

    it("holds a sent theme until room state moves past the event it replaced", async () => {
        setTheme("$1", { v: 1, kind: "preset", preset: "ocean" });
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        const { result } = renderHook(() => useRoomChatTheme(room));

        await act(() => sendChatTheme(client, room, { kind: "theme", theme: presetTheme("dawn", "pink") }));
        expect(client.sendStateEvent).toHaveBeenCalledWith(
            room.roomId,
            "global.gua.room.background",
            { bubble: "pink", kind: "preset", preset: "dawn", v: 1 },
            "",
        );
        expect(result.current).toEqual(presetTheme("dawn", "pink"));

        act(() => setTheme("$3", { v: 1, kind: "preset", preset: "night" }));
        expect(result.current).toEqual(presetTheme("night", "standard"));
    });

    it("keeps nothing when the echo arrives before the send returns", async () => {
        setTheme("$1", { v: 1, kind: "preset", preset: "ocean" });
        jest.spyOn(client, "sendStateEvent").mockImplementation(async () => {
            setTheme("$2", { v: 1, kind: "preset", preset: "dawn", bubble: "pink" });
            return { event_id: "$2" };
        });
        const { result } = renderHook(() => useRoomChatTheme(room));
        await act(() => sendChatTheme(client, room, { kind: "theme", theme: presetTheme("dawn", "pink") }));
        expect(result.current).toEqual(presetTheme("dawn", "pink"));

        act(() => setTheme("$3", { v: 1, kind: "preset", preset: "night" }));
        expect(result.current).toEqual(presetTheme("night", "standard"));
    });

    it("keeps nothing when the server answers with the event it already had", async () => {
        setTheme("$1", { v: 1, kind: "preset", preset: "ocean" });
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$1" });
        const { result } = renderHook(() => useRoomChatTheme(room));
        await act(() => sendChatTheme(client, room, { kind: "theme", theme: presetTheme("ocean", "standard") }));
        expect(result.current).toEqual(presetTheme("ocean", "standard"));
    });

    it("never shows one room's send in another room", async () => {
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        const other = new Room(`!room${++roomCount}:example.org`, client, ME);
        await sendChatTheme(client, room, { kind: "theme", theme: presetTheme("dawn", "pink") });
        const { result, rerender } = renderHook(({ shown }) => useRoomChatTheme(shown), {
            initialProps: { shown: room },
        });
        expect(result.current).toEqual(presetTheme("dawn", "pink"));
        rerender({ shown: other });
        expect(result.current).toEqual(STOCK);
    });

    it("removes the theme with empty content", async () => {
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        await sendChatTheme(client, room, { kind: "remove" });
        expect(jest.mocked(client.sendStateEvent).mock.calls[0][2]).toEqual({});
    });

    const sentBytes = (call = 0): string => JSON.stringify(jest.mocked(client.sendStateEvent).mock.calls[call][2]);

    it("keeps an artwork it does not know when the bubble changes", async () => {
        setTheme("$1", FUTURE_ART);
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        await sendChatTheme(client, room, GREEN);
        expect(sentBytes()).toBe(KEEPS_FUTURE_ART);
    });

    it("starts a chat without a theme from the default's own content", async () => {
        jest.spyOn(client, "getAccountData").mockReturnValue(accountData(FUTURE_ART));
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        await sendChatTheme(client, room, GREEN);
        expect(sentBytes()).toBe(KEEPS_FUTURE_ART);
    });

    it("builds on a send it still holds", async () => {
        setTheme("$1", { v: 1, kind: "preset", preset: "ocean", motion: "slow" });
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        await sendChatTheme(client, room, { kind: "wallpaper", wallpaper: { kind: "preset", preset: "sky" } });
        await sendChatTheme(client, room, GREEN);
        expect(sentBytes(1)).toBe('{"bubble":"green","kind":"preset","preset":"sky","v":1}');
    });

    it("never sends a photo without an mxc url", async () => {
        jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$2" });
        const theme = localPhotoTheme("gua-local:default-photo/abc");
        await expect(sendChatTheme(client, room, { kind: "theme", theme })).rejects.toThrow();
        await expect(sendChatTheme(client, room, { kind: "wallpaper", wallpaper: theme.wallpaper })).rejects.toThrow();
        setTheme("$1", { v: 1, kind: "photo", photo: { ...PHOTO, url: "https://example.org/photo.jpg" } });
        await expect(sendChatTheme(client, room, GREEN)).rejects.toThrow();
        expect(client.sendStateEvent).not.toHaveBeenCalled();
    });
});
