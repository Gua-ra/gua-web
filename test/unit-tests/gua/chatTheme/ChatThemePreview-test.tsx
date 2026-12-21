/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useEffect } from "react";
import { fireEvent, render, screen } from "jest-matrix-react";

import { SendPulse } from "../../../../src/gua/chatTheme/live/timing";
import { type ArtworkId, getArtwork } from "../../../../src/gua/chatTheme/model/artworks";
import { artworkTheme } from "../../../../src/gua/chatTheme/model/types";
import * as WallpaperLayerModule from "../../../../src/gua/chatTheme/render/WallpaperLayer";
import { ChatThemePreview } from "../../../../src/gua/chatTheme/ui/ChatThemePreview";

// Jest maps every image to the same string, so the files get names here.
jest.mock("../../../../src/gua/chatTheme/model/artworkAssets", () => ({
    stillUrl: (id: string, dark: boolean) =>
        id === "photo-ipe" ? "photo-ipe.webp" : `${id}-${dark ? "dark" : "light"}.webp`,
}));

const LENCOIS = "photo-lencois-lagoon";

describe("ChatThemePreview", () => {
    /** The files the preview loads without showing them. */
    let preloaded: HTMLImageElement[];

    beforeEach(() => {
        preloaded = [];
        jest.spyOn(window, "Image").mockImplementation(() => {
            const image = {} as HTMLImageElement;
            preloaded.push(image);
            return image;
        });
        jest.replaceProperty(getArtwork(LENCOIS), "creditDark", { author: "Dark Author", licence: "CC BY 4.0" });
    });

    afterEach(() => jest.restoreAllMocks());

    const preview = (id: ArtworkId, dark: boolean) => (
        <ChatThemePreview
            theme={artworkTheme(id)}
            appearance={{ dark, increasedContrast: false, reducedTransparency: false }}
            onPhotoCredits={jest.fn()}
        />
    );
    const shownFile = (container: HTMLElement) =>
        container.querySelector("img.mx_GuaWallpaper_still")!.getAttribute("src");

    it("changes a photo's file and credit together with its appearance", () => {
        const { container, rerender } = render(preview(LENCOIS, false));
        expect(shownFile(container)).toBe("photo-lencois-lagoon-light.webp");
        expect(screen.getByRole("button", { name: "Photo: Gerda Arendt · CC0 1.0" })).toBeInTheDocument();

        rerender(preview(LENCOIS, true));
        expect(shownFile(container)).toBe("photo-lencois-lagoon-dark.webp");
        expect(screen.getByRole("button", { name: "Photo: Dark Author · CC BY 4.0" })).toBeInTheDocument();
    });

    it.each([
        [false, "photo-lencois-lagoon-dark.webp"],
        [true, "photo-lencois-lagoon-light.webp"],
    ])("loads a photo's other file before the appearance changes, dark %s", (dark, other) => {
        render(preview(LENCOIS, dark));
        expect(preloaded.map((image) => image.src)).toEqual([other]);
    });

    it("loads no other file for a photo with one file or an artwork that is no photo", () => {
        render(preview("photo-ipe", false));
        render(preview("guara", false));
        expect(preloaded).toEqual([]);
    });

    it("plays the effect only from the play button, which says what the effect shows", () => {
        function MovingLayer({ live }: Parameters<typeof WallpaperLayerModule.WallpaperLayer>[0]): JSX.Element {
            useEffect(() => live?.onMotion?.("animating"), [live]);
            return <div />;
        }
        jest.spyOn(WallpaperLayerModule, "WallpaperLayer").mockImplementation(MovingLayer);
        const send = jest.spyOn(SendPulse.prototype, "send");
        render(
            <ChatThemePreview
                theme={artworkTheme("glacier-lake")}
                appearance={{ dark: false, increasedContrast: false, reducedTransparency: false }}
                live
            />,
        );

        const play = screen.getByRole("button", { name: "Play the wallpaper effect" });
        expect(play).toHaveAccessibleDescription("Shows how the wallpaper reacts when you send a message.");
        expect(send).not.toHaveBeenCalled();
        fireEvent.click(play);
        expect(send).toHaveBeenCalledTimes(1);
    });
});
