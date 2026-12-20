#!/usr/bin/env node
/**
 * Packages dist/ into releases/<extension key>-v<version>-<git hash>.zip for upload to ChurchTools.
 *
 * Based on scripts/package.js from churchtools/extension-boilerplate (aaddfe6). Changes:
 * - The original called os.platform() without importing os, so it crashed everywhere.
 * - The original produced different layouts per OS (Windows: dist contents at the zip root,
 *   Unix: a dist/ folder inside the zip). This version writes the zip in Node (fflate) with
 *   one layout on every OS.
 *
 * Layout (UNVERIFIED which one ChurchTools expects):
 *   default         index.html and assets/ at the zip root
 *   --layout=folder everything inside a dist/ folder (what the boilerplate's Unix branch did)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const buildConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'extension.config.json'), 'utf8'));
// The zip is named after the extension key it was built for (VITE_KEY overrides the config).
function keyFromDotEnv() {
    for (const file of ['.env.production.local', '.env.local', '.env.production', '.env']) {
        const full = path.join(rootDir, file);
        if (!fs.existsSync(full)) continue;
        const match = /^\s*VITE_KEY\s*=\s*["']?([^"'\s#]+)/m.exec(fs.readFileSync(full, 'utf8'));
        if (match) return match[1];
    }
    return undefined;
}
const extensionKey = process.env.VITE_KEY || keyFromDotEnv() || buildConfig.key;
const layout = process.argv.includes('--layout=folder') ? 'folder' : 'root';

let gitHash;
try {
    gitHash = execSync('git rev-parse --short HEAD', { cwd: rootDir, encoding: 'utf8' }).trim();
} catch {
    console.warn('Warning: could not get git hash, using timestamp');
    gitHash = Date.now().toString(36);
}

const distDir = path.join(rootDir, 'dist');
if (!fs.existsSync(distDir)) {
    console.error('Error: dist directory not found. Run "npm run build" first.');
    process.exit(1);
}

/** Collects files below dir as { 'posix/relative/path': Uint8Array }, skipping source maps. */
function collect(dir, prefix, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) collect(full, rel, out);
        else if (!entry.name.endsWith('.map') && entry.name !== '.DS_Store') {
            out[rel] = new Uint8Array(fs.readFileSync(full));
        }
    }
    return out;
}

const files = collect(distDir, layout === 'folder' ? 'dist' : '', {});
const suffix = layout === 'folder' ? '-folder' : '';
// --no-hash: plain <key>-v<version>.zip, for GitHub releases (scripts/release.mjs).
const hashPart = process.argv.includes('--no-hash') ? '' : `-${gitHash}`;
const archiveName = `${extensionKey}-v${packageJson.version}${hashPart}${suffix}.zip`;
const releasesDir = path.join(rootDir, 'releases');
fs.mkdirSync(releasesDir, { recursive: true });
const archivePath = path.join(releasesDir, archiveName);
fs.writeFileSync(archivePath, zipSync(files, { level: 9 }));

console.log(`Created ${path.relative(rootDir, archivePath)} (${layout} layout)`);
for (const name of Object.keys(files)) console.log(`  ${name}`);
console.log(`Size: ${(fs.statSync(archivePath).size / 1024).toFixed(1)} KiB`);
