/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type ArtworkId } from "./artworks";

/**
 * Empty, so the restricted artworks are unavailable. An official build replaces this module with the one
 * `scripts/gua/licensed-assets/stage.mjs` writes from the private store; Jest and tsc always see this one.
 */
export const LICENSED_STILLS: Partial<Record<ArtworkId, { light: string; dark: string }>> = {};

export const LICENSED_THUMBNAILS: Partial<Record<ArtworkId, { light: string; dark: string }>> = {};
