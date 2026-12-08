#!/usr/bin/env node
/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Fails if a build output holds a restricted artwork or its thumbnail: a file with its name, also with the content
// hash webpack adds, a file with its bytes under any name, or a base64 data URL of its bytes inside a script, style
// sheet, page or source map. Builds that do not stage the private store must pass, so CI runs it on the webapp
// before uploading it.
//
//   node scripts/gua/licensed-assets/check-webapp.mjs <dir>...
//
// Exit codes: 0 nothing found, 1 found something, 2 bad arguments or an unreadable directory.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { restrictedFiles, sha256 } from "./restricted.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TEXT = new Set([".js", ".mjs", ".cjs", ".map", ".css", ".html", ".htm", ".json", ".svg", ".txt", ".webmanifest"]);
const DATA_URL = /base64,([A-Za-z0-9+/]+={0,2})/g;

/** webpack names an emitted asset `[name].[hash:7].[ext]`. */
const unhashed = (name) => name.replace(/\.[0-9a-f]{7,64}(\.[^.]+)$/, "$1");

function* files(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* files(full);
        else if (entry.isFile()) yield full;
    }
}

function check(dir, { names, hashes }) {
    const found = [];
    let count = 0;
    for (const file of files(dir)) {
        count++;
        const shown = path.relative(dir, file);
        const name = names.get(unhashed(path.basename(file).toLowerCase()));
        if (name) found.push(`${shown} has the name of a file of ${name}, which is restricted`);
        const bytes = fs.readFileSync(file);
        const match = hashes.get(sha256(bytes));
        if (match) found.push(`${shown} has the bytes of ${match}, which is restricted`);
        if (!TEXT.has(path.extname(file).toLowerCase())) continue;
        for (const [, data] of bytes.toString("latin1").matchAll(DATA_URL)) {
            const inlined = hashes.get(sha256(Buffer.from(data, "base64")));
            if (inlined) found.push(`${shown} inlines the bytes of ${inlined}, which is restricted`);
        }
    }
    return { found, count };
}

function main() {
    const dirs = process.argv.slice(2);
    if (!dirs.length || dirs.some((d) => d.startsWith("--"))) {
        console.error("usage: node scripts/gua/licensed-assets/check-webapp.mjs <dir>...");
        return 2;
    }
    const found = [];
    try {
        const restricted = restrictedFiles(ROOT);
        for (const dir of dirs) {
            if (!fs.statSync(dir).isDirectory()) throw new Error(`${dir} is not a directory`);
            const result = check(dir, restricted);
            found.push(...result.found.map((line) => `${dir}: ${line}`));
            console.log(`${dir}: ${result.count} files checked for ${restricted.hashes.size} restricted file(s)`);
        }
    } catch (e) {
        console.error(`could not check: ${e.message}`);
        return 2;
    }
    if (found.length) {
        for (const line of found) console.error(line);
        console.error("Only official builds, which stage the private store, may contain licensed artwork.");
        return 1;
    }
    return 0;
}

process.exitCode = main();
