/**
 * Packs tools/segment-finder (the local script, without tests or caches) into
 * public/segment-finder.zip, so the built extension serves it and the editor can offer
 * „Skript herunterladen“. Runs before every build (see package.json).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(rootDir, 'tools', 'segment-finder');
const target = path.join(rootDir, 'public', 'segment-finder.zip');

const wanted = ['README.md', 'requirements.txt', 'find_segments.py', 'setup.bat', 'finde.bat', '.gitignore'];
const files = {};
const add = (relative) => {
    let data = fs.readFileSync(path.join(source, relative));
    // Windows batch files need CRLF line endings.
    if (relative.endsWith('.bat')) data = Buffer.from(data.toString('utf8').replace(/\r?\n/g, '\r\n'));
    files[`segment-finder/${relative}`] = new Uint8Array(data);
};
wanted.forEach(add);
for (const name of fs.readdirSync(path.join(source, 'segfinder')).sort()) {
    if (name.endsWith('.py')) add(`segfinder/${name}`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, zipSync(files, { level: 9 }));
console.log(
    `segment-finder.zip: ${Object.keys(files).length} Dateien, ${Math.round(fs.statSync(target).size / 1024)} KB`,
);
