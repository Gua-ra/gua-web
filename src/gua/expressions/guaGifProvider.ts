/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { getCurrentLanguage } from "../../languageHandler";
import {
    type GifCategory,
    type GifItem,
    type GifPage,
    type GifProvider,
    type GifProviderDescription,
    parseGifItem,
    parseGifPage,
} from "./gifs";
import { type GifService } from "./gifService";
import { isJsonObject, type JsonObject, stringField } from "./StickerImage";

const PAGE_SIZE = 30;
const MAX_QUERY_LENGTH = 200;

/** The client of a homeserver's GIF service. What is asked for goes in the body, never in a URL. */
export class GuaGifProvider implements GifProvider {
    public readonly description: GifProviderDescription;

    public constructor(
        private readonly service: GifService,
        private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
        private readonly locale: () => string = () => Intl.getCanonicalLocales(getCurrentLanguage())[0],
    ) {
        this.description = service.description;
    }

    public search(query: string, page: number, signal?: AbortSignal): Promise<GifPage> {
        return this.fetchPage("search", page, signal, { q: [...query].slice(0, MAX_QUERY_LENGTH).join("") });
    }

    public trending(page: number, signal?: AbortSignal): Promise<GifPage> {
        return this.fetchPage("trending", page, signal);
    }

    public async items(ids: string[], signal?: AbortSignal): Promise<GifItem[]> {
        if (ids.length === 0) return [];
        const { items } = parseGifPage(await this.post("items", { slugs: ids }, signal), 1, this.description);
        // An item answers to its old slugs too, so two ids can bring the same one.
        return [...new Map(items.map((item) => [item.id, item])).values()];
    }

    public async categories(signal?: AbortSignal): Promise<GifCategory[]> {
        const { data } = await this.post("categories", {}, signal);
        return (Array.isArray(data) ? data : [])
            .map((category) => parseCategory(category, this.description))
            .filter((category): category is GifCategory => !!category);
    }

    public category(id: string, page: number, signal?: AbortSignal): Promise<GifPage> {
        return this.fetchPage("category", page, signal, { id });
    }

    private async fetchPage(path: string, page: number, signal?: AbortSignal, body: JsonObject = {}): Promise<GifPage> {
        const answer = await this.post(path, { ...body, page, per_page: PAGE_SIZE }, signal);
        return parseGifPage(answer, page, this.description);
    }

    private async post(path: string, body: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
        const response = await this.fetchFn(`${this.service.baseUrl}gifs/${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, locale: this.locale() }),
            credentials: "omit",
            // A page cannot see where a redirect leads before it is followed, so none is followed.
            redirect: "error",
            signal,
        });
        if (!response.ok) throw new Error(`The GIF service answered ${response.status}`);
        const answer: unknown = await response.json();
        if (!isJsonObject(answer) || answer.result !== true) throw new Error("The GIF service sent no result");
        return answer;
    }
}

function parseCategory(json: unknown, provider: GifProviderDescription): GifCategory | undefined {
    if (!isJsonObject(json)) return undefined;
    const id = stringField(json, "id");
    const title = stringField(json, "title")?.trim();
    const cover = parseGifItem(json.cover, provider);
    return id && title && cover ? { id, title, cover } : undefined;
}
