/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fixtures from "./fixtures/chat-theme-edit-fixtures.json";
import {
    canonical,
    decodeChatTheme,
    encodeWallpaper,
    isReadableContent,
} from "../../../../src/gua/chatTheme/model/codec";
import {
    applyEdit,
    assertWritable,
    type EditOptions,
    type ThemeEdit,
    wallpaperIdentity,
} from "../../../../src/gua/chatTheme/model/edit";
import { presetTheme, type Wallpaper } from "../../../../src/gua/chatTheme/model/types";

type Json = Record<string, unknown>;

interface EditCase {
    name: string;
    target?: string;
    current?: Json | null;
    current_json?: string;
    default?: Json | null;
    edit: { bubbles?: { bubble: string | null; bubble_dark: string | null }; wallpaper?: Json };
    expected: Json;
}

interface IdentityCase {
    name: string;
    content?: Json | null;
    content_json?: string;
    expected?: string;
    same_as?: Json;
    differs_from?: Json;
}

function pickedWallpaper(keys: Json): Wallpaper {
    const { wallpaper } = decodeChatTheme({ ...keys, v: 1 });
    expect(encodeWallpaper(wallpaper)).toEqual(keys);
    return wallpaper;
}

function editOf(fixture: EditCase): ThemeEdit {
    const { bubbles, wallpaper } = fixture.edit;
    if (bubbles) return { kind: "bubbles", bubble: bubbles.bubble, bubbleDark: bubbles.bubble_dark };
    return { kind: "wallpaper", wallpaper: pickedWallpaper(wallpaper!) };
}

const currentOf = (fixture: EditCase): unknown =>
    fixture.current_json === undefined ? fixture.current : JSON.parse(fixture.current_json);

const contentOf = (fixture: IdentityCase): unknown =>
    fixture.content_json === undefined ? fixture.content : JSON.parse(fixture.content_json);

const roomOptions = (fixture: EditCase): EditOptions => ({
    target: "room",
    defaultContent: fixture.default ?? null,
    localDefaultPhoto: false,
});

const cases = fixtures.cases as EditCase[];
const runs = cases.flatMap((fixture) =>
    fixture.target === "room"
        ? [[`${fixture.name}, room`, fixture, roomOptions(fixture)] as const]
        : [
              [`${fixture.name}, room`, fixture, roomOptions(fixture)] as const,
              [`${fixture.name}, account`, fixture, { target: "account" } as EditOptions] as const,
          ],
);

describe("chat theme edits", () => {
    describe("write the shared cases", () => {
        it.each(runs)("%s", (_name, fixture, options) => {
            const written = applyEdit(currentOf(fixture), editOf(fixture), options);
            expect(JSON.stringify(written)).toBe(JSON.stringify(canonical(fixture.expected)));
        });
    });

    describe("give the shared wallpaper identities", () => {
        const identities = fixtures.identity_cases as IdentityCase[];
        const byName = (cases: IdentityCase[]): (readonly [string, IdentityCase])[] =>
            cases.map((c) => [c.name, c] as const);

        it.each(byName(identities.filter((c) => c.expected === "none")))("%s", (_name, fixture) => {
            expect(wallpaperIdentity(contentOf(fixture))).toBe("none");
        });

        it.each(byName(identities.filter((c) => c.same_as)))("%s, same as", (_name, fixture) => {
            expect(wallpaperIdentity(fixture.same_as)).toBe(wallpaperIdentity(contentOf(fixture)));
        });

        it.each(byName(identities.filter((c) => c.differs_from)))("%s, differs", (_name, fixture) => {
            expect(wallpaperIdentity(fixture.differs_from)).not.toBe(wallpaperIdentity(contentOf(fixture)));
        });

        it("covers every shared identity case", () => {
            expect(identities.every((c) => c.expected === "none" || c.same_as || c.differs_from)).toBe(true);
        });
    });

    it("starts a chat from no wallpaper and the default's bubbles while this device shows its own default photo", () => {
        const options: EditOptions = {
            target: "room",
            defaultContent: { v: 1, kind: "preset", preset: "aurora", bubble: "purple", bubble_dark: "pink" },
            localDefaultPhoto: true,
        };
        expect(applyEdit(null, { kind: "bubbles", bubble: "green", bubbleDark: null }, options)).toEqual({
            bubble: "green",
            kind: "none",
            v: 1,
        });
        expect(applyEdit(null, { kind: "wallpaper", wallpaper: { kind: "preset", preset: "mint" } }, options)).toEqual({
            bubble: "purple",
            bubble_dark: "pink",
            kind: "preset",
            preset: "mint",
            v: 1,
        });
    });

    it("writes a gallery theme whole and removes with empty content", () => {
        const current = { v: 2, kind: "hologram", bubble: "green" };
        const options: EditOptions = { target: "account" };
        expect(JSON.stringify(applyEdit(current, { kind: "theme", theme: presetTheme("sky", "blue") }, options))).toBe(
            '{"bubble":"blue","kind":"preset","preset":"sky","v":1}',
        );
        expect(applyEdit(current, { kind: "remove" }, options)).toEqual({});
    });

    it("refuses to write a photo whose url is not an mxc url", () => {
        const photo = { mimetype: "image/jpeg", w: 10, h: 10, size: 10 };
        expect(() =>
            assertWritable({ v: 1, kind: "photo", photo: { ...photo, url: "mxc://gua.global/a" } }),
        ).not.toThrow();
        expect(() => assertWritable({ v: 1, kind: "preset", preset: "sky" })).not.toThrow();
        expect(() =>
            assertWritable({ v: 1, kind: "photo", photo: { ...photo, url: "gua-local:default-photo/a" } }),
        ).toThrow();
        expect(() =>
            assertWritable({ v: 1, kind: "photo", photo: { ...photo, url: "https://example.org/a.jpg" } }),
        ).toThrow();
        expect(() => assertWritable({ v: 1, kind: "photo", photo: photo })).toThrow();
    });

    it("tells content it can read in full from content it shows only in part", () => {
        expect(isReadableContent(undefined)).toBe(true);
        expect(isReadableContent({})).toBe(true);
        expect(isReadableContent({ v: 1, kind: "none", bubble: "green" })).toBe(true);
        expect(isReadableContent({ v: 1, kind: "art", art: "glass-drops", fallback_preset: "blush" })).toBe(true);
        expect(isReadableContent({ v: 2, kind: "preset", preset: "sky" })).toBe(false);
        expect(isReadableContent({ v: 1, kind: "hologram", fallback_preset: "sky" })).toBe(false);
        expect(isReadableContent({ v: 1, kind: "art", art: "future-artwork", fallback_preset: "night" })).toBe(false);
        expect(isReadableContent({ v: 1, kind: "photo", photo: { url: "https://example.org/a.jpg" } })).toBe(false);
    });

    it("reads a retired artwork id that has a replacement, and no other unlisted id", () => {
        const isReadable = (art: unknown, v = 1): boolean =>
            isReadableContent({ v, kind: "art", art, fallback_preset: "sky" });
        expect(isReadable("photo-yukon-sun")).toBe(true);
        expect(isReadable("photo-yukon-sun", 2)).toBe(false);
        for (const art of ["Photo-Yukon-Sun", "river-bends", "constructor", ["photo-yukon-sun"]]) {
            expect([art, isReadable(art)]).toEqual([art, false]);
        }
    });
});
