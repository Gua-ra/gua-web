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
let store;

const staged = (...parts) => path.join(root, "res/img/gua/wallpapers/licensed", ...parts);
const stagedModule = () => path.join(root, "src/gua/chatTheme/model/licensedArtworkAssets.staged.ts");

/** Runs a copy of the script inside a scratch checkout, so it stages there. */
function stage(args, env = {}) {
    const { GUA_LICENSED_ASSETS_DIR: _, ...rest } = process.env;
    return spawnSync(process.execPath, [path.join(root, "scripts/gua/licensed-assets/stage.mjs"), ...args], {
        encoding: "utf8",
        env: { ...rest, ...env },
    });
}

function artwork(id, extra = {}) {
    const file = `${id}.webp`;
    return { id, section: "photos", files: { light: file, dark: file }, sha256: { [file]: hash(STILL) }, ...extra };
}

function pinThumbnails(pins) {
    fs.writeFileSync(path.join(root, "res/img/gua/wallpapers/licensed-thumbnails.json"), JSON.stringify(pins));
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gua-stage-"));
    root = path.join(dir, "checkout");
    store = path.join(dir, "store");
    fs.mkdirSync(path.join(root, "scripts/gua/licensed-assets"), { recursive: true });
    for (const script of ["stage.mjs", "restricted.mjs"]) {
        fs.copyFileSync(path.join(SCRIPTS, script), path.join(root, "scripts/gua/licensed-assets", script));
    }
    fs.mkdirSync(path.join(root, "res/img/gua/wallpapers"), { recursive: true });
    fs.mkdirSync(path.join(root, "src/gua/chatTheme/model"), { recursive: true });
    const manifest = { artworks: [artwork("photo-free"), artwork("photo-licensed", { restricted: true })] };
    fs.writeFileSync(path.join(root, "res/img/gua/wallpapers/manifest.json"), JSON.stringify(manifest));
    pinThumbnails({ "photo-licensed.webp": hash(THUMBNAIL) });
    fs.mkdirSync(path.join(store, "wallpapers/thumbnails"), { recursive: true });
    fs.writeFileSync(path.join(store, "wallpapers/photo-licensed.webp"), STILL);
    fs.writeFileSync(path.join(store, "wallpapers/thumbnails/photo-licensed.webp"), THUMBNAIL);
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("stages the restricted still, its thumbnail and the module from the store", () => {
    const result = stage(["--dir", store]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readFileSync(staged("photo-licensed.webp")), STILL);
    assert.deepEqual(fs.readFileSync(staged("thumbnails/photo-licensed.webp")), THUMBNAIL);
    assert.deepEqual(fs.readdirSync(staged()).sort(), ["photo-licensed.webp", "thumbnails"]);
    const module = fs.readFileSync(stagedModule(), "utf8");
    assert.match(module, /import photoLicensed from "\.\.\/\.\.\/\.\.\/\.\.\/res\/img\/gua\/wallpapers\/licensed\//);
    assert.match(module, /"photo-licensed": \{ light: photoLicensed, dark: photoLicensed \},/);
    assert.match(module, /"photo-licensed": \{ light: photoLicensedThumbnail, dark: photoLicensedThumbnail \},/);
    assert.doesNotMatch(module, /photo-free/);
});

test("reads the store from GUA_LICENSED_ASSETS_DIR, and --dir wins over it", () => {
    assert.equal(stage([], { GUA_LICENSED_ASSETS_DIR: store }).status, 0);
    assert.ok(fs.existsSync(staged("photo-licensed.webp")));
    const result = stage(["--dir", path.join(dir, "nowhere")], { GUA_LICENSED_ASSETS_DIR: store });
    assert.equal(result.status, 1);
});

test("fails on a missing file and leaves nothing staged", () => {
    assert.equal(stage(["--dir", store]).status, 0);
    fs.rmSync(path.join(store, "wallpapers/thumbnails/photo-licensed.webp"));
    const result = stage(["--dir", store]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /thumbnails\/photo-licensed\.webp is missing/);
    assert.ok(!fs.existsSync(staged()));
    assert.ok(!fs.existsSync(stagedModule()));
});

test("fails on a still that does not match the manifest", () => {
    fs.writeFileSync(path.join(store, "wallpapers/photo-licensed.webp"), "other bytes");
    const result = stage(["--dir", store]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /photo-licensed\.webp does not match its sha256 in the manifest/);
    assert.ok(!fs.existsSync(staged()));
});

test("fails on a thumbnail that does not match, or has no sha256 in this repository", () => {
    fs.writeFileSync(path.join(store, "wallpapers/thumbnails/photo-licensed.webp"), "other bytes");
    let result = stage(["--dir", store]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /thumbnails\/photo-licensed\.webp does not match its sha256 in .*licensed-thumbnails/);
    pinThumbnails({});
    result = stage(["--dir", store]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /thumbnails\/photo-licensed\.webp has no sha256 in .*licensed-thumbnails/);
    assert.ok(!fs.existsSync(staged()));
});

test("without a store, removes what an earlier run staged and names what it omits", () => {
    assert.equal(stage(["--dir", store]).status, 0);
    const result = stage([]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), "no licensed asset store; omitting photo-licensed");
    assert.ok(!fs.existsSync(staged()));
    assert.ok(!fs.existsSync(stagedModule()));
});

test("with --require, fails without a store", () => {
    const result = stage(["--require"]);
    assert.equal(result.status, 1);
    assert.ok(!fs.existsSync(staged()));
    assert.equal(stage(["--require", "--dir", store]).status, 0);
});

test("rejects unknown arguments", () => {
    assert.equal(stage(["--store", store]).status, 2);
    assert.equal(stage(["--dir"]).status, 2);
});
