/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EN } from './en';
import { chooseLanguage, language, setLanguage, t } from './i18n';

afterEach(() => setLanguage('de'));

describe('i18n', () => {
    /** Claim: German is the source text; English comes from the catalogue, with placeholders filled. */
    it('translates with placeholders and falls back to the German text', () => {
        expect(t('{timed} von {count} Liedern markiert', { timed: 1, count: 4 })).toBe('1 von 4 Liedern markiert');
        setLanguage('en');
        expect(language()).toBe('en');
        expect(t('{timed} von {count} Liedern markiert', { timed: 1, count: 4 })).toBe('1 of 4 songs marked');
        expect(t('Gibt es nicht im Katalog')).toBe('Gibt es nicht im Katalog');
    });

    /**
     * Claim: The first supported signal wins; unsupported signals mean English; no signal means German.
     */
    it('chooses the language from the signals', () => {
        expect(chooseLanguage([undefined, 'en-US', 'de'])).toBe('en');
        expect(chooseLanguage(['de-AT', 'en'])).toBe('de');
        expect(chooseLanguage(['fr-FR', 'it'])).toBe('en');
        expect(chooseLanguage(['fr', 'de-CH'])).toBe('de');
        expect(chooseLanguage([null, '', undefined])).toBe('de');
    });

    /**
     * Claim: Every text the code passes to t() as a literal has an English entry, and every
     * English entry keeps the placeholders of its German key.
     * Checks: all t('…') / t("…") literals in src (tests left out) against EN.
     */
    it('has an English text for every translated literal', () => {
        const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (
                    /\.ts$/.test(entry.name) &&
                    !/\.test\.ts$/.test(entry.name) &&
                    !full.includes(`${path.sep}i18n${path.sep}`)
                )
                    files.push(full);
            }
        };
        walk(root);
        const missing: string[] = [];
        const literal = /\bt\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
        for (const file of files) {
            for (const match of fs.readFileSync(file, 'utf8').matchAll(literal)) {
                const key = match[1]
                    .slice(1, -1)
                    .replace(/\\(['"])/g, '$1')
                    .replace(/\\n/g, '\n')
                    .normalize('NFC');
                if (!(key in EN)) missing.push(`${path.relative(root, file)}: ${key}`);
            }
        }
        expect(missing).toEqual([]);
        for (const [key, value] of Object.entries(EN)) {
            const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
            expect(placeholders(value), key).toEqual(placeholders(key));
        }
    });
});
