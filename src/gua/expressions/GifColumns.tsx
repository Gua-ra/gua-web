/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX } from "react";

const LOAD_MORE_MARGIN_PX = 300;

/** Whether the next page should load as the grid is scrolled. */
export function isNearEnd({ scrollTop, clientHeight, scrollHeight }: Element): boolean {
    return scrollTop + clientHeight > scrollHeight - LOAD_MORE_MARGIN_PX;
}

interface Size {
    width: number;
    height: number;
}

interface Props<T> {
    items: T[];
    /** Square when there is none. */
    size(item: T): Size | undefined;
    /** With a key of its own. */
    renderTile(item: T): JSX.Element;
}

/** Two columns, each item placed in the shorter one, in the order they were given. */
export function GifColumns<T>({ items, size, renderTile }: Props<T>): JSX.Element {
    const columns: [T[], T[]] = [[], []];
    const heights = [0, 0];
    for (const item of items) {
        const column = heights[1] < heights[0] ? 1 : 0;
        const { width, height } = size(item) ?? { width: 1, height: 1 };
        columns[column].push(item);
        heights[column] += height / Math.max(width, 1);
    }
    return (
        <div className="mx_GuaGifsTab_grid">
            {columns.map((column, index) => (
                <div key={index} className="mx_GuaGifsTab_column">
                    {column.map(renderTile)}
                </div>
            ))}
        </div>
    );
}
