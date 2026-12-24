/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { ClientEvent, type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { useMatrixClientContext } from "../../contexts/MatrixClientContext";
import { useSettingValue } from "../../hooks/useSettings";
import SettingsStore from "../../settings/SettingsStore";
import { type GifProvider } from "./gifs";
import { GIF_SERVICE_WK_KEY, parseGifService } from "./gifService";
import { GuaGifProvider } from "./guaGifProvider";
import { KlipyGifProvider } from "./klipy";

/** The web bundle is public, so it never carries a provider key and KLIPY is never in the list. */
const bundledKlipy = new KlipyGifProvider("");

/** The service each client read last, as JSON text, which stays equal while the file does not change. */
const services = new WeakMap<MatrixClient, string | undefined>();

function readService(client: MatrixClient): string | undefined {
    const wellKnown = client.getClientWellKnown();
    // The client loads the file again every two hours, and holds an empty object when that fails.
    if (wellKnown && Object.keys(wellKnown).length > 0) {
        services.set(client, JSON.stringify(wellKnown[GIF_SERVICE_WK_KEY]));
    }
    return services.get(client);
}

/** Every source of GIFs, in the order they are offered: the homeserver's own, then KLIPY. */
export function gifProviders(service: unknown, klipy = bundledKlipy): GifProvider[] {
    const providers: GifProvider[] = [];
    const guaService = parseGifService(service);
    if (guaService) providers.push(new GuaGifProvider(guaService));
    else if (service !== undefined) logger.warn(`Ignoring ${GIF_SERVICE_WK_KEY}, which is not valid`);
    if (klipy.isAvailable) providers.push(klipy);
    return providers;
}

/** None while GIF search is off, and the well-known file is not read for a service then either. */
export function useGifProviders(): GifProvider[] {
    const client = useMatrixClientContext();
    const isOn = useSettingValue("feature_gua_gif_search");
    const subscribe = useCallback(
        (listener: () => void) => {
            client.on(ClientEvent.ClientWellKnown, listener);
            return () => {
                client.off(ClientEvent.ClientWellKnown, listener);
            };
        },
        [client],
    );
    const service = useSyncExternalStore(subscribe, () => (isOn ? readService(client) : undefined));
    return useMemo(() => (isOn ? gifProviders(service && JSON.parse(service)) : []), [isOn, service]);
}

/** Whether there is a GIF tab, for code outside React. */
export function hasGifTab(client: MatrixClient): boolean {
    if (!SettingsStore.getValue("feature_gua_expressions") || !SettingsStore.getValue("feature_gua_gif_search")) {
        return false;
    }
    const service = readService(client);
    return bundledKlipy.isAvailable || parseGifService(service && JSON.parse(service)) !== undefined;
}
