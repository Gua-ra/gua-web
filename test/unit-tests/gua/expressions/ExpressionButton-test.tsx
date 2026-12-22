/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { fireEvent, render, screen } from "jest-matrix-react";
import { type MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { mocked } from "jest-mock";

import MatrixClientContext from "../../../../src/contexts/MatrixClientContext";
import { ExpressionButton } from "../../../../src/gua/expressions/ExpressionButton";
import { type GifProvider } from "../../../../src/gua/expressions/klipy";
import { stubClient } from "../../../test-utils";

function provider(isAvailable: boolean): GifProvider {
    return {
        isAvailable,
        search: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
        trending: jest.fn(async () => ({ items: [], page: 1, hasNext: false })),
        items: jest.fn(async () => []),
    };
}

describe("ExpressionButton", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        localStorage.clear();
        client = stubClient();
        mocked(client.getAccountData).mockReturnValue(undefined);
        room = new Room("!room:gua.global", client, "@userId:matrix.org");
    });

    function renderButton(gifProvider?: GifProvider): void {
        render(
            <MatrixClientContext.Provider value={client}>
                <ExpressionButton room={room} addEmoji={jest.fn()} gifProvider={gifProvider} />
            </MatrixClientContext.Provider>,
        );
    }

    it("names GIFs and opens on a panel with a GIF tab while GIFs are available", () => {
        renderButton(provider(true));
        fireEvent.click(screen.getByRole("button", { name: "Emoji, stickers and GIFs" }));
        expect(screen.getByRole("tab", { name: "GIF" })).toBeInTheDocument();
    });

    it("leaves GIFs out of its name and its panel while GIFs are not available", () => {
        renderButton(provider(false));
        expect(screen.queryByRole("button", { name: "Emoji, stickers and GIFs" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Emoji and stickers" }));
        expect(screen.getByRole("tab", { name: "Stickers" })).toBeInTheDocument();
        expect(screen.queryByRole("tab", { name: "GIF" })).toBeNull();
    });

    it("leaves GIFs out with the provider this version bundles", () => {
        renderButton();
        expect(screen.getByRole("button", { name: "Emoji and stickers" })).toBeInTheDocument();
    });
});
