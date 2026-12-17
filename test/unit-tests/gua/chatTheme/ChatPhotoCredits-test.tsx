/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { render, screen, within } from "jest-matrix-react";

import { artworksIn, PHOTO_LICENCE_URLS } from "../../../../src/gua/chatTheme/model/artworks";
import { ChatPhotoCredits } from "../../../../src/gua/chatTheme/ui/ChatPhotoCredits";

// Jest maps every image to the same string, so the files get names here.
jest.mock("../../../../src/gua/chatTheme/model/artworkAssets", () => {
    const url = (id: string, dark: boolean): string =>
        id === "photo-lencois-lagoon" ? `${id}-${dark ? "dark" : "light"}.webp` : `${id}.webp`;
    return { stillUrl: url, thumbnailUrl: url };
});

const LENCOIS = "photo-lencois-lagoon";

describe("ChatPhotoCredits", () => {
    afterEach(() => document.body.classList.remove("cpd-theme-dark"));

    const rows = (): HTMLElement[] => {
        render(<ChatPhotoCredits onBack={jest.fn()} />);
        return screen.getAllByRole("listitem");
    };
    const thumbnails = (row: HTMLElement): (string | null)[] =>
        Array.from(row.querySelectorAll("img.mx_GuaWallpaper_still"), (img) => img.getAttribute("src"));

    it("says once, above the list, how the photos were changed", () => {
        rows();
        const note = screen.getByText("Cropped and resized for phones.");
        expect(note.nextElementSibling).toBe(screen.getByRole("list"));
    });

    it("credits a photo with one file in one unmarked row, with links that name it", () => {
        const photos = artworksIn("photos");
        const all = rows();
        expect(all).toHaveLength(photos.length);
        photos.forEach(({ id, credit }, index) => {
            if (id === LENCOIS) return;
            const row = within(all[index]);
            const name = all[index].querySelector(".mx_GuaPhotoCredits_name")!.textContent;
            expect(all[index].textContent!.startsWith(`${name}Photo: ${credit!.author}`)).toBe(true);
            expect(thumbnails(all[index])).toEqual([`${id}.webp`]);
            const licence = row.getByRole("link", { name: `${name}, ${credit!.licence}` });
            expect(licence).toHaveTextContent(credit!.licence);
            expect(licence).toHaveAttribute("href", PHOTO_LICENCE_URLS[credit!.licence]);
            expect(licence).toHaveAttribute("target", "_blank");
            expect(licence.getAttribute("rel")).toContain("noopener");
            const source = row.queryByRole("link", { name: `${name}, Source` });
            expect(source?.getAttribute("href")).toBe(credit!.sourceUrl);
        });
    });

    it.each([false, true])("credits both files of a photo that has two, whatever the appearance, dark %s", (dark) => {
        document.body.classList.toggle("cpd-theme-dark", dark);
        const [row, next] = rows();
        expect(row).toHaveTextContent(
            /^Lençóis MaranhensesLightPhoto: Gerda ArendtCC0 1.0SourceDarkPhoto: Gerda ArendtCC0 1.0Source$/,
        );
        expect(thumbnails(row)).toEqual([`${LENCOIS}-light.webp`, `${LENCOIS}-dark.webp`]);
        // Only a dark appearance dims a photo, so the light thumbnail has no scrim.
        const files = Array.from(row.querySelectorAll(".mx_GuaPhotoCredits_file"));
        expect(files.map((file) => !!file.querySelector(".mx_GuaWallpaper_scrim"))).toEqual([false, true]);
        expect(!!next.querySelector(".mx_GuaWallpaper_scrim")).toBe(dark);

        const link = (name: string): string | null => within(row).getByRole("link", { name }).getAttribute("href");
        expect(link("Lençóis Maranhenses, Light, Source")).toContain("Lagoon_in_curved_sanddunes");
        expect(link("Lençóis Maranhenses, Dark, Source")).toContain("Sand_dunes_before_sunset");
        expect(link("Lençóis Maranhenses, Light, CC0 1.0")).toBe(PHOTO_LICENCE_URLS["CC0 1.0"]);
        expect(link("Lençóis Maranhenses, Dark, CC0 1.0")).toBe(PHOTO_LICENCE_URLS["CC0 1.0"]);
    });
});
