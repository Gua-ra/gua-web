/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { GuaGifProvider } from "../../../../src/gua/expressions/guaGifProvider";
import { type GifService, parseGifService } from "../../../../src/gua/expressions/gifService";

const SERVICE: GifService = parseGifService({
    v: 1,
    id: "gua",
    name: "Gua",
    base_url: "https://gifs.example.org/v1/",
    media_hosts: ["media.example.org"],
})!;

function gif(slug: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const file = (extension: string): Record<string, unknown> => ({
        url: `https://media.example.org/m/${slug}/sm.${extension}`,
        width: 240,
        height: 120,
        size: 5000,
    });
    return {
        slug,
        title: `Title ${slug}`,
        type: "gif",
        file: { hd: {}, md: {}, sm: { webp: file("webp"), jpg: file("jpg") }, xs: {} },
        source: { credit: "Gua", licence: "LicenseRef-Gua-Made", attribution_required: false },
        ...extra,
    };
}

function page(items: unknown[], extra: Record<string, unknown> = {}): unknown {
    return { result: true, data: { data: items, current_page: 1, per_page: 30, has_next: false, ...extra } };
}

function respond(body: unknown, status = 200): jest.Mock {
    return jest.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
}

function client(fetchFn: jest.Mock): GuaGifProvider {
    return new GuaGifProvider(SERVICE, fetchFn, () => "pt-BR");
}

function requests(fetchFn: jest.Mock): [string, unknown][] {
    return fetchFn.mock.calls.map(([url, init]) => [url, JSON.parse(init.body)]);
}

describe("GuaGifProvider", () => {
    it("posts what is asked for, with nothing of it in the URL", async () => {
        const fetchFn = respond(page([gif("a")], { current_page: 2, has_next: true }));
        const provider = client(fetchFn);
        const result = await provider.search("olá", 2);
        await provider.trending(1);
        await provider.category("greetings", 3);

        expect(result.items.map((item) => item.id)).toEqual(["a"]);
        expect([result.page, result.hasNext]).toEqual([2, true]);
        expect(requests(fetchFn)).toEqual([
            ["https://gifs.example.org/v1/gifs/search", { q: "olá", page: 2, per_page: 30, locale: "pt-BR" }],
            ["https://gifs.example.org/v1/gifs/trending", { page: 1, per_page: 30, locale: "pt-BR" }],
            ["https://gifs.example.org/v1/gifs/category", { id: "greetings", page: 3, per_page: 30, locale: "pt-BR" }],
        ]);
    });

    it("sends no cookies and follows no redirect", async () => {
        const fetchFn = respond(page([]));
        const { signal } = new AbortController();
        await client(fetchFn).trending(1, signal);
        expect(fetchFn.mock.calls[0][1]).toEqual({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: expect.any(String),
            credentials: "omit",
            redirect: "error",
            signal,
        });
    });

    it("writes the app's language as a language tag", async () => {
        const fetchFn = respond(page([]));
        await new GuaGifProvider(SERVICE, fetchFn).trending(1);
        expect(requests(fetchFn)[0][1]).toEqual({ page: 1, per_page: 30, locale: "en" });
    });

    it("cuts a search at the 200 characters the service takes", async () => {
        const fetchFn = respond(page([]));
        await client(fetchFn).search("😺".repeat(201), 1);
        expect(requests(fetchFn)[0][1]).toMatchObject({ q: "😺".repeat(200) });
    });

    it("keeps the order of the items, once each when two ids are of the same one", async () => {
        const fetchFn = respond(page([gif("b"), gif("new"), gif("a"), gif("new")]));
        const items = await client(fetchFn).items(["b", "new", "gone", "a", "old"]);
        expect(items.map((item) => item.id)).toEqual(["b", "new", "a"]);
        expect(requests(fetchFn)).toEqual([
            ["https://gifs.example.org/v1/gifs/items", { slugs: ["b", "new", "gone", "a", "old"], locale: "pt-BR" }],
        ]);
    });

    it("asks nothing for an empty list", async () => {
        const fetchFn = respond(page([]));
        await expect(client(fetchFn).items([])).resolves.toEqual([]);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it("reads the categories and skips the unreadable ones", async () => {
        const fetchFn = respond({
            result: true,
            data: [
                { id: "greetings", title: "Saudações", cover: gif("a") },
                { id: "no-cover", title: "Sem capa", cover: {} },
                { id: "no-title", cover: gif("a") },
                "unreadable",
            ],
        });
        const categories = await client(fetchFn).categories();
        expect(categories.map(({ id, title, cover }) => [id, title, cover.id])).toEqual([
            ["greetings", "Saudações", "a"],
        ]);
        expect(requests(fetchFn)).toEqual([["https://gifs.example.org/v1/gifs/categories", { locale: "pt-BR" }]]);
    });

    it("reads the credit only when the item requires it", async () => {
        const source = { credit: "Ana", licence: "CC-BY-4.0", attribution_required: true };
        const fetchFn = respond(
            page([
                gif("free"),
                gif("credited", { source }),
                gif("no-credit", { source: { ...source, credit: null } }),
                gif("no-licence", { source: { ...source, licence: " " } }),
            ]),
        );
        const { items } = await client(fetchFn).trending(1);
        expect(items.map((item) => [item.id, item.requiredCredit])).toEqual([
            ["free", undefined],
            ["credited", { credit: "Ana", licence: "CC-BY-4.0" }],
        ]);
    });

    it("leaves out files on any other host, and items left with none", async () => {
        const webp = (host: string): object => ({
            webp: { url: `https://${host}/a.webp`, width: 1, height: 1, size: 1 },
        });
        const fetchFn = respond(
            page([
                gif("a", { file: { hd: webp("other.example.org"), sm: webp("media.example.org") } }),
                gif("b", { file: { hd: webp("other.example.org") } }),
            ]),
        );
        const { items } = await client(fetchFn).trending(1);
        expect(items.map((item) => [item.id, Object.keys(item.renditions)])).toEqual([["a", ["sm"]]]);
    });

    it("fails on an error, once", async () => {
        const limited = respond({ result: false, error: "rate_limited" }, 429);
        await expect(client(limited).trending(1)).rejects.toThrow("The GIF service answered 429");
        expect(limited).toHaveBeenCalledTimes(1);
        await expect(client(respond({ result: false, error: "bad_request" })).trending(1)).rejects.toThrow();
        await expect(client(respond("hello")).trending(1)).rejects.toThrow();
    });
});
