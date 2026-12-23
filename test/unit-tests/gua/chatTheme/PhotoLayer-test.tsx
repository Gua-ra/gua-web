/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "core-js/stable/structured-clone";
import "fake-indexeddb/auto";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "jest-matrix-react";
import { type MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { PhotoLayer } from "../../../../src/gua/chatTheme/render/PhotoLayer";
import { type PhotoWallpaper } from "../../../../src/gua/chatTheme/model/types";
import { type ThemeScreenMode } from "../../../../src/gua/chatTheme/model/screenModel";
import { ChatPhotoEditor } from "../../../../src/gua/chatTheme/ui/ChatPhotoEditor";
import { type PreparedPhoto } from "../../../../src/gua/chatTheme/ui/photo/preparePhoto";
import { useThemeScreen } from "../../../../src/gua/chatTheme/ui/useThemeScreen";
import { idbClear, idbLoad, idbSave } from "../../../../src/utils/StorageAccess";
import { clearAllModals, stubClient, withClientContextRenderOptions } from "../../../test-utils";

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
        let onBack: jest.Mock;
        let onSaved: jest.Mock;
        let room: Room;

        function Editor({ mode = "default" }: { mode?: ThemeScreenMode }): React.JSX.Element {
            return (
                <ChatPhotoEditor
                    screen={useThemeScreen(mode, room)}
                    photo={prepared}
                    onBack={onBack}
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
            onBack = jest.fn();
            onSaved = jest.fn();
            room = new Room("!editor:example.org", client, "@me:example.org");
            jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(true);
            jest.spyOn(client, "uploadContent").mockResolvedValue({ content_uri: "mxc://gua.global/new" });
            jest.spyOn(client, "setAccountData").mockResolvedValue({});
            jest.spyOn(client, "sendStateEvent").mockResolvedValue({ event_id: "$sent" });
            HTMLElement.prototype.setPointerCapture = jest.fn();
            window.PointerEvent ??= FakePointerEvent as unknown as typeof PointerEvent;
        });

        afterEach(() => clearAllModals());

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
            expect(screen.getByText("This wallpaper is only visible on this device.")).toBeInTheDocument();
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
            expect(screen.queryByRole("dialog")).toBeNull();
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

        /** Presses Set in a chat and gives the confirmation it opens. */
        async function askToShare(): Promise<HTMLElement> {
            const set = screen.getByRole("button", { name: "Set" });
            await waitFor(() => expect(set).not.toHaveAttribute("aria-disabled", "true"));
            fireEvent.click(set);
            return screen.findByRole("dialog", { name: "Share this wallpaper?" });
        }

        const pressShare = (dialog: HTMLElement): void => {
            fireEvent.click(within(dialog).getByRole("button", { name: "Share wallpaper" }));
        };

        it("uploads a chat's photo and sends it to the chat only once Share wallpaper is pressed", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            expect(screen.queryByText("This wallpaper is only visible on this device.")).toBeNull();
            const dialog = await askToShare();
            expect(dialog).toHaveAccessibleDescription(
                "This photo will be shared with the chat without end-to-end encryption. " +
                    "Changing the wallpaper won’t delete the uploaded photo.",
            );
            expect(screen.getByRole("button", { name: "Set" })).toHaveAttribute("aria-disabled", "true");
            expect(client.uploadContent).not.toHaveBeenCalled();
            expect(client.sendStateEvent).not.toHaveBeenCalled();

            pressShare(dialog);
            pressShare(dialog);
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(client.uploadContent).toHaveBeenCalledTimes(1);
            expect(client.sendStateEvent).toHaveBeenCalledTimes(1);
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

        it("says who can open a shared photo in a part that starts closed", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            const dialog = await askToShare();
            const points = dialog.querySelectorAll("li");
            expect(Array.from(points, (point) => point.textContent)).toEqual([
                "Anyone signed in to Gua who has the photo’s link can open it.",
                "Server administrators can see it.",
                "People who join this chat later can see it.",
                "It stays on the server until an administrator deletes it. You can’t delete it yourself.",
            ]);
            expect(points[0]).not.toBeVisible();
            fireEvent.click(within(dialog).getByText("About photo privacy"));
            expect(points[0]).toBeVisible();

            fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
            await waitFor(() => expect(dialog).not.toBeInTheDocument());
            const again = await askToShare();
            expect(again.querySelector("li")).not.toBeVisible();
        });

        it.each([
            ["Cancel", (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Cancel" }).click()],
            ["Escape", (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: "Escape" })],
            [
                "a click outside",
                () => {
                    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 501);
                    screen.getByTestId("dialog-background").click();
                },
            ],
        ])("goes back to the editor as it was on %s, with nothing uploaded, and asks again", async (_, dismiss) => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            fireEvent.click(screen.getByRole("button", { name: "Move the photo left" }));
            fireEvent.change(screen.getByRole("slider", { name: "Dim in dark mode" }), { target: { value: "50" } });
            fireEvent.click(screen.getByRole("radio", { name: "Light" }));
            const dialog = await askToShare();
            act(() => void dismiss(dialog));
            await waitFor(() => expect(dialog).not.toBeInTheDocument());

            const set = screen.getByRole("button", { name: "Set" });
            await waitFor(() => expect(set).not.toHaveAttribute("aria-disabled", "true"));
            expect(client.uploadContent).not.toHaveBeenCalled();
            expect(client.sendStateEvent).not.toHaveBeenCalled();
            expect(onSaved).not.toHaveBeenCalled();
            expect(prepared.bitmap.close).not.toHaveBeenCalled();
            expect(screen.getByRole("slider", { name: "Dim in dark mode" })).toHaveValue("50");
            expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();

            pressShare(await askToShare());
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(jest.mocked(client.sendStateEvent).mock.calls[0][2]).toEqual(
                expect.objectContaining({ photo: expect.objectContaining({ dim: 50, align: { x: 600, y: 500 } }) }),
            );
        });

        it("keeps asking when the second click of a double click on Set lands outside the dialog", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            const dialog = await askToShare();
            await act(async () => screen.getByTestId("dialog-background").click());
            expect(dialog).toBeInTheDocument();
            pressShare(dialog);
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
        });

        it("shares nothing when the second click of a double click on Set lands on Share wallpaper", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            const dialog = await askToShare();
            const share = within(dialog).getByRole("button", { name: "Share wallpaper" });
            fireEvent.click(share, { detail: 2 });
            await act(async () => {});
            expect(dialog).toBeInTheDocument();
            expect(client.uploadContent).not.toHaveBeenCalled();
            fireEvent.click(share, { detail: 1 });
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
        });

        it("cannot be left with Cancel or Back while the photo uploads", async () => {
            let finish = (): void => {};
            jest.spyOn(client, "uploadContent").mockReturnValue(
                new Promise((resolve) => (finish = () => resolve({ content_uri: "mxc://gua.global/new" }))),
            );
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            const leave = [
                screen.getByRole("button", { name: "Cancel" }),
                screen.getByRole("button", { name: "Back" }),
            ];
            pressShare(await askToShare());
            await waitFor(() => expect(client.uploadContent).toHaveBeenCalled());
            for (const button of leave) {
                expect(button).toHaveAttribute("aria-disabled", "true");
                fireEvent.click(button);
            }
            expect(onBack).not.toHaveBeenCalled();
            finish();
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
        });

        it("uploads nothing when the permission is gone by the time Share wallpaper is pressed", async () => {
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            const dialog = await askToShare();
            jest.spyOn(room.currentState, "maySendStateEvent").mockReturnValue(false);
            pressShare(dialog);
            expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t change the background. Try again.");
            expect(client.uploadContent).not.toHaveBeenCalled();
            expect(client.sendStateEvent).not.toHaveBeenCalled();
            expect(onSaved).not.toHaveBeenCalled();
        });

        it("asks again after a refused theme change, then sends the photo it already uploaded", async () => {
            jest.spyOn(client, "sendStateEvent").mockRejectedValueOnce(new Error("forbidden"));
            render(<Editor mode="chat" />, withClientContextRenderOptions(client));
            pressShare(await askToShare());
            expect(await screen.findByRole("alert")).toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: "Move the photo up" }));
            pressShare(await askToShare());
            await waitFor(() => expect(onSaved).toHaveBeenCalled());
            expect(client.uploadContent).toHaveBeenCalledTimes(1);
            expect(client.sendStateEvent).toHaveBeenCalledTimes(2);
            expect(jest.mocked(client.sendStateEvent).mock.calls[1][2]).toEqual(
                expect.objectContaining({
                    photo: expect.objectContaining({ url: "mxc://gua.global/new", align: { x: 500, y: 600 } }),
                }),
            );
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
