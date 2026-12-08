#!/usr/bin/env node
/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Copies the restricted artworks of the manifest and their thumbnails from the licensed asset store into the build,
// each checked against its sha256 in this repository, and writes the module that webpack uses in place of
// licensedArtworkAssets.ts. Without a store the build omits them, unless --require asks for them.
//
//   node scripts/gua/licensed-assets/stage.mjs [--require] [--dir <store>]
//
// The store defaults to GUA_LICENSED_ASSETS_DIR. Exit codes: 0 staged or omitted, 1 missing or wrong files, 2 usage.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readRestricted, sha256, STAGED_DIR, STAGED_MODULE, stillFiles, THUMBNAIL_HASHES } from "./restricted.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const STAGED = path.join(ROOT, STAGED_DIR);

const HEADER = [
    "/*",
    "Copyright 2026 Gua",
    "",
    "SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only",
    "Please see LICENSE files in the repository root for full details.",
    "*/",
];

function parseArgs(argv) {
    const args = { require: false, dir: process.env.GUA_LICENSED_ASSETS_DIR || undefined };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--require") args.require = true;
        else if (argv[i] === "--dir" && i + 1 < argv.length) args.dir = argv[++i];
        else return undefined;
    }
    return args;
}

const camel = (file) => path.basename(file, ".webp").replace(/-([a-z0-9])/g, (_, next) => next.toUpperCase());

function stagedModule(artworks) {
    const imports = [];
    const stills = [];
    const thumbnails = [];
    for (const artwork of artworks) {
        for (const file of stillFiles(artwork)) {
            imports.push(`import ${camel(file)} from "../../../../${STAGED_DIR}/${file}";`);
            imports.push(`import ${camel(file)}Thumbnail from "../../../../${STAGED_DIR}/thumbnails/${file}";`);
        }
        const light = camel(artwork.files.light);
        const dark = camel(artwork.files.dark);
        stills.push(`    "${artwork.id}": { light: ${light}, dark: ${dark} },`);
        thumbnails.push(`    "${artwork.id}": { light: ${light}Thumbnail, dark: ${dark}Thumbnail },`);
    }
    return [
        ...HEADER,
        "",
        "// Written by scripts/gua/licensed-assets/stage.mjs from the licensed asset store.",
        "",
        ...imports,
        'import { type ArtworkId } from "./artworks";',
        "",
        "export const LICENSED_STILLS: Partial<Record<ArtworkId, { light: string; dark: string }>> = {",
        ...stills,
        "};",
        "",
        "export const LICENSED_THUMBNAILS: Partial<Record<ArtworkId, { light: string; dark: string }>> = {",
        ...thumbnails,
        "};",
        "",
    ].join("\n");
}

/** Problems with one file of the store, which must exist and have the given sha256. */
function check(file, expected, pinnedIn) {
    if (!expected) return [`${file} has no sha256 in ${pinnedIn}`];
    if (!fs.existsSync(file)) return [`${file} is missing`];
    return sha256(fs.readFileSync(file)) === expected ? [] : [`${file} does not match its sha256 in ${pinnedIn}`];
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args) {
        console.error("usage: stage.mjs [--require] [--dir <store>]");
        return 2;
    }
    const { artworks, thumbnails } = readRestricted(ROOT);
    const ids = artworks.map((artwork) => artwork.id).join(", ") || "nothing";

    fs.rmSync(STAGED, { recursive: true, force: true });
    fs.rmSync(path.join(ROOT, STAGED_MODULE), { force: true });

    if (!args.dir) {
        if (args.require) {
            console.error("A licensed asset store is required: pass --dir or set GUA_LICENSED_ASSETS_DIR.");
            return 1;
        }
        console.log(`no licensed asset store; omitting ${ids}`);
        return 0;
    }

    const store = path.resolve(args.dir, "wallpapers");
    const copies = new Map();
    const problems = [];
    for (const artwork of artworks) {
        for (const file of stillFiles(artwork)) {
            const still = path.join(store, file);
            const thumbnail = path.join(store, "thumbnails", file);
            problems.push(...check(still, artwork.sha256[file], "the manifest"));
            problems.push(...check(thumbnail, thumbnails[file], THUMBNAIL_HASHES));
            copies.set(still, path.join(STAGED, file));
            copies.set(thumbnail, path.join(STAGED, "thumbnails", file));
        }
    }
    if (problems.length > 0) {
        for (const problem of problems) console.error(problem);
        return 1;
    }

    for (const [from, to] of copies) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
    }
    if (artworks.length > 0) fs.writeFileSync(path.join(ROOT, STAGED_MODULE), stagedModule(artworks));
    console.log(`Staged ${copies.size} licensed files for ${ids}.`);
    return 0;
}

process.exitCode = main();
