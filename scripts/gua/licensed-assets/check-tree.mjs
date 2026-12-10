#!/usr/bin/env node
/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Fails if git tracks a licensed file: a file with the name of a file the manifest marks "restricted", a file with
// the bytes of one or of its thumbnail under any name, or anything where official builds stage the private store.
//
//   node scripts/gua/licensed-assets/check-tree.mjs
//
// Exit codes: 0 nothing found, 1 found something, 2 could not check.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MANIFEST, restrictedFiles, sha256, STAGED_DIR, STAGED_MODULE, STORE_CHECKOUT } from "./restricted.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function staging(file) {
    if (file === STAGED_MODULE) return STAGED_MODULE;
    return [STORE_CHECKOUT, STAGED_DIR].find((dir) => file.startsWith(`${dir}/`));
}

function findings(root) {
    const { names, hashes } = restrictedFiles(root);
    const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, maxBuffer: 1 << 28 })
        .toString("utf8")
        .split("\0")
        .filter(Boolean);
    const found = [];
    for (const file of tracked) {
        const where = staging(file);
        const name = names.get(path.posix.basename(file).toLowerCase());
        if (where) {
            found.push(`${file} is in ${where}, where only official builds stage licensed files`);
            continue;
        }
        if (name) {
            found.push(`${file} has the name of a file of ${name}, which is restricted`);
            continue;
        }
        // Symlinks and files deleted from the working tree have no bytes of their own to compare.
        const stat = fs.lstatSync(path.join(root, file), { throwIfNoEntry: false });
        if (!stat?.isFile()) continue;
        const match = hashes.get(sha256(fs.readFileSync(path.join(root, file))));
        if (match) found.push(`${file} has the bytes of ${match}, which is restricted`);
    }
    return { found, checked: tracked.length, restricted: names.size };
}

function main() {
    let result;
    try {
        result = findings(ROOT);
    } catch (e) {
        console.error(`could not check the tree: ${e.message}`);
        return 2;
    }
    if (result.found.length) {
        for (const line of result.found) console.error(line);
        console.error(`Licensed artwork belongs only in the private store; see ${MANIFEST} and README.md.`);
        return 1;
    }
    console.log(`${result.checked} tracked files hold none of the ${result.restricted} restricted file(s)`);
    return 0;
}

process.exitCode = main();
