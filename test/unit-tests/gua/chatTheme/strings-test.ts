/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import en from "../../../../src/i18n/strings/en_EN.json";
import es from "../../../../src/i18n/strings/es.json";
import fr from "../../../../src/i18n/strings/fr.json";
import ptBR from "../../../../src/i18n/strings/pt_BR.json";

type Strings = { [key: string]: string | Strings };

function flatten(strings: Strings, prefix = ""): [string, string][] {
    return Object.entries(strings).flatMap(([key, value]): [string, string][] =>
        typeof value === "string" ? [[prefix + key, value]] : flatten(value, `${prefix}${key}|`),
    );
}

const placeholders = (value: string): string[] => (value.match(/%\(\w+\)s/g) ?? []).sort();

describe("chat theme strings", () => {
    const english = new Map(flatten(en.gua.chat_theme));

    it.each([
        ["Brazilian Portuguese", ptBR.gua.chat_theme],
        ["Spanish", es.gua.chat_theme],
        ["French", fr.gua.chat_theme],
    ])("have the same keys and placeholders in %s as in English", (_, strings) => {
        const translated = new Map(flatten(strings));
        expect([...translated.keys()].sort()).toEqual([...english.keys()].sort());
        for (const [key, value] of translated) {
            expect([key, value.trim() === ""]).toEqual([key, false]);
            expect([key, placeholders(value)]).toEqual([key, placeholders(english.get(key)!)]);
        }
    });

    it("keep French punctuation on the line of the word before it", () => {
        const breakable = flatten(fr.gua.chat_theme).filter(([, value]) => /[^\u00a0][?!:](\s|$)/.test(value));
        expect(breakable).toEqual([]);
    });
});
