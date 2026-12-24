#!/usr/bin/env node
/**
 * Builds every flavour listed in extension.config.json ("flavours") and packages each into
 * releases/<key>-v<version>.zip. Used by .github/workflows/release.yml; works locally too.
 *
 *   node scripts/release.mjs            all flavours, zips without git hash
 *   node scripts/release.mjs --hash     zips named <key>-v<version>-<hash>.zip
 *
 * Each flavour sets VITE_KEY, VITE_APP_NAME and VITE_DEFAULT_FOCUS for its build (vite.config.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(rootDir, 'extension.config.json'), 'utf8'));
const flavours = config.flavours?.length
    ? config.flavours
    : [{ key: config.key, name: config.name, focus: config.focus }];
const withHash = process.argv.includes('--hash');

function run(command, args, env = {}) {
    execFileSync(command, args, {
        cwd: rootDir,
        stdio: 'inherit',
        env: { ...process.env, ...env },
        shell: process.platform === 'win32',
    });
}

// Shared steps once: the segment finder bundle and the type check.
run('node', ['scripts/bundle-segment-finder.mjs']);
run('npx', ['tsc']);

for (const flavour of flavours) {
    console.log(`\n=== ${flavour.key} (${flavour.focus ?? 'songs'}) ===`);
    const env = { VITE_KEY: flavour.key, VITE_APP_NAME: flavour.name, VITE_DEFAULT_FOCUS: flavour.focus ?? 'songs' };
    fs.rmSync(path.join(rootDir, 'dist'), { recursive: true, force: true });
    run('npx', ['vite', 'build'], env);
    run('node', ['scripts/package.js', ...(withHash ? [] : ['--no-hash'])], env);
}
