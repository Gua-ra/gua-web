/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { gifSearchPlaceholder, isAllowedGifUrl } from "../../../../src/gua/expressions/gifs";
import { type GifService, parseGifService } from "../../../../src/gua/expressions/gifService";
import * as languageHandler from "../../../../src/languageHandler";

const SERVICE = {
    v: 1,
    id: "gua",
    name: "Gua",
    base_url: "https://gifs.example.org/v1/",
    media_hosts: ["gifs.example.org"],
    search_placeholder: { "en": "Search GIFs here", "pt-BR": "Buscar GIFs aqui" },
    attribution: { text: "GIFs by Gua", url: "https://gifs.example.org/about" },
};

function parse(changes: Record<string, unknown> = {}): GifService | undefined {
    return parseGifService({ ...SERVICE, ...changes });
}

describe("parseGifService", () => {
    afterEach(() => jest.restoreAllMocks());

    it("reads the example in the contract", () => {
        expect(parse()).toEqual({
            baseUrl: "https://gifs.example.org/v1/",
            description: {
                id: "gua",
                name: "Gua",
                searchPlaceholder: { "en": "Search GIFs here", "pt-br": "Buscar GIFs aqui" },
                attribution: { text: "GIFs by Gua", url: "https://gifs.example.org/about" },
                allowedHosts: ["gifs.example.org", "gifs.example.org"],
            },
        });
    });

    it("needs only the required fields, and ignores the ones it does not know", () => {
        const { search_placeholder: _placeholder, attribution: _attribution, ...required } = SERVICE;
        const description = {
            id: "gua",
            name: "Gua",
            searchPlaceholder: {},
            allowedHosts: ["gifs.example.org", "gifs.example.org"],
        };
        expect(parseGifService(required)?.description).toEqual(description);
        expect(parse({ search_placeholder: null, attribution: null, extra: 1 })?.description).toEqual(description);
    });

    it.each([undefined, null, "gua", [SERVICE], {}])("refuses %j", (json) => {
        expect(parseGifService(json)).toBeUndefined();
    });

    it.each(["v", "id", "name", "base_url", "media_hosts"])("refuses it without %s", (field) => {
        expect(parse({ [field]: undefined })).toBeUndefined();
        expect(parse({ [field]: null })).toBeUndefined();
    });

    it.each([0, 2, "1", true])("refuses version %j", (v) => {
        expect(parse({ v })).toBeUndefined();
    });

    it("accepts an id of 1 to 32 characters", () => {
        for (const id of ["a", "0", "gua.gifs_2-b", "a".repeat(32)]) expect(parse({ id })?.description.id).toBe(id);
    });

    it.each(["", "Gua", ".gua", "-gua", "g ua", "gua\n", "guá", "a".repeat(33), 7])("refuses the id %j", (id) => {
        expect(parse({ id })).toBeUndefined();
    });

    it("refuses the id of the KLIPY client", () => {
        expect(parse({ id: "klipy" })).toBeUndefined();
        expect(parse({ id: "klipy2" })).toBeDefined();
    });

    it("accepts a name of 1 to 40 characters", () => {
        expect(parse({ name: "G" })).toBeDefined();
        expect(parse({ name: "😺".repeat(40) })).toBeDefined();
        for (const name of ["", " ", "G".repeat(41), 1]) expect(parse({ name })).toBeUndefined();
    });

    it("adds a missing final slash to the base URL", () => {
        expect(parse({ base_url: "https://gifs.example.org" })?.baseUrl).toBe("https://gifs.example.org/");
        expect(parse({ base_url: "https://gifs.example.org/v1" })?.baseUrl).toBe("https://gifs.example.org/v1/");
    });

    it.each([
        "",
        "gifs.example.org/v1/",
        "http://gifs.example.org/v1/",
        "ftp://gifs.example.org/v1/",
        "https:gifs.example.org",
        "https:///v1/",
        "https://user@gifs.example.org/v1/",
        "https://user:pass@gifs.example.org/v1/",
        "https://@gifs.example.org/v1/",
        "https://gifs.example.org/v1/?",
        "https://gifs.example.org/v1/?key=1",
        "https://gifs.example.org/v1/#",
        "https://gifs.example.org/v1/#top",
        " https://gifs.example.org/v1/",
        "https:\\\\gifs.example.org\\v1",
        "https://gifs.example.org:99999/",
        7,
    ])("refuses the base URL %j", (baseUrl) => {
        expect(parse({ base_url: baseUrl })).toBeUndefined();
    });

    it("accepts 1 to 4 media hosts, with or without a port", () => {
        const mediaHosts = ["Media.example.org", "a.example.org:8443", "b.example.org:443", "192.0.2.1"];
        expect(parse({ media_hosts: mediaHosts })?.description.allowedHosts).toEqual([
            "gifs.example.org",
            "media.example.org",
            "a.example.org:8443",
            "b.example.org",
            "192.0.2.1",
        ]);
    });

    it.each([
        [[]],
        [["a.org", "b.org", "c.org", "d.org", "e.org"]],
        [["*.example.org"]],
        [["*"]],
        [["https://gifs.example.org"]],
        [["//gifs.example.org"]],
        [["gifs.example.org/"]],
        [["gifs.example.org/m"]],
        [["gifs.example.org?"]],
        [["user@gifs.example.org"]],
        [["gifs.example.org:"]],
        [["gifs.example.org:99999"]],
        [["gifs example.org"]],
        [["gifs.example.org", ""]],
        [["gifs.example.org", 7]],
        ["gifs.example.org"],
        [{ 0: "gifs.example.org" }],
    ])("refuses the media hosts %j", (mediaHosts) => {
        expect(parse({ media_hosts: mediaHosts })).toBeUndefined();
    });

    it.each(["Search", ["Search"], { en: 1 }, { en: null }])("refuses the search placeholder %j", (placeholder) => {
        expect(parse({ search_placeholder: placeholder })).toBeUndefined();
    });

    it("picks the placeholder of the exact language, then of the language, then the app's own", () => {
        const language = jest.spyOn(languageHandler, "getCurrentLanguage");
        const placeholder = (texts: Record<string, string>): string =>
            gifSearchPlaceholder(parse({ search_placeholder: texts })!.description);

        language.mockReturnValue("pt-br");
        expect(placeholder({ "pt": "Pesquisar", "pt-BR": "Buscar" })).toBe("Buscar");
        expect(placeholder({ "pt": "Pesquisar", "pt-PT": "Procurar" })).toBe("Pesquisar");
        expect(placeholder({ "en": "Find", "pt-PT": "Procurar" })).toBe("Search GIFs");
        expect(placeholder({ "pt-BR": "" })).toBe("Search GIFs");
        expect(placeholder({ "pt": "Pesquisar", "pt-BR": " " })).toBe("Pesquisar");
        language.mockReturnValue("en");
        expect(placeholder({})).toBe("Search GIFs");
    });

    it("accepts an attribution without a link", () => {
        expect(parse({ attribution: { text: "GIFs by Gua" } })?.description.attribution).toEqual({
            text: "GIFs by Gua",
        });
        expect(parse({ attribution: { text: "a".repeat(80), url: null } })).toBeDefined();
    });

    it.each([
        "GIFs by Gua",
        {},
        { text: "" },
        { text: "a".repeat(81) },
        { url: "https://gifs.example.org/about" },
        { text: "GIFs by Gua", url: "http://gifs.example.org/about" },
        { text: "GIFs by Gua", url: "javascript:alert(1)" },
        { text: "GIFs by Gua", url: "about" },
        { text: "GIFs by Gua", url: 7 },
    ])("refuses the attribution %j", (attribution) => {
        expect(parse({ attribution })).toBeUndefined();
    });

    describe("on the same computer", () => {
        const local = ["localhost:8787", "127.0.0.1:8787", "[::1]:8787", "10.0.2.2:8787"];

        it.each(local)("accepts http for %s in a build for development", (host) => {
            const service = parse({ base_url: `http://${host}/v1/`, media_hosts: [host] });
            expect(service?.baseUrl).toBe(`http://${host}/v1/`);
            expect(isAllowedGifUrl(`http://${host}/m/a/sm.webp`, service!.description)).toBe(true);
        });

        it.each(local)("refuses http for %s in a build for production", (host) => {
            const { description } = parse({ media_hosts: [host] })!;
            jest.replaceProperty(process, "env", { ...process.env, NODE_ENV: "production" });
            expect(parse({ base_url: `http://${host}/v1/`, media_hosts: [host] })).toBeUndefined();
            expect(isAllowedGifUrl(`http://${host}/m/a/sm.webp`, description)).toBe(false);
            expect(isAllowedGifUrl(`https://${host}/m/a/sm.webp`, description)).toBe(true);
        });
    });

    it("allows files from the media hosts only, by their exact host and port", () => {
        const { description } = parse({ media_hosts: ["media.example.org:8443"] })!;
        expect(isAllowedGifUrl("https://media.example.org:8443/m/a/sm.webp", description)).toBe(true);
        expect(isAllowedGifUrl("https://gifs.example.org/m/a/sm.webp", description)).toBe(true);
        expect(isAllowedGifUrl("https://media.example.org/m/a/sm.webp", description)).toBe(false);
        expect(isAllowedGifUrl("https://a.gifs.example.org/m/a/sm.webp", description)).toBe(false);
        expect(isAllowedGifUrl("http://gifs.example.org/m/a/sm.webp", description)).toBe(false);
    });

    it.each([
        "/_matrix/media/v3/download/example.org/abc",
        "/_matrix/media/v3/thumbnail/example.org/abc?width=1&height=1",
        "/m/../_matrix/media/v3/download/example.org/abc",
        "/%2e/_matrix/media/v3/download/example.org/abc",
    ])("refuses %s, as the service worker would add the access token on the homeserver", (path) => {
        const { description } = parse()!;
        expect(isAllowedGifUrl(`https://gifs.example.org${path}`, description)).toBe(false);
    });
});
