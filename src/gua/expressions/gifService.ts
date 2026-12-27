/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type GifProviderDescription, hasGifScheme, parseUrl } from "./gifs";
import { KLIPY } from "./klipy";
import { isJsonObject, stringField } from "./StickerImage";

/** Where a homeserver offers a GIF service, in `/.well-known/matrix/client`. */
export const GIF_SERVICE_WK_KEY = "global.gua.gif_service";

const VERSION = 1;
const ID = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const MAX_NAME_LENGTH = 40;
const MAX_MEDIA_HOSTS = 4;
const MAX_ATTRIBUTION_LENGTH = 80;
// Checked on the text, because parsing a URL quietly drops an empty query, fragment or user, and spaces.
const BASE_URL = /^https?:\/\/[^\s\\/?#@]+(\/[^\s\\?#]*)?$/i;

export interface GifService {
    /** Ends with a slash. */
    baseUrl: string;
    description: GifProviderDescription;
}

/** Undefined unless every rule holds: a service that is only partly right is not used at all. */
export function parseGifService(json: unknown): GifService | undefined {
    if (!isJsonObject(json) || json.v !== VERSION) return undefined;
    const id = stringField(json, "id") ?? "";
    const name = stringField(json, "name") ?? "";
    const baseUrl = parseBaseUrl(stringField(json, "base_url") ?? "");
    const mediaHosts = parseMediaHosts(json.media_hosts);
    const searchPlaceholder = parseSearchPlaceholder(json.search_placeholder ?? {});
    if (!ID.test(id) || id === KLIPY || !isText(name, MAX_NAME_LENGTH)) return undefined;
    if (!baseUrl || !mediaHosts || !searchPlaceholder) return undefined;

    const description = { id, name, searchPlaceholder, allowedHosts: [baseUrl.host, ...mediaHosts] };
    if (json.attribution === undefined || json.attribution === null) return { baseUrl: baseUrl.href, description };
    const attribution = parseAttribution(json.attribution);
    return attribution && { baseUrl: baseUrl.href, description: { ...description, attribution } };
}

function isText(text: string, maxLength: number): boolean {
    return text.trim() !== "" && [...text].length <= maxLength;
}

function parseBaseUrl(text: string): URL | undefined {
    if (!BASE_URL.test(text)) return undefined;
    const url = parseUrl(text.endsWith("/") ? text : `${text}/`);
    return url && hasGifScheme(url) ? url : undefined;
}

function parseMediaHosts(value: unknown): string[] | undefined {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEDIA_HOSTS) return undefined;
    const hosts = value.map(parseHost).filter((host): host is string => !!host);
    return hosts.length === value.length ? hosts : undefined;
}

/** The host as a URL spells it, so that the two compare as text. */
function parseHost(value: unknown): string | undefined {
    if (typeof value !== "string" || value.includes("*")) return undefined;
    const text = value.toLowerCase();
    const host = parseUrl(`https://${text}`)?.host;
    // A URL drops its default port. Any other difference means that the text is not just a host and a port.
    return host === text || `${host}:443` === text ? host : undefined;
}

function parseSearchPlaceholder(value: unknown): Record<string, string> | undefined {
    if (!isJsonObject(value)) return undefined;
    const texts = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
    if (texts.length < Object.keys(value).length) return undefined;
    return Object.fromEntries(texts.filter(([, text]) => text.trim()).map(([tag, text]) => [tag.toLowerCase(), text]));
}

function parseAttribution(value: unknown): GifProviderDescription["attribution"] {
    if (!isJsonObject(value)) return undefined;
    const text = stringField(value, "text") ?? "";
    if (!isText(text, MAX_ATTRIBUTION_LENGTH)) return undefined;
    if (value.url === undefined || value.url === null) return { text };
    const url = parseUrl(stringField(value, "url") ?? "");
    return url?.protocol === "https:" ? { text, url: url.href } : undefined;
}
