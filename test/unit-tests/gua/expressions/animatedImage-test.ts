/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { messageBodyText } from "../../../../src/gua/expressions/animatedImage";

describe("messageBodyText", () => {
    const animated = { "org.matrix.msc4230.is_animated": true };

    it.each([
        ["Happy Birthday.webp", animated, "Happy Birthday"],
        ["Happy Birthday.webp", { is_animated: true }, "Happy Birthday"],
        ["party.GIF", { mimetype: "image/gif" }, "party"],
        ["v1.2 party.webp ", animated, "v1.2 party"],
        ["cat.webp.gif", animated, "cat.webp"],
        ["Happy Birthday", animated, "Happy Birthday"],
        ["photo.png", animated, "photo.png"],
        [".gif", animated, ".gif"],
        ["still.webp", { mimetype: "image/webp" }, "still.webp"],
        ["still.webp", undefined, "still.webp"],
    ])("shows %s with the info %j as %s", (body, info, text) => {
        expect(messageBodyText({ msgtype: "m.image", body, info })).toBe(text);
    });

    it("shows a caption as it was written", () => {
        const content = { msgtype: "m.image", body: "see party.gif", filename: "Happy Birthday.webp", info: animated };

        expect(messageBodyText(content)).toBe("see party.gif");
    });

    it("leaves out the extension when the file name only repeats the body", () => {
        const content = { msgtype: "m.image", body: "party.gif", filename: "party.gif", info: animated };

        expect(messageBodyText(content)).toBe("party");
    });

    it("leaves the text and the files of other messages alone", () => {
        expect(messageBodyText({ msgtype: "m.text", body: "see party.gif" })).toBe("see party.gif");
        expect(messageBodyText({ msgtype: "m.file", body: "party.gif", info: { mimetype: "image/gif" } })).toBe(
            "party.gif",
        );
        expect(messageBodyText({ msgtype: "m.image", info: animated })).toBeUndefined();
    });
});
