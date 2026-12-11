/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "core-js/stable/structured-clone";
import "fake-indexeddb/auto";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "jest-matrix-react";
import { type MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { PhotoLayer } from "../../../../src/gua/chatTheme/render/PhotoLayer";
import { type PhotoWallpaper } from "../../../../src/gua/chatTheme/model/types";
import { type ThemeScreenMode } from "../../../../src/gua/chatTheme/model/screenModel";
import { ChatPhotoEditor } from "../../../../src/gua/chatTheme/ui/ChatPhotoEditor";
import { type PreparedPhoto } from "../../../../src/gua/chatTheme/ui/photo/preparePhoto";
import { useThemeScreen } from "../../../../src/gua/chatTheme/ui/useThemeScreen";
import { idbClear, idbLoad, idbSave } from "../../../../src/utils/StorageAccess";
import { stubClient, withClientContextRenderOptions } from "../../../test-utils";

const BLURHASH = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";

function fakeBitmap(width: number, height: number): ImageBitmap {
    const bitmap = { width, height, close: jest.fn() };
    bitmap.close.mockImplementation(() => Object.assign(bitmap, { width: 0, height: 0 }));
    return bitmap as unknown as ImageBitmap;
}

const RealImage = window.Image;

class FakeImage {
    public static size = { width: 200, height: 100 };
    public naturalWidth = 0;
    public naturalHeight = 0;
    public onload: (() => void) | null = null;
    public onerror: (() => void) | null = null;
    public set src(_url: string) {
        queueMicrotask(() => {
            this.naturalWidth = FakeImage.size.width;
            this.naturalHeight = FakeImage.size.height;
            this.onload?.();
        });
    }
}

/** jsdom has no PointerEvent, and a plain Event carries no coordinates. */
class FakePointerEvent extends MouseEvent {
    public readonly pointerId: number;
    public constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
    }
}

const PHOTO_KEY = "gua_chat_theme_default_photo";

const photo: PhotoWallpaper = {
    url: "mxc://gua.global/photo",
    mimetype: "image/jpeg",
    w: 200,
    h: 100,
    size: 1000,
    blurhash: BLURHASH,
    dim: 35,
    alignX: 500,
    alignY: 500,
};

describe("photo wallpaper layer", () => {
    let client: MatrixClient;
    let finishDownload: (ok: boolean) => void;
    let decoded: ImageBitmap;

    beforeAll(() => {
        window.Image = FakeImage as unknown as typeof Image;
        URL.createObjectURL = jest.fn(() => "blob:photo");
        URL.revokeObjectURL = jest.fn();
    });

    afterAll(() => {
        window.Image = RealImage;
    });

    beforeEach(async () => {
        await idbClear("account");
        client = stubClient();
        global.fetch = jest.fn(
            () =>
                new Promise((resolve, reject) => {
                    finishDownload = (ok) =>
                        ok
                            ? resolve({
                                  ok: true,
                                  status: 200,
                                  headers: { get: () => null },
                                  body: null,
                                  blob: async () => new Blob([new Uint8Array(1000)]),
                              } as unknown as Response)
                            : reject(new Error("offline"));
                }),
        );
        decoded = fakeBitmap(200, 100);
        window.createImageBitmap = jest.fn(async () => decoded) as typeof window.createImageBitmap;
        jest.spyOn(CanvasRenderingContext2D.prototype, "drawImage").mockImplementation(() => {});
        jest.spyOn(logger, "warn").mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    const renderLayer = (dark: boolean) =>
        render(<PhotoLayer photo={photo} size={{ width: 100, height: 100 }} dark={dark} increasedContrast={false} />);

    it("shows the blurhash until the photo loads, then only the photo", async () => {
        const { container } = renderLayer(false);
        expect(container.querySelector("canvas")).toHaveAttribute("width", "32");
        await act(async () => finishDownload(true));
        await waitFor(() => expect(container.querySelector("canvas")).toHaveAttribute("width", "200"));
        expect(container.querySelectorAll("canvas")).toHaveLength(1);
        expect(container.querySelector("canvas")!.style.width).toBe("200px");
        expect(container.querySelector("canvas")!.style.left).toBe("-50px");
    });

    it("frees the decoded photo once drawn and keeps showing it through a resize", async () => {
        const { container, rerender } = renderLayer(false);
        await act(async () => finishDownload(true));
        await waitFor(() => expect(decoded.close).toHaveBeenCalled());
        rerender(
            <PhotoLayer photo={photo} size={{ width: 300, height: 100 }} dark={false} increasedContrast={false} />,
        );
        expect(container.querySelector("canvas")).toHaveAttribute("width", "200");
        expect(container.querySelector("canvas")!.style.width).toBe("300px");
    });

    it("decodes only for the box at the screen's pixel ratio in a small view", async () => {
        jest.replaceProperty(window, "devicePixelRatio", 2);
        FakeImage.size = { width: 4000, height: 2000 };
        try {
            render(
                <PhotoLayer
                    photo={{ ...photo, w: 4000, h: 2000 }}
                    size={{ width: 64, height: 64 }}
                    dark={false}
                    increasedContrast={false}
                    small
                />,
            );
            await act(async () => finishDownload(true));
            await waitFor(() =>
                expect(window.createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), {
                    resizeWidth: 256,
                    resizeHeight: 128,
                    resizeQuality: "high",
                }),
            );
        } finally {
            FakeImage.size = { width: 200, height: 100 };
        }
    });

    it("dims only in dark appearance", async () => {
        const light = renderLayer(false);
        expect(light.container.querySelector(".mx_GuaWallpaper_scrim")).toBeNull();
        light.unmount();
        const { container } = renderLayer(true);
        expect(container.querySelector<HTMLElement>(".mx_GuaWallpaper_scrim")!.style.opacity).toBe("0.35");
    });

    it("draws the default photo kept on this device from its storage, without downloading it", async () => {
        const blob = new Blob([new Uint8Array(1000)], { type: "image/jpeg" });
        await idbSave("account", PHOTO_KEY, { id: "kept", blob, basis: "none" });
        const { container } = render(
            <PhotoLayer
                photo={{ ...photo, url: "gua-local:default-photo/kept" }}
                size={{ width: 100, height: 100 }}
                dark={false}
                increasedContrast={false}
            />,
        );
        await waitFor(() => expect(container.querySelector("canvas")).toHaveAttribute("width", "200"));
        expect(window.createImageBitmap).toHaveBeenCalledWith(blob, expect.anything());
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it("shows nothing for a default photo this device no longer keeps", async () => {
        const { container } = render(
            <PhotoLayer
                photo={{ ...photo, url: "gua-local:default-photo/gone" }}
                size={{ width: 100, height: 100 }}
                dark={true}
                increasedContrast={false}
            />,
        );
        await waitFor(() => expect(container.querySelector(".mx_GuaWallpaper_scrim")).toBeNull());
        expect(container.querySelector("canvas")).toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it("shows neither the photo nor the dim after a failure", async () => {
        const { container } = renderLayer(true);
        await act(async () => finishDownload(false));
        await waitFor(() => expect(container.querySelector(".mx_GuaWallpaper_scrim")).toBeNull());
        expect(container.querySelector("canvas")).toBeNull();
    });

    describe("editor", () => {
        let prepared: PreparedPhoto;
        let onSaved: jest.Mock;
        let room: Room;

        function Editor({ mode = "default" }: { mode?: ThemeScreenMode }): React.JSX.Element {
            return (
                <ChatPhotoEditor
                    screen={useThemeScreen(mode, room)}
                    photo={prepared}
                    onBack={jest.fn()}
                    onSaved={onSaved}
                />
            );
        }

        beforeEach(() => {
            prepared = {
                blob: new Blob([new Uint8Array(500)]),
                width: 2000,
                height: 1000,
                blurhash: BLURHASH,
                bitmap: fakeBitmap(2000, 1000),
            };
            onSaved = jest.fn();
            room = new Room("!editor:example.org", client, "@me:example.org");
            jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
            jest.spyOn(client, "uploadContent").mockResolvedValue({ content_uri: "mxc://gua.global/new" });
            jest.spyOn(client, "setAccountData").mockResolvedValue({});
            jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$sent" });
            HTMLElement.prototype.setPointerCapture = jest.fn();
            window.PointerEvent ??= FakePointerEvent as unknown as typeof PointerEvent;
        });

        const stored = (): Promise<Record<string, unknown> | undefined> => idbLoad("account", PHOTO_KEY);

        it("names its controls for screen readers", () => {
            render(<Editor />, withClientContextRenderOptions(client));
            expect(screen.getByRole("radiogroup", { name: "Preview appearance" })).toBeInTheDocument();
            expect(screen.getByRole("slider", { name: "Dim in dark mode" })).toHaveAttribute("aria-valuetext", "35%");
        });

        it("draws its sample bubbles in the appearance it previews, not the app's", () => {
            const { container } = render(<Editor />, withClientContextRenderOptions(client));
            const preview = container.querySelector(".mx_GuaThemePreview");
            expect(preview).toHaveClass("cpd-theme-light");
            fireEvent.change(screen.getByRole("slider", { name: "Dim in dark mode" }), { target: { value: "50" } });
            expect(preview).toHaveClass("cpd-theme-dark");
            expect(preview).not.toHaveClass("cpd-theme-light");
            fireEvent.click(screen.getByRole("radio", { name: "Light" }));
            expect(preview).toHaveClass("cpd-theme-light");
        });

        it("keeps the default's photo on this device with the nudged placement and the dim, previewing the dim in dark", async () => {
            render(<Editor />, withClientContextRenderOptions(client));
            expect(screen.getByText(/^This photo stays on this device/)).toBeInTheDocument();
            expect(screen.queryByText("Background photos are not end-to-end encrypted.")).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: "Move the photo left" }));
            fireEvent.click(screen.getByRole("button", { name: "Move the photo up" }));
            fireEvent.change(screen.getByRole("slider", { name: "Dim in dark mode" }), { target: { value: "50" } });
            expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(await stored()).toEqual(
                expect.objectContaining({
                    blob: expect.any(Blob),
                    w: 2000,
                    h: 1000,
                    dim: 50,
                    align: { x: 600, y: 600 },
                }),
            );
            expect(client.uploadContent).not.toHaveBeenCalled();
            expect(client.setAccountData).not.toHaveBeenCalled();
        });

        it("moves the photo with a drag, against the overflow it has", async () => {
            jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
                width: 300,
                height: 300,
            } as DOMRect);
            const { container } = render(<Editor />, withClientContextRenderOptions(client));
            const frame = container.querySelector(".mx_GuaPhotoEditor_frame")!;
            fireEvent.pointerDown(frame, { clientX: 100, clientY: 100, pointerId: 1 });
            fireEvent.pointerMove(frame, { clientX: 130, clientY: 160, pointerId: 1 });
            fireEvent.pointerUp(frame, { pointerId: 1 });
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(await stored()).toEqual(expect.objectContaining({ align: { x: 400, y: 500 } }));
        });

        it("uploads a chat's photo and sends it to the chat", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            expect(screen.getByText("Background photos are not end-to-end encrypted.")).toBeInTheDocument();
            expect(screen.queryByText(/^This photo stays on this device/)).toBeNull();
            fireEvent.click(screen.getByRole("button", { name: "Set" }));
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(client.uploadContent).toHaveBeenCalledWith(prepared.blob, {
                type: "image/jpeg",
                includeFilename: false,
            });
            expect(JSON.stringify(jest.mocked(client.sendStateEvent).mock.calls[0][2])).toBe(
                '{"kind":"photo","photo":{"align":{"x":500,"y":500},"blurhash":"' +
                    BLURHASH +
                    '","dim":35,"h":1000,"mimetype":"image/jpeg","size":500,"url":"mxc://gua.global/new","w":2000},"v":1}',
            );
            expect(await stored()).toBeUndefined();
            expect(client.setAccountData).not.toHaveBeenCalled();
        });

        it("closes the photo once it is gone", async () => {
            jest.useFakeTimers();
            try {
                const { unmount } = render(<Editor />, withClientContextRenderOptions(client));
                expect(prepared.bitmap.close).not.toHaveBeenCalled();
                unmount();
                act(() => jest.runOnlyPendingTimers());
                expect(prepared.bitmap.close).toHaveBeenCalled();
            } finally {
                jest.useRealTimers();
            }
        });
    });
});
