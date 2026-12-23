/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { buildInTurn } from "../../../../src/gua/chatTheme/live/buildQueue";

describe("buildInTurn", () => {
    it("builds one shader at a time, and the chat's and the preview's before waiting thumbnails", async () => {
        const started: string[] = [];
        const finish = new Map<string, () => void>();
        const build = (name: string, isThumbnail: boolean): Promise<string> =>
            buildInTurn(() => {
                started.push(name);
                return new Promise((resolve) => finish.set(name, () => resolve(name)));
            }, isThumbnail);

        const first = build("thumbnail 1", true);
        const all = [first, build("thumbnail 2", true), build("thumbnail 3", true), build("preview", false)];
        expect(started).toEqual(["thumbnail 1"]);
        finish.get("thumbnail 1")!();
        await first;
        expect(started).toEqual(["thumbnail 1", "preview"]);
        finish.get("preview")!();
        await all[3];
        expect(started).toEqual(["thumbnail 1", "preview", "thumbnail 2"]);
        finish.get("thumbnail 2")!();
        await all[1];
        finish.get("thumbnail 3")!();
        expect(await Promise.all(all)).toEqual(["thumbnail 1", "thumbnail 2", "thumbnail 3", "preview"]);
    });

    it("goes on after a build that throws", async () => {
        const failed = buildInTurn(() => Promise.reject(new Error("broken")));
        const next = buildInTurn(async () => "built");
        await expect(failed).rejects.toThrow("broken");
        expect(await next).toBe("built");
    });
});
