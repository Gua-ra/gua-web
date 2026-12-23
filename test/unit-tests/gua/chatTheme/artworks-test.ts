/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import manifest from "../../../../res/img/gua/wallpapers/manifest.json";
import licensedThumbnails from "../../../../res/img/gua/wallpapers/licensed-thumbnails.json";
import {
    type Artwork,
    ARTWORK_ALIASES,
    ARTWORKS,
    artworksIn,
    darkDim,
    findArtwork,
    getArtwork,
    isArtworkAvailable,
    isLive,
    PHOTO_LICENCE_URLS,
    type PhotoCredit,
    type PhotoLicence,
} from "../../../../src/gua/chatTheme/model/artworks";
import { plateUrl } from "../../../../src/gua/chatTheme/model/artworkAssets";
import { decodeChatTheme, encodeChatTheme } from "../../../../src/gua/chatTheme/model/codec";
import { photoCredit } from "../../../../src/gua/chatTheme/model/types";
import { BUBBLE_IDS } from "../../../../src/gua/chatTheme/model/bubbles";
import { ARTWORK_NAMES, BUBBLE_NAMES, PRESET_NAMES } from "../../../../src/gua/chatTheme/model/names";
import { ORIGINAL_TEN, PRESET_IDS } from "../../../../src/gua/chatTheme/model/presets";
import { LIVE_SHADERS } from "../../../../src/gua/chatTheme/live/liveShaders";
import en from "../../../../src/i18n/strings/en_EN.json";
import es from "../../../../src/i18n/strings/es.json";
import fr from "../../../../src/i18n/strings/fr.json";
import ptBR from "../../../../src/i18n/strings/pt_BR.json";

const ROOT = path.resolve(__dirname, "../../../..");
const WALLPAPERS = path.join(ROOT, "res/img/gua/wallpapers");
const SHADERS = path.join(ROOT, "src/gua/chatTheme/live/shaders");

const sha256 = (file: string): string => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const SMILING = "photo-maned-wolf-smiling";
const LENCOIS = "photo-lencois-lagoon";
/** Restricted files live in the private store, never in the source tree. */
const committed = manifest.artworks.filter((a) => !("restricted" in a));
const photoIds = manifest.artworks.filter((a) => a.section === "photos").map((a) => a.id);

function plateFiles(artwork: { files: Record<string, string | undefined> }): string[] {
    const { plate_light: light, plate_dark: dark } = artwork.files;
    return [light, dark].filter((file) => file !== undefined);
}

function lookup(key: string, strings: object = en): unknown {
    return key.split("|").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], strings);
}

describe("artworks", () => {
    it("match the manifest shared with the apps", () => {
        expect(
            ARTWORKS.map((a) => ({
                id: a.id,
                section: a.section,
                live: isLive(a),
                anchor: a.anchor,
                fallback_preset: a.fallback,
                bubble: { light: a.bubble, dark: "bubbleDark" in a ? a.bubbleDark : a.bubble },
                still_time: "stillTime" in a ? a.stillTime : undefined,
                restricted: "restricted" in a ? a.restricted : undefined,
            })),
        ).toEqual(
            manifest.artworks.map((a) => ({
                id: a.id,
                section: a.section,
                live: a.live,
                anchor: a.anchor,
                fallback_preset: a.fallback_preset,
                bubble: a.bubble,
                still_time: "still_time" in a ? a.still_time : undefined,
                restricted: "restricted" in a ? a.restricted : undefined,
            })),
        );
    });

    it("show each retired id as the listed artwork that the manifest names", () => {
        expect(Object.fromEntries(ARTWORK_ALIASES)).toEqual(manifest.aliases);
        const listed = manifest.artworks.map((a) => a.id);
        for (const [retired, current] of ARTWORK_ALIASES) {
            expect([retired, listed.includes(retired), listed.includes(current)]).toEqual([retired, false, true]);
            expect(findArtwork(retired)).toBe(getArtwork(current));
        }
    });

    it("credit exactly the photos, as the manifest does", () => {
        const entry = (credit?: PhotoCredit): object | undefined =>
            credit && {
                author: credit.author,
                text: credit.text,
                licence: credit.licence,
                licence_url: PHOTO_LICENCE_URLS[credit.licence],
                source_url: credit.sourceUrl ?? null,
                modified: "cropped and resized",
            };
        expect(
            ARTWORKS.map((a: Artwork) => ({
                id: a.id,
                credit: entry(a.credit),
                credit_dark: entry(a.creditDark),
            })),
        ).toEqual(
            manifest.artworks.map((a) => ({
                id: a.id,
                credit: "credit" in a ? a.credit : undefined,
                credit_dark: "credit_dark" in a ? a.credit_dark : undefined,
            })),
        );
        expect(PHOTO_LICENCE_URLS).toEqual({
            "CC0 1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
            "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
            "All rights reserved":
                "https://github.com/Gua-ra/gua-android/blob/develop/tools/wallpapers/licenses/LicenseRef-Gabriel-Bonfa-Photo.txt",
        });
    });

    it("credit the photo that the appearance shows", () => {
        const source = (dark: boolean): string | undefined =>
            photoCredit({ kind: "art", art: LENCOIS }, dark)?.sourceUrl;
        expect(source(false)).toContain("Lagoon_in_curved_sanddunes");
        expect(source(true)).toContain("Sand_dunes_before_sunset");
        for (const dark of [false, true]) {
            expect(photoCredit({ kind: "art", art: "photo-ipe" }, dark)).toBe(getArtwork("photo-ipe").credit);
            expect(photoCredit({ kind: "art", art: "guara" }, dark)).toBeUndefined();
        }
    });

    it("keep the photos in their own section, with one still or one for each appearance", () => {
        for (const artwork of manifest.artworks) {
            const isPhoto = artwork.section === "photos";
            expect([artwork.id, "credit" in artwork, artwork.id.startsWith("photo-")]).toEqual([
                artwork.id,
                isPhoto,
                isPhoto,
            ]);
            const { light, dark } = artwork.files;
            const still = isPhoto && light === dark ? `${artwork.id}.webp` : undefined;
            expect(light).toBe(still ?? `${artwork.id}-light.webp`);
            expect(dark).toBe(still ?? `${artwork.id}-dark.webp`);
        }
        const ownDarkCredit = manifest.artworks.filter((a) => "credit_dark" in a);
        expect(ownDarkCredit.filter((a) => a.files.light === a.files.dark)).toEqual([]);
        expect(artworksIn("photos").map((a) => a.id)).toEqual(photoIds.filter((id) => id !== SMILING));
    });

    it("restrict only Smiling Maned Wolf, whose files stay out of the source tree but for their sha256", () => {
        expect(ARTWORKS.filter((a: Artwork) => a.restricted).map((a) => a.id)).toEqual([SMILING]);
        const restricted = manifest.artworks.filter((a) => "restricted" in a);
        for (const artwork of restricted) {
            for (const file of [artwork.files.light, artwork.files.dark]) {
                expect(fs.existsSync(path.join(WALLPAPERS, file))).toBe(false);
                expect(fs.existsSync(path.join(WALLPAPERS, "thumbnails", file))).toBe(false);
            }
        }
        expect(Object.keys(licensedThumbnails)).toEqual([...new Set(restricted.map((a) => a.files.light))]);
    });

    it("leave out a restricted artwork without the private store, keeping it on the wire", () => {
        const smiling = getArtwork(SMILING);
        expect(isArtworkAvailable(smiling)).toBe(false);
        expect(isArtworkAvailable(getArtwork("photo-maned-wolf-standing"))).toBe(true);
        expect(artworksIn("photos").map((a) => a.id)).not.toContain(SMILING);
        expect(photoCredit({ kind: "art", art: SMILING }, false)).toBeUndefined();
        const content = {
            art: SMILING,
            bubble: "blue",
            bubble_dark: "purple",
            fallback_preset: "mint",
            kind: "art",
            v: 1,
        };
        expect(encodeChatTheme(decodeChatTheme(content))).toEqual(content);
    });

    it("offer a restricted artwork with its credit once its files are staged", async () => {
        await jest.isolateModulesAsync(async () => {
            const urls = { light: "smiling.webp", dark: "smiling.webp" };
            jest.doMock("../../../../src/gua/chatTheme/model/licensedArtworkAssets", () => ({
                LICENSED_STILLS: { [SMILING]: urls },
                LICENSED_THUMBNAILS: { [SMILING]: urls },
            }));
            const staged = await import("../../../../src/gua/chatTheme/model/artworks");
            const assets = await import("../../../../src/gua/chatTheme/model/artworkAssets");
            const types = await import("../../../../src/gua/chatTheme/model/types");
            expect(staged.isArtworkAvailable(staged.getArtwork(SMILING))).toBe(true);
            expect(staged.artworksIn("photos").map((a) => a.id)).toEqual(photoIds);
            expect(types.photoCredit({ kind: "art", art: SMILING }, true)).toEqual(getArtwork(SMILING).credit);
            expect([assets.stillUrl(SMILING, true), assets.thumbnailUrl(SMILING, false)]).toEqual([
                "smiling.webp",
                "smiling.webp",
            ]);
        });
    });

    it("dim a photo in dark mode like a user's own photo, and no other artwork", () => {
        for (const artwork of ARTWORKS) {
            expect([artwork.id, darkDim(artwork)]).toEqual([artwork.id, artwork.section === "photos" ? 35 : undefined]);
        }
    });

    it("ship every still and plate in the manifest unchanged, and nothing else", () => {
        const expected = new Set(["manifest.json", manifest.noise.file]);
        for (const artwork of committed) {
            const plates = plateFiles(artwork);
            expect([[], [`${artwork.id}-plate-light.webp`, `${artwork.id}-plate-dark.webp`]]).toContainEqual(plates);
            for (const file of [artwork.files.light, artwork.files.dark, ...plates]) {
                expected.add(file);
                expect([file, sha256(path.join(WALLPAPERS, file))]).toEqual([
                    file,
                    artwork.sha256[file as keyof typeof artwork.sha256],
                ]);
            }
        }
        expect(sha256(path.join(WALLPAPERS, manifest.noise.file))).toBe(manifest.noise.sha256);
        // An official build stages the restricted files in `licensed`, which git ignores.
        expect(new Set(fs.readdirSync(WALLPAPERS).filter((name) => name !== "licensed"))).toEqual(
            new Set([...expected, "thumbnails", "licenses", "licensed-thumbnails.json", "THIRD_PARTY_NOTICES.md"]),
        );
    });

    it("have a thumbnail for every still, and nothing else", () => {
        const stills = new Set(committed.flatMap((a) => [a.files.light, a.files.dark]));
        expect(fs.readdirSync(path.join(WALLPAPERS, "thumbnails")).sort()).toEqual([...stills].sort());
    });

    it("draw the files the manifest lists in each appearance", () => {
        const module = fs.readFileSync(path.join(ROOT, "src/gua/chatTheme/model/artworkAssets.ts"), "utf8");
        const files = new Map(
            [...module.matchAll(/^import (\w+) from ".*\/wallpapers\/(.+)";$/gm)].map(([, name, file]) => [name, file]),
        );
        const drawn = [...module.matchAll(/^ {4}"(.+)": \{ light: (\w+), dark: (\w+) \},$/gm)].map(
            ([, id, light, dark]) => [id, files.get(light), files.get(dark)],
        );
        expect(drawn).toEqual([
            ...committed.map((a) => [a.id, a.files.light, a.files.dark]),
            ...committed.map((a) => [a.id, `thumbnails/${a.files.light}`, `thumbnails/${a.files.dark}`]),
            ...committed.filter((a) => plateFiles(a).length).map((a) => [a.id, ...plateFiles(a)]),
        ]);
        for (const artwork of ARTWORKS) {
            const hasPlate = manifest.artworks.some((a) => a.id === artwork.id && plateFiles(a).length > 0);
            for (const dark of [false, true]) {
                expect([artwork.id, plateUrl(artwork.id, dark) !== undefined]).toEqual([artwork.id, hasPlate]);
            }
        }
    });

    it("list every photo file in the notices, next to its licence text, and no other", () => {
        const notices = fs.readFileSync(path.join(WALLPAPERS, "THIRD_PARTY_NOTICES.md"), "utf8");
        const terms = (licence: PhotoLicence): string =>
            licence === "All rights reserved"
                ? "licenses/LicenseRef-Gabriel-Bonfa-Photo.txt"
                : PHOTO_LICENCE_URLS[licence];
        const rows = new Map(
            [...notices.matchAll(/^\| `(photo-.+?\.webp)` .*$/gm)].map(([row, file]): [string, string] => [file, row]),
        );
        const credits = new Map<string, PhotoCredit>();
        for (const { id, files } of manifest.artworks) {
            const { credit, creditDark } = findArtwork(id)!;
            if (!credit) continue;
            credits.set(files.dark, creditDark ?? credit);
            credits.set(files.light, credit);
        }
        expect([...rows.keys()].sort()).toEqual([...credits.keys()].sort());
        for (const [file, credit] of credits) {
            const row = rows.get(file);
            expect(row).toContain(`| ${credit.author} `);
            expect(row).toContain(`[${credit.licence}](${terms(credit.licence)})`);
            expect(row).toContain(credit.sourceUrl ?? "");
        }
        expect(fs.readdirSync(path.join(WALLPAPERS, "licenses")).sort()).toEqual([
            "CC-BY-4.0.txt",
            "CC0-1.0.txt",
            "LicenseRef-Gabriel-Bonfa-Photo.txt",
        ]);
    });

    it("credit Smiling Maned Wolf in the words its licence requires", () => {
        expect(getArtwork("photo-maned-wolf-smiling").credit).toEqual({
            author: "Gabriel Bonfa",
            text: "Foto: Gabriel Bonfa",
            licence: "All rights reserved",
        });
        expect(ARTWORKS.filter((a: Artwork) => a.credit?.text).map((a) => a.id)).toEqual([SMILING]);
        for (const strings of [en, ptBR, es, fr]) {
            expect(lookup("gua|chat_theme|photo_licence_all_rights_reserved", strings)).toEqual(expect.any(String));
            expect(lookup(ARTWORK_NAMES["photo-maned-wolf-smiling"], strings)).toEqual(expect.any(String));
        }
        const notice = path.join(WALLPAPERS, "licenses/LicenseRef-Gabriel-Bonfa-Photo.txt");
        expect(fs.readFileSync(notice, "utf8")).toContain('Credit: "Foto: Gabriel Bonfa"');
        // The same bytes as the notice in gua-android and gua-ios.
        expect(sha256(notice)).toBe("4af3f54c9b72958461d9af41f992fef91710bd798e36daece041e5e5c2d188e7");
    });

    it("fall back to one of the presets every build knows", () => {
        for (const artwork of ARTWORKS) expect(ORIGINAL_TEN).toContain(artwork.fallback);
    });

    it("have one shader per live artwork", () => {
        const live = ARTWORKS.filter(isLive).map((a) => a.id);
        expect([...LIVE_SHADERS.keys()].sort()).toEqual([...live].sort());
        expect(
            fs
                .readdirSync(SHADERS)
                .filter((f) => f.endsWith(".frag"))
                .sort(),
        ).toEqual(live.map((id) => `${id}.frag`).sort());
    });

    it("read a plate in exactly the shaders of the artworks that list one", () => {
        const reading = ARTWORKS.filter(isLive)
            .map((a) => a.id)
            .filter((id) => fs.readFileSync(path.join(SHADERS, `${id}.frag`), "utf8").includes("sampler2D u_plate"));
        expect(reading).toEqual(manifest.artworks.filter((a) => plateFiles(a).length > 0).map((a) => a.id));
    });

    it("name every artwork, preset and bubble", () => {
        for (const artwork of ARTWORKS) expect(lookup(ARTWORK_NAMES[artwork.id])).toEqual(expect.any(String));
        for (const preset of PRESET_IDS) expect(lookup(PRESET_NAMES[preset])).toEqual(expect.any(String));
        for (const bubble of BUBBLE_IDS) expect(lookup(BUBBLE_NAMES[bubble])).toEqual(expect.any(String));
        expect(lookup(ARTWORK_NAMES.guara)).toBe("Guará");
    });

    it("have no names but the artworks', in each of Gua's languages", () => {
        const keys = ARTWORKS.map((a) => ARTWORK_NAMES[a.id].split("|").at(-1));
        for (const strings of [en, ptBR, es, fr]) {
            expect(Object.keys(lookup("gua|chat_theme|art", strings) as object).sort()).toEqual([...keys].sort());
            expect(lookup(ARTWORK_NAMES[LENCOIS], strings)).toBe("Lençóis Maranhenses");
        }
    });
});
