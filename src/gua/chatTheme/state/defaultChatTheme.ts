/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback } from "react";
import {
    ClientEvent,
    type SyncStateData,
    type MatrixClient,
    type MatrixEvent,
    SyncState,
    TypedEventEmitter,
} from "matrix-js-sdk/src/matrix";

import { useTypedEventEmitterState } from "../../../hooks/useEventEmitter";
import { decodeChatTheme, type JsonObject } from "../model/codec";
import { CHAT_THEME_ACCOUNT_DATA_TYPE } from "../model/constants";
import { applyEdit, assertWritable, type ThemeEdit, wallpaperIdentity } from "../model/edit";
import { type ChatTheme, type PhotoPlacement, withBubbles } from "../model/types";
import {
    deleteLocalDefaultPhoto,
    type LocalDefaultPhoto,
    localDefaultPhotoWallpaper,
    type LocalPhotoInput,
    makeLocalDefaultPhoto,
    readLocalDefaultPhoto,
    saveLocalDefaultPhoto,
} from "./localDefaultPhoto";

const CHANGED = "changed";

/** A sync from the cache can be older than the account data a local photo was set over. */
const isLiveSync = (state: SyncState | null, data?: SyncStateData | null): boolean =>
    state === SyncState.Syncing || (state === SyncState.Prepared && !data?.fromCache);

interface Write {
    content: JsonObject;
    replacesPhoto: boolean;
}

/**
 * The newest write still in flight shows, else the account data. `setAccountData` resolves only after the sync echo,
 * so a write can leave `inFlight` as soon as it settles, whether it succeeded or was refused.
 */
export class DefaultChatThemeStore extends TypedEventEmitter<typeof CHANGED, { [CHANGED]: () => void }> {
    private static readonly stores = new WeakMap<MatrixClient, DefaultChatThemeStore>();

    private readonly inFlight: Write[] = [];
    /** Undefined until read from this device's storage. */
    private local?: LocalDefaultPhoto | null;
    private localPhotosSet = 0;
    private synced: boolean;
    private decoded?: { content: unknown; local?: LocalDefaultPhoto; theme: ChatTheme };
    private identity?: { content: unknown; value: string };

    private constructor(private readonly client: MatrixClient) {
        super();
        this.synced = isLiveSync(client.getSyncState(), client.getSyncStateData());
        client.on(ClientEvent.AccountData, this.onAccountData);
        client.on(ClientEvent.Sync, this.onSync);
        void this.loadLocalPhoto();
    }

    public static for(client: MatrixClient): DefaultChatThemeStore {
        let store = this.stores.get(client);
        if (!store) {
            store = new DefaultChatThemeStore(client);
            this.stores.set(client, store);
        }
        return store;
    }

    public get content(): unknown {
        return this.inFlight.at(-1)?.content ?? this.stored;
    }

    public get showsLocalPhoto(): boolean {
        return this.shownLocalPhoto !== undefined;
    }

    /** Until this device's storage is read, `theme` cannot show its photo. */
    public get pending(): boolean {
        return this.local === undefined;
    }

    public get theme(): ChatTheme {
        const content = this.content;
        const local = this.shownLocalPhoto;
        if (this.decoded && this.decoded.content === content && this.decoded.local === local) return this.decoded.theme;
        const decoded = decodeChatTheme(content);
        const theme = local
            ? withBubbles({ kind: "photo", photo: localDefaultPhotoWallpaper(local) }, decoded)
            : decoded;
        this.decoded = { content, local, theme };
        return theme;
    }

    /** A wallpaper change deletes this device's photo once written, even one back to the wallpaper it was set over. */
    public async edit(edit: ThemeEdit): Promise<void> {
        const content = applyEdit(this.content, edit, { target: "account" });
        assertWritable(content);
        const write: Write = { content, replacesPhoto: edit.kind !== "bubbles" };
        const localPhotosSet = this.localPhotosSet;
        this.inFlight.push(write);
        this.emit(CHANGED);
        try {
            await this.client.setAccountData(CHAT_THEME_ACCOUNT_DATA_TYPE, content);
            // A photo picked while this was written is newer than this write.
            if (write.replacesPhoto && this.local !== null && this.localPhotosSet === localPhotosSet) {
                this.removeLocalPhoto();
            }
        } finally {
            this.inFlight.splice(this.inFlight.indexOf(write), 1);
            this.emit(CHANGED);
            this.dropStaleLocalPhoto();
        }
    }

    public async setLocalPhoto(photo: LocalPhotoInput, placement: PhotoPlacement): Promise<void> {
        const local = makeLocalDefaultPhoto(photo, placement, this.identityOf(this.content));
        this.localPhotosSet++;
        await saveLocalDefaultPhoto(local);
        this.local = local;
        this.emit(CHANGED);
    }

    private get stored(): unknown {
        return this.client.getAccountData(CHAT_THEME_ACCOUNT_DATA_TYPE)?.getContent();
    }

    private get shownLocalPhoto(): LocalDefaultPhoto | undefined {
        const local = this.local;
        if (!local || this.inFlight.some((write) => write.replacesPhoto)) return undefined;
        return local.basis === this.identityOf(this.content) ? local : undefined;
    }

    private identityOf(content: unknown): string {
        if (this.identity && this.identity.content === content) return this.identity.value;
        const value = wallpaperIdentity(content);
        this.identity = { content, value };
        return value;
    }

    private async loadLocalPhoto(): Promise<void> {
        const local = await readLocalDefaultPhoto();
        // A photo set or removed meanwhile is newer than the one read.
        if (this.local !== undefined) return;
        this.local = local;
        this.emit(CHANGED);
        this.dropStaleLocalPhoto();
    }

    /** Also when not read yet, since storage may still hold one. */
    private removeLocalPhoto(): void {
        const removed = this.local;
        this.local = null;
        void deleteLocalDefaultPhoto();
        if (removed) this.emit(CHANGED);
    }

    /** Cached account data, or any while a write awaits its echo, is not a choice made elsewhere. */
    private dropStaleLocalPhoto(): void {
        if (!this.local || !this.synced || this.inFlight.length > 0) return;
        if (this.local.basis !== this.identityOf(this.stored)) this.removeLocalPhoto();
    }

    private onAccountData = (event: MatrixEvent): void => {
        if (event.getType() !== CHAT_THEME_ACCOUNT_DATA_TYPE) return;
        this.emit(CHANGED);
        this.dropStaleLocalPhoto();
    };

    private onSync = (state: SyncState, _prevState: SyncState | null, data?: SyncStateData): void => {
        if (this.synced || !isLiveSync(state, data)) return;
        this.synced = true;
        this.dropStaleLocalPhoto();
    };
}

export function useDefaultChatTheme(client: MatrixClient): ChatTheme {
    const store = DefaultChatThemeStore.for(client);
    const read = useCallback(() => store.theme, [store]);
    return useTypedEventEmitterState(store, CHANGED, read);
}

export function useDefaultChatThemePending(client: MatrixClient): boolean {
    const store = DefaultChatThemeStore.for(client);
    const read = useCallback(() => store.pending, [store]);
    return useTypedEventEmitterState(store, CHANGED, read);
}

export function useDefaultChatThemeContent(client: MatrixClient): unknown {
    const store = DefaultChatThemeStore.for(client);
    const read = useCallback(() => store.content, [store]);
    return useTypedEventEmitterState(store, CHANGED, read);
}
