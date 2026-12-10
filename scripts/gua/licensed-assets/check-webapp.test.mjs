/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const STILL = Buffer.from("restricted still");
const THUMBNAIL = Buffer.from("restricted thumbnail");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

let dir;
let root;
let webapp;

function write(file, bytes) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
}

/** Runs a copy of the script inside a scratch checkout, so it reads that manifest. */
function checkWebapp(...args) {
    return spawnSync(process.execPath, [path.join(root, "scripts/gua/licensed-assets/check-webapp.mjs"), ...args], {
        encoding: "utf8",
    });
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gua-check-webapp-"));
    root = path.join(dir, "checkout");
    webapp = path.join(dir, "webapp");
    for (const script of ["check-webapp.mjs", "restricted.mjs"]) {
        write(path.join(root, "scripts/gua/licensed-assets", script), fs.readFileSync(path.join(SCRIPTS, script)));
    }
    const file = "photo-licensed.webp";
    const manifest = {
        artworks: [
            {
                id: "photo-licensed",
                files: { light: file, dark: file },
                sha256: { [file]: hash(STILL) },
                restricted: true,
            },
        ],
    };
    write(path.join(root, "res/img/gua/wallpapers/manifest.json"), JSON.stringify(manifest));
    write(
        path.join(root, "res/img/gua/wallpapers/licensed-thumbnails.json"),
        JSON.stringify({ [file]: hash(THUMBNAIL) }),
    );
    write(path.join(webapp, "index.html"), "<html></html>");
    write(path.join(webapp, "bundles/abc/init.js"), 'const id = "photo-licensed";');
    write(path.join(webapp, "img/gua/wallpapers/photo-free.1234abc.webp"), "free still");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("passes a webapp that names the restricted artwork but holds none of its files", () => {
    const result = checkWebapp(webapp);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /3 files checked for 2 restricted file\(s\)/);
});

test("finds a restricted file by its name, with or without webpack's content hash", () => {
    write(path.join(webapp, "img/gua/wallpapers/licensed/photo-licensed.89abcde.webp"), "anything");
    write(path.join(webapp, "img/photo-licensed.webp"), "anything");
    const result = checkWebapp(webapp);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /licensed\/photo-licensed\.89abcde\.webp has the name of a file of photo-licensed/);
    assert.match(result.stderr, /img\/photo-licensed\.webp has the name of a file of photo-licensed/);
});

test("finds the still or the thumbnail by its bytes under another name", () => {
    write(path.join(webapp, "img/a.1234567.webp"), STILL);
    write(path.join(webapp, "img/b.webp"), THUMBNAIL);
    const result = checkWebapp(webapp);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /img\/a\.1234567\.webp has the bytes of photo-licensed \(photo-licensed\.webp\)/);
    assert.match(result.stderr, /img\/b\.webp has the bytes of photo-licensed \(thumbnails\/photo-licensed\.webp\)/);
});

test("finds the bytes inlined as a data URL in a script or a source map", () => {
    write(path.join(webapp, "bundles/abc/x.js"), `a="data:image/webp;base64,${THUMBNAIL.toString("base64")}"`);
    const map = { sourcesContent: [`module.exports = "data:image/webp;base64,${STILL.toString("base64")}";`] };
    write(path.join(webapp, "bundles/abc/y.js.map"), JSON.stringify(map));
    const result = checkWebapp(webapp);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /x\.js inlines the bytes of photo-licensed \(thumbnails\/photo-licensed\.webp\)/);
    assert.match(result.stderr, /y\.js\.map inlines the bytes of photo-licensed \(photo-licensed\.webp\)/);
});

test("rejects a missing directory and bad arguments", () => {
    assert.equal(checkWebapp().status, 2);
    assert.equal(checkWebapp("--all").status, 2);
    const result = checkWebapp(path.join(dir, "nowhere"));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /could not check/);
});
