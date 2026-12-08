/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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

function write(file, bytes) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), bytes);
}

function track(...files) {
    execFileSync("git", ["add", "--force", "--", ...files], { cwd: dir });
}

/** Runs a copy of the script inside a scratch repository, so it checks that one. */
function checkTree() {
    return spawnSync(process.execPath, [path.join(dir, "scripts/gua/licensed-assets/check-tree.mjs")], {
        encoding: "utf8",
    });
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gua-check-tree-"));
    execFileSync("git", ["init", "--quiet"], { cwd: dir });
    for (const script of ["check-tree.mjs", "restricted.mjs"]) {
        write(`scripts/gua/licensed-assets/${script}`, fs.readFileSync(path.join(SCRIPTS, script)));
    }
    const file = "photo-licensed.webp";
    const manifest = {
        artworks: [
            { id: "photo-free", files: { light: "photo-free.webp", dark: "photo-free.webp" }, sha256: {} },
            {
                id: "photo-licensed",
                files: { light: file, dark: file },
                sha256: { [file]: hash(STILL) },
                restricted: true,
            },
        ],
    };
    write("res/img/gua/wallpapers/manifest.json", JSON.stringify(manifest));
    write("res/img/gua/wallpapers/licensed-thumbnails.json", JSON.stringify({ [file]: hash(THUMBNAIL) }));
    write("res/img/gua/wallpapers/photo-free.webp", "free still");
    track(".");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("passes a tree that names the restricted artwork but holds none of its files", () => {
    const result = checkTree();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /tracked files hold none of the 1 restricted file\(s\)/);
});

test("finds a restricted file by its name, in any case", () => {
    write("res/img/gua/wallpapers/thumbnails/Photo-Licensed.WEBP", "anything");
    track("res/img/gua/wallpapers/thumbnails/Photo-Licensed.WEBP");
    const result = checkTree();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Photo-Licensed\.WEBP has the name of a file of photo-licensed/);
});

test("finds the still or the thumbnail by its bytes under another name", () => {
    write("docs/still.webp", STILL);
    write("docs/thumbnail.bin", THUMBNAIL);
    track("docs");
    const result = checkTree();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /docs\/still\.webp has the bytes of photo-licensed \(photo-licensed\.webp\)/);
    assert.match(result.stderr, /docs\/thumbnail\.bin has the bytes of photo-licensed \(thumbnails\/photo-licensed/);
});

test("finds anything tracked where official builds stage the store", () => {
    write(".licensed-store/README.md", "store");
    write("res/img/gua/wallpapers/licensed/other.webp", "other");
    write("src/gua/chatTheme/model/licensedArtworkAssets.staged.ts", "export {};");
    track(".licensed-store", "res/img/gua/wallpapers/licensed", "src/gua/chatTheme/model");
    const result = checkTree();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /\.licensed-store\/README\.md is in \.licensed-store/);
    assert.match(result.stderr, /licensed\/other\.webp is in res\/img\/gua\/wallpapers\/licensed/);
    assert.match(result.stderr, /licensedArtworkAssets\.staged\.ts is in src\/gua/);
});

test("ignores untracked files and tracked files deleted from the working tree", () => {
    write("res/img/gua/wallpapers/photo-licensed.webp", STILL);
    fs.rmSync(path.join(dir, "res/img/gua/wallpapers/photo-free.webp"));
    assert.equal(checkTree().status, 0);
});

test("reports a manifest it cannot read", () => {
    write("res/img/gua/wallpapers/manifest.json", "{");
    const result = checkTree();
    assert.equal(result.status, 2);
    assert.match(result.stderr, /could not check the tree/);
});
