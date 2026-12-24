/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type GifItem, type GifPage, type GifProvider, type GifProviderDescription, parseGifPage } from "./gifs";

const BASE_URL = "https://api.klipy.com/api/v1/";
const PAGE_SIZE = 30;

export const KLIPY = "klipy";

export const KLIPY_DESCRIPTION: GifProviderDescription = {
    id: KLIPY,
    name: "KLIPY",
    // KLIPY requires this wording, so it is not translated.
    searchPlaceholder: "Search KLIPY",
    allowedHosts: ["api.klipy.com", /^static[a-z0-9-]*\.klipy\.com$/],
};

export class GifsUnavailableError extends Error {
    public constructor() {
        super("This build has no GIF provider key");
    }
}

/** The device region as a lowercase ISO 3166 code, else the app language. */
export function klipyLocale(languages: readonly string[] = navigator.languages): string {
    for (const language of languages) {
        try {
            const region = new Intl.Locale(language).maximize().region;
            if (region && /^[A-Za-z]{2}$/.test(region)) return region.toLowerCase();
        } catch {
            // An unparseable tag; try the next one.
        }
    }
    return (languages[0] ?? "en").split("-")[0].toLowerCase();
}

export class KlipyGifProvider implements GifProvider {
    public readonly description = KLIPY_DESCRIPTION;

    public constructor(
        private readonly apiKey: string,
        private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
        private readonly locale: () => string = () => klipyLocale(),
    ) {}

    public get isAvailable(): boolean {
        return this.apiKey.length > 0;
    }

    public search(query: string, page: number, signal?: AbortSignal): Promise<GifPage> {
        return this.fetchPage("search", page, signal, { q: query });
    }

    public trending(page: number, signal?: AbortSignal): Promise<GifPage> {
        return this.fetchPage("trending", page, signal);
    }

    public async items(ids: string[], signal?: AbortSignal): Promise<GifItem[]> {
        if (ids.length === 0) return [];
        const url = new URL(this.endpoint("items"));
        url.searchParams.set("slugs", ids.join(","));
        const page = await this.fetch(url, 1, signal);
        const byId = new Map(page.items.map((item) => [item.id, item]));
        return ids.map((id) => byId.get(id)).filter((item): item is GifItem => !!item);
    }

    private fetchPage(
        path: string,
        page: number,
        signal?: AbortSignal,
        query: Record<string, string> = {},
    ): Promise<GifPage> {
        const url = new URL(this.endpoint(path));
        for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
        url.searchParams.set("page", String(page));
        url.searchParams.set("per_page", String(PAGE_SIZE));
        url.searchParams.set("locale", this.locale());
        url.searchParams.set("content_filter", "medium");
        url.searchParams.set("format_filter", "webp,jpg");
        return this.fetch(url, page, signal);
    }

    private async fetch(url: URL, requestedPage: number, signal?: AbortSignal): Promise<GifPage> {
        if (!this.isAvailable) throw new GifsUnavailableError();
        const response = await this.fetchFn(url.toString(), { signal });
        if (!response.ok) throw new Error(`KLIPY answered ${response.status}`);
        return parseGifPage(await response.json(), requestedPage, this.description);
    }

    private endpoint(path: string): string {
        return `${BASE_URL}${encodeURIComponent(this.apiKey)}/gifs/${path}`;
    }
}

let provider: GifProvider | undefined;

/**
 * The web bundle is public, so it never carries a provider key. GIF search stays unavailable on the
 * web until a Gua gateway holds the key on the server.
 */
export function gifProvider(): GifProvider {
    provider ??= new KlipyGifProvider("");
    return provider;
}
