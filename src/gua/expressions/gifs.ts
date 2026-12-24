/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { _t, getCurrentLanguage } from "../../languageHandler";
import { isJsonObject, type JsonObject, numberField, stringField } from "./StickerImage";

const MAX_HD_SIZE = 1_500_000;
export const DEFAULT_GIF_BODY = "GIF";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "10.0.2.2"];

const SIZES = ["hd", "md", "sm", "xs"] as const;
type GifSize = (typeof SIZES)[number];

export interface GifFile {
    url: string;
    width: number;
    height: number;
    size: number;
}

interface GifRendition {
    animated: GifFile;
    still?: GifFile;
}

export interface GifItem {
    /** What favourites and recents store; the provider looks items up by it. */
    id: string;
    title: string;
    renditions: Partial<Record<GifSize, GifRendition>>;
    /** Shown in the preview and added to the message, for an item whose licence asks for it. */
    requiredCredit?: { credit: string; licence: string };
}

export interface GifPage {
    items: GifItem[];
    page: number;
    hasNext: boolean;
}

export interface GifCategory {
    id: string;
    title: string;
    /** Its picture. */
    cover: GifItem;
}

export interface GifSelection {
    size: GifSize;
    file: GifFile;
    still?: GifFile;
    body: string;
}

export interface GifProviderDescription {
    /** Stored with favourites and recents, so it never changes. */
    id: string;
    name: string;
    /** One wording for every language, or wordings by lowercase language tag. */
    searchPlaceholder: string | Record<string, string>;
    /** Shown under the results. */
    attribution?: { text: string; url?: string };
    /** The only hosts asked for anything, as `host` or `host:port`. */
    allowedHosts: (string | RegExp)[];
}

export interface GifProvider {
    readonly description: GifProviderDescription;
    search(query: string, page: number, signal?: AbortSignal): Promise<GifPage>;
    trending(page: number, signal?: AbortSignal): Promise<GifPage>;
    /** The ones that still exist. */
    items(ids: string[], signal?: AbortSignal): Promise<GifItem[]>;
    /** Both absent from a provider without categories. */
    categories?(signal?: AbortSignal): Promise<GifCategory[]>;
    category?(id: string, page: number, signal?: AbortSignal): Promise<GifPage>;
}

export function gifPreview(item: GifItem): GifFile | undefined {
    return (["sm", "xs", "md", "hd"] as const).map((size) => item.renditions[size]?.animated).find(Boolean);
}

/** `hd` when it is at most 1.5 MB, otherwise the next size down. */
export function gifForSending(item: GifItem): GifSelection | undefined {
    for (const size of SIZES) {
        const rendition = item.renditions[size];
        if (!rendition || (size === "hd" && rendition.animated.size > MAX_HD_SIZE)) continue;
        return { size, file: rendition.animated, still: rendition.still, body: item.title.trim() || DEFAULT_GIF_BODY };
    }
    return undefined;
}

export function gifSearchPlaceholder({ searchPlaceholder }: GifProviderDescription): string {
    if (typeof searchPlaceholder === "string") return searchPlaceholder;
    const tag = getCurrentLanguage().toLowerCase();
    return searchPlaceholder[tag] || searchPlaceholder[tag.split("-")[0]] || _t("gua|expressions|search_gifs");
}

export function parseUrl(url: string): URL | undefined {
    try {
        return new URL(url);
    } catch {
        return undefined;
    }
}

/** Only `https`, except that a build for development also reaches a service on the same computer. */
export function hasGifScheme(url: URL): boolean {
    if (url.protocol === "https:") return true;
    return process.env.NODE_ENV !== "production" && url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname);
}

export function isAllowedGifUrl(url: string, { allowedHosts }: GifProviderDescription): boolean {
    const parsed = parseUrl(url);
    if (!parsed || !hasGifScheme(parsed)) return false;
    // A media host may be the homeserver too, and the service worker adds the access token to its media requests.
    if (parsed.pathname.startsWith("/_matrix/")) return false;
    return allowedHosts.some((host) => (typeof host === "string" ? host === parsed.host : host.test(parsed.host)));
}

/** Items that are not GIFs, or have no file to show, are skipped: KLIPY mixes other types, ads included, into some results. */
export function parseGifItem(json: unknown, provider: GifProviderDescription): GifItem | undefined {
    if (!isJsonObject(json) || json.type !== "gif") return undefined;
    // Items are looked up by slug, not by numeric id.
    const slug = stringField(json, "slug");
    if (!slug?.trim()) return undefined;
    const files = isJsonObject(json.file) ? json.file : undefined;
    const renditions: GifItem["renditions"] = {};
    for (const size of SIZES) {
        const formats = isJsonObject(files?.[size]) ? (files[size] as JsonObject) : undefined;
        const animated = parseFile(formats?.webp, provider);
        if (animated) renditions[size] = { animated, still: parseFile(formats?.jpg, provider) };
    }
    if (Object.keys(renditions).length === 0) return undefined;
    const item: GifItem = { id: slug, title: stringField(json, "title") ?? "", renditions };

    const source = isJsonObject(json.source) ? json.source : undefined;
    if (source?.attribution_required === true) {
        const credit = stringField(source, "credit")?.trim();
        const licence = stringField(source, "licence")?.trim();
        // It may not be shown without them.
        if (!credit || !licence) return undefined;
        item.requiredCredit = { credit, licence };
    }
    return item;
}

export function parseGifPage(root: unknown, requestedPage: number, provider: GifProviderDescription): GifPage {
    const data = isJsonObject(root) && isJsonObject(root.data) ? root.data : undefined;
    const items = Array.isArray(data?.data) ? data.data : [];
    return {
        items: items.map((item) => parseGifItem(item, provider)).filter((item): item is GifItem => !!item),
        page: numberField(data, "current_page") ?? requestedPage,
        hasNext: data?.has_next === true,
    };
}

/** A file on any other host is left out, so that no picture is ever loaded from one. */
function parseFile(json: unknown, provider: GifProviderDescription): GifFile | undefined {
    if (!isJsonObject(json)) return undefined;
    const url = stringField(json, "url");
    const width = numberField(json, "width");
    const height = numberField(json, "height");
    const size = numberField(json, "size");
    if (url === undefined || width === undefined || height === undefined || size === undefined) return undefined;
    return isAllowedGifUrl(url, provider) ? { url, width, height, size } : undefined;
}
