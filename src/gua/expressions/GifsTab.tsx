/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { logger } from "matrix-js-sdk/src/logger";
import { Button, InlineSpinner } from "@vector-im/compound-web";
import TimeIcon from "@vector-im/compound-design-tokens/assets/web/icons/time";
import FavouriteIcon from "@vector-im/compound-design-tokens/assets/web/icons/favourite";
import FavouriteSolidIcon from "@vector-im/compound-design-tokens/assets/web/icons/favourite-solid";
import ChartIcon from "@vector-im/compound-design-tokens/assets/web/icons/chart";
import ChatIcon from "@vector-im/compound-design-tokens/assets/web/icons/chat";
import ArrowLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/arrow-left";

import { _t } from "../../languageHandler";
import ExternalLink from "../../components/views/elements/ExternalLink";
import { useMatrixClientContext } from "../../contexts/MatrixClientContext";
import { favouriteGif, unfavouriteGif } from "./gifLibrary";
import {
    type GifCategory,
    type GifFile,
    type GifItem,
    type GifPage,
    type GifProvider,
    gifPreview,
    gifSearchPlaceholder,
} from "./gifs";
import { useGifFavourites } from "./libraries";
import { useRecentGifs } from "./recents";
import { useShouldAnimate } from "./media";
import { type ExpressionTarget, sendGif } from "./senders";
import { ChatGifPreview, ChatGifs, type SeenGifMessage, useSeenGifMessages } from "./ChatGifs";
import { ExpressionSearch } from "./ExpressionSearch";
import { GifColumns, isNearEnd } from "./GifColumns";
import { showError } from "./StickersTab";

const SEARCH_DELAY_MS = 300;

const LAST_SOURCE_KEY = "mx_gua_gifs_last_source";

type GifBrowse = "chats" | "recent" | "favourites" | "trending" | GifCategory;

function lastSource(): string | null {
    try {
        return window.localStorage.getItem(LAST_SOURCE_KEY);
    } catch {
        return null;
    }
}

function rememberSource(id: string): void {
    try {
        window.localStorage.setItem(LAST_SOURCE_KEY, id);
    } catch {
        // The tab opens on the first source next time instead.
    }
}

interface Props {
    target: ExpressionTarget;
    onFinished(): void;
    /** At least one. */
    providers: GifProvider[];
}

interface Results {
    items: GifItem[];
    page: number;
    hasNext: boolean;
}

type Status = "loading" | "error" | "ready";

/** One provider at a time, so that a grid never mixes them. */
export function GifsTab({ target, onFinished, providers }: Props): JSX.Element {
    const [source, setSource] = useState(lastSource);
    const provider = providers.find(({ description }) => description.id === source) ?? providers[0];

    const sourceSwitch = providers.length > 1 && (
        <div className="mx_GuaGifsTab_sources" role="group" aria-label={_t("gua|expressions|gif_source")}>
            {providers.map(({ description: { id, name } }) => (
                <button
                    key={id}
                    type="button"
                    className="mx_GuaGifsTab_source"
                    aria-pressed={id === provider.description.id}
                    onClick={() => {
                        setSource(id);
                        rememberSource(id);
                    }}
                >
                    {name}
                </button>
            ))}
        </div>
    );
    return (
        <ProviderGifs
            key={provider.description.id}
            target={target}
            onFinished={onFinished}
            provider={provider}
            sourceSwitch={sourceSwitch}
        />
    );
}

interface ProviderGifsProps {
    target: ExpressionTarget;
    onFinished(): void;
    provider: GifProvider;
    sourceSwitch: React.ReactNode;
}

function ProviderGifs({ target, onFinished, provider, sourceSwitch }: ProviderGifsProps): JSX.Element {
    const client = useMatrixClientContext();
    const recents = useRecentGifs(client.getSafeUserId(), provider.description.id);
    const [favouriteIds, favouritesDocument] = useGifFavourites(provider.description.id);
    const [query, setQuery] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [browse, setBrowse] = useState<GifBrowse>("trending");
    const [categories, setCategories] = useState<GifCategory[]>([]);
    const [results, setResults] = useState<Results>({ items: [], page: 0, hasNext: false });
    const [status, setStatus] = useState<Status>("loading");
    const [attempt, setAttempt] = useState(0);
    const [categoriesAttempt, setCategoriesAttempt] = useState(0);
    const categoriesFailed = useRef(false);
    const [preview, setPreview] = useState<GifItem>();
    const [chatPreview, setChatPreview] = useState<SeenGifMessage>();
    const request = useRef<AbortController>(undefined);

    useEffect(() => {
        const timer = window.setTimeout(() => setSearchTerm(query.trim()), SEARCH_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [query]);

    // These GIFs are on the device, so the provider is not asked for anything while they are shown.
    const showsChats = browse === "chats" && !searchTerm;
    const chatGifs = useSeenGifMessages(showsChats);

    // Recent and favourite lists are fetched by id, so they reload when the ids change.
    const ids = browse === "recent" ? recents.items : browse === "favourites" ? favouriteIds : undefined;
    const idsKey = ids?.join(",");

    const load = useCallback(
        (page: number, signal: AbortSignal): Promise<GifPage> => {
            if (searchTerm) return provider.search(searchTerm, page, signal);
            if (browse === "trending") return provider.trending(page, signal);
            if (typeof browse === "object") return provider.category!(browse.id, page, signal);
            return provider
                .items(idsKey ? idsKey.split(",") : [], signal)
                .then((items) => ({ items, page: 1, hasNext: false }));
        },
        [provider, searchTerm, browse, idsKey],
    );

    useEffect(() => {
        request.current?.abort();
        if (showsChats) return;
        const controller = new AbortController();
        request.current = controller;
        setStatus("loading");
        setResults({ items: [], page: 0, hasNext: false });
        load(1, controller.signal).then(
            (page) => {
                if (controller.signal.aborted) return;
                setResults({ items: page.items, page: page.page, hasNext: page.hasNext });
                setStatus("ready");
                // The provider answers again, and only a failed list of GIFs has a button to try again.
                if (categoriesFailed.current) setCategoriesAttempt((count) => count + 1);
            },
            (error) => {
                if (controller.signal.aborted) return;
                logger.warn("Could not load GIFs", error);
                setStatus("error");
            },
        );
        return () => controller.abort();
    }, [provider, load, attempt, showsChats]);

    useEffect(() => {
        const controller = new AbortController();
        categoriesFailed.current = false;
        provider.categories?.(controller.signal).then(
            (loaded) => {
                if (!controller.signal.aborted) setCategories(loaded);
            },
            (error) => {
                if (controller.signal.aborted) return;
                logger.warn("Could not load GIF categories", error);
                categoriesFailed.current = true;
            },
        );
        return () => controller.abort();
    }, [provider, attempt, categoriesAttempt]);

    const loadMore = (): void => {
        if (status !== "ready" || !results.hasNext) return;
        const controller = new AbortController();
        request.current = controller;
        setStatus("loading");
        load(results.page + 1, controller.signal).then(
            (page) => {
                if (controller.signal.aborted) return;
                setResults((current) => ({
                    items: [...current.items, ...page.items],
                    page: page.page,
                    hasNext: page.hasNext,
                }));
                setStatus("ready");
            },
            (error) => {
                if (controller.signal.aborted) return;
                logger.warn("Could not load more GIFs", error);
                setStatus("error");
            },
        );
    };

    const favourites = useMemo(() => new Set(favouriteIds), [favouriteIds]);
    const toggleFavourite = (item: GifItem): void => {
        const edit = favourites.has(item.id)
            ? (content: Record<string, unknown>) => unfavouriteGif(content, item.id, provider.description.id)
            : (content: Record<string, unknown>) => favouriteGif(content, item.id, provider.description.id);
        favouritesDocument.update(edit).catch((error) => {
            logger.error("Could not update GIF favourites", error);
            showError(_t("gua|expressions|library_update_failed"));
        });
    };

    if (preview) {
        return (
            <GifPreview
                item={preview}
                isFavourite={favourites.has(preview.id)}
                onToggleFavourite={() => toggleFavourite(preview)}
                onBack={() => setPreview(undefined)}
                onSend={async (caption) => {
                    await sendGif(client, target, provider.description, preview, caption);
                    recents.push(preview.id);
                    onFinished();
                }}
            />
        );
    }

    if (chatPreview) {
        return (
            <ChatGifPreview
                gif={chatPreview}
                target={target}
                onBack={() => setChatPreview(undefined)}
                onFinished={onFinished}
            />
        );
    }

    const isBrowsing = !searchTerm && !query.trim();
    const open = (section: GifBrowse): void => {
        setQuery("");
        setSearchTerm("");
        setBrowse(section);
    };
    let body: React.ReactNode;
    if (status === "error") {
        body = (
            <div className="mx_GuaExpressionPanel_message">
                <p>{_t("gua|expressions|gifs_load_failed")}</p>
                <Button kind="secondary" size="sm" onClick={() => setAttempt((count) => count + 1)}>
                    {_t("action|try_again")}
                </Button>
            </div>
        );
    } else if (status === "ready" && results.items.length === 0) {
        body = <p className="mx_GuaExpressionPanel_message">{_t("gua|expressions|gifs_none")}</p>;
    } else {
        body = (
            <>
                <GifGrid
                    items={results.items}
                    favourites={favourites}
                    onSelect={setPreview}
                    onToggleFavourite={toggleFavourite}
                />
                {status === "loading" && (
                    <div className="mx_GuaExpressionPanel_message">
                        <InlineSpinner />
                    </div>
                )}
            </>
        );
    }

    const { attribution } = provider.description;
    return (
        <div className="mx_GuaGifsTab">
            {sourceSwitch}
            <ExpressionSearch
                placeholder={gifSearchPlaceholder(provider.description)}
                value={query}
                onChange={setQuery}
            />
            {showsChats ? (
                <ChatGifs gifs={chatGifs} onSelect={setChatPreview} />
            ) : (
                <div
                    className="mx_GuaGifsTab_results"
                    onScroll={(event) => {
                        if (isNearEnd(event.currentTarget)) loadMore();
                    }}
                >
                    {body}
                </div>
            )}
            {attribution && !showsChats && (
                <p className="mx_GuaGifsTab_attribution">
                    {attribution.url ? (
                        <ExternalLink href={attribution.url}>{attribution.text}</ExternalLink>
                    ) : (
                        attribution.text
                    )}
                </p>
            )}
            <nav className="mx_GuaExpressionPanel_bottomBar" aria-label={_t("gua|expressions|browse")}>
                <BrowseButton
                    label={_t("gua|expressions|section_chats")}
                    icon={<ChatIcon width={24} height={24} aria-hidden />}
                    selected={isBrowsing && browse === "chats"}
                    onClick={() => open("chats")}
                />
                <BrowseButton
                    label={_t("gua|expressions|section_recent")}
                    icon={<TimeIcon width={24} height={24} aria-hidden />}
                    selected={isBrowsing && browse === "recent"}
                    onClick={() => open("recent")}
                />
                <BrowseButton
                    label={_t("gua|expressions|section_favourites")}
                    icon={<FavouriteIcon width={24} height={24} aria-hidden />}
                    selected={isBrowsing && browse === "favourites"}
                    onClick={() => open("favourites")}
                />
                <BrowseButton
                    label={_t("gua|expressions|gifs_trending")}
                    icon={<ChartIcon width={24} height={24} aria-hidden />}
                    selected={isBrowsing && browse === "trending"}
                    onClick={() => open("trending")}
                />
                {categories.map((category) => {
                    const cover = gifPreview(category.cover);
                    return (
                        <BrowseButton
                            key={category.id}
                            label={category.title}
                            icon={
                                cover && (
                                    <img
                                        src={tileSource(category.cover, cover, false)}
                                        alt=""
                                        crossOrigin="anonymous"
                                    />
                                )
                            }
                            selected={isBrowsing && typeof browse === "object" && browse.id === category.id}
                            onClick={() => open(category)}
                        />
                    );
                })}
            </nav>
        </div>
    );
}

function BrowseButton({
    label,
    icon,
    selected,
    onClick,
}: {
    label: string;
    icon: React.ReactNode;
    selected: boolean;
    onClick(): void;
}): JSX.Element {
    return (
        <button
            type="button"
            className="mx_GuaExpressionPanel_barButton"
            aria-label={label}
            aria-pressed={selected}
            title={label}
            onClick={onClick}
        >
            {icon}
        </button>
    );
}

interface GridProps {
    items: GifItem[];
    favourites: Set<string>;
    onSelect(item: GifItem): void;
    onToggleFavourite(item: GifItem): void;
}

function GifGrid({ items, favourites, onSelect, onToggleFavourite }: GridProps): JSX.Element {
    const animate = useShouldAnimate();
    return (
        <GifColumns
            items={items}
            size={gifPreview}
            renderTile={(item) => (
                <GifTile
                    key={item.id}
                    item={item}
                    animate={animate}
                    isFavourite={favourites.has(item.id)}
                    onSelect={() => onSelect(item)}
                    onToggleFavourite={() => onToggleFavourite(item)}
                />
            )}
        />
    );
}

function GifTile({
    item,
    animate,
    isFavourite,
    onSelect,
    onToggleFavourite,
}: {
    item: GifItem;
    animate: boolean;
    isFavourite: boolean;
    onSelect(): void;
    onToggleFavourite(): void;
}): JSX.Element | null {
    const file = gifPreview(item);
    if (!file) return null;
    const label = _t("gua|expressions|gif_label", { body: item.title.trim() || "GIF" });
    return (
        <button
            type="button"
            className="mx_GuaGifsTab_tile"
            aria-label={label}
            style={{ aspectRatio: `${file.width} / ${file.height}` }}
            onClick={onSelect}
            onContextMenu={(event) => {
                // Right-click stands in for the apps' long press.
                event.preventDefault();
                onToggleFavourite();
            }}
        >
            <img
                src={tileSource(item, file, animate)}
                alt=""
                loading="lazy"
                draggable={false}
                // The browser would send the host's cookies along without it.
                crossOrigin="anonymous"
            />
            {isFavourite && <FavouriteSolidIcon className="mx_GuaGifsTab_favouriteBadge" aria-hidden />}
        </button>
    );
}

function tileSource(item: GifItem, file: GifFile, animate: boolean): string {
    if (animate) return file.url;
    const size = (["sm", "xs", "md", "hd"] as const).find((name) => item.renditions[name]?.animated === file);
    return (size && item.renditions[size]?.still?.url) || file.url;
}

interface PreviewProps {
    item: GifItem;
    isFavourite: boolean;
    onToggleFavourite(): void;
    onBack(): void;
    onSend(caption: string): Promise<void>;
}

function GifPreview({ item, isFavourite, onToggleFavourite, onBack, onSend }: PreviewProps): JSX.Element {
    const animate = useShouldAnimate();
    const [caption, setCaption] = useState("");
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState(false);
    const file = item.renditions.md?.animated ?? gifPreview(item);

    const send = async (): Promise<void> => {
        if (sending) return;
        setSending(true);
        setFailed(false);
        try {
            await onSend(caption);
        } catch (error) {
            logger.error("Could not send a GIF", error);
            setFailed(true);
            setSending(false);
        }
    };

    const favouriteLabel = isFavourite ? _t("gua|expressions|remove_favourite") : _t("gua|expressions|add_favourite");
    return (
        <div className="mx_GuaGifPreview">
            <div className="mx_GuaGifPreview_header">
                <button
                    type="button"
                    className="mx_GuaExpressionPanel_barButton"
                    aria-label={_t("action|back")}
                    onClick={onBack}
                >
                    <ArrowLeftIcon width={24} height={24} aria-hidden />
                </button>
                <button
                    type="button"
                    className="mx_GuaExpressionPanel_barButton"
                    aria-label={favouriteLabel}
                    aria-pressed={isFavourite}
                    title={favouriteLabel}
                    onClick={onToggleFavourite}
                >
                    {isFavourite ? (
                        <FavouriteSolidIcon width={24} height={24} aria-hidden />
                    ) : (
                        <FavouriteIcon width={24} height={24} aria-hidden />
                    )}
                </button>
            </div>
            {file && (
                <img
                    className="mx_GuaGifPreview_image"
                    src={tileSource(item, file, animate)}
                    alt={_t("gua|expressions|gif_label", { body: item.title.trim() || "GIF" })}
                    crossOrigin="anonymous"
                />
            )}
            {item.requiredCredit && (
                <p className="mx_GuaGifPreview_credit">
                    {item.requiredCredit.credit}, {item.requiredCredit.licence}
                </p>
            )}
            <form
                className="mx_GuaGifPreview_compose"
                onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                }}
            >
                <input
                    type="text"
                    // Opening the preview is a step towards sending, so the caption takes the focus.
                    autoFocus
                    placeholder={_t("gua|expressions|gif_caption")}
                    aria-label={_t("gua|expressions|gif_caption")}
                    value={caption}
                    onChange={(event) => setCaption(event.target.value)}
                />
                <Button kind="primary" size="sm" type="submit" disabled={sending}>
                    {sending ? <InlineSpinner /> : _t("gua|expressions|send")}
                </Button>
            </form>
            {failed && <p className="mx_GuaGifPreview_error">{_t("gua|expressions|gif_send_failed")}</p>}
        </div>
    );
}
