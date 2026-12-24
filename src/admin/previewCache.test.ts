import { describe, expect, it } from 'vitest';
import type { CatalogService } from '../catalog/types';
import {
    cacheMatches,
    previewCacheScope,
    readPreviewCache,
    writePreviewCache,
    type PreviewCache,
} from './previewCache';

function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
    };
}

const service: CatalogService = {
    version: 2,
    eventId: 7,
    date: '2026-01-04',
    startDate: '2026-01-04T09:00:00Z',
    name: 'Gottesdienst',
    youtubeVideoId: 'abc',
    team: [],
    segments: [],
    publishedAt: '2026-01-05T00:00:00Z',
};

const cache: PreviewCache = {
    savedAt: '2026-12-20T12:00:00.000Z',
    fromDate: '2026-01-01',
    calendarNames: ['Gottesdienst'],
    summary: 'Mit Ablaufplan seit 01. Januar 2026.',
    services: [service],
};

describe('preview cache', () => {
    it('reads back what was written, per extension key', () => {
        const storage = memoryStorage();
        writePreviewCache('lobpreis-jukebox', cache, storage);
        expect(readPreviewCache('lobpreis-jukebox', storage)).toEqual(cache);
        expect(readPreviewCache('jbox', storage)).toBeNull();
    });

    /**
     * Claim: The ids of hidden services are kept with the list; a broken list of ids is dropped, the rest of the cache stays.
     * Checks: hiddenIds [2064] reads back; hiddenIds ["x"] reads back as the cache without hiddenIds.
     */
    it('keeps the hidden services with the list', () => {
        const storage = memoryStorage();
        writePreviewCache('jukebox:u17', { ...cache, hiddenIds: [2064] }, storage);
        expect(readPreviewCache('jukebox:u17', storage)?.hiddenIds).toEqual([2064]);
        writePreviewCache('jukebox:u17', { ...cache, hiddenIds: ['x' as unknown as number] }, storage);
        expect(readPreviewCache('jukebox:u17', storage)).toEqual(cache);
    });

    /**
     * Claim: The cache of one person is not read for another person, nor for another extension key.
     * Checks: a list written under the scope of key "jukebox" and person 17 is read back under that scope and is null for person 18, for no person, and for the key "jukebox-sermon".
     */
    it('is kept per extension key and person', () => {
        const storage = memoryStorage();
        writePreviewCache(previewCacheScope('jukebox', 17), cache, storage);
        expect(readPreviewCache(previewCacheScope('jukebox', 17), storage)).toEqual(cache);
        expect(readPreviewCache(previewCacheScope('jukebox', 18), storage)).toBeNull();
        expect(readPreviewCache(previewCacheScope('jukebox', undefined), storage)).toBeNull();
        expect(readPreviewCache(previewCacheScope('jukebox-sermon', 17), storage)).toBeNull();
    });

    it('ignores damaged entries and other versions', () => {
        const key = 'lobpreis-jukebox:admin-preview';
        expect(readPreviewCache('lobpreis-jukebox', memoryStorage({ [key]: '{not json' }))).toBeNull();
        expect(
            readPreviewCache('lobpreis-jukebox', memoryStorage({ [key]: JSON.stringify({ version: 99, ...cache }) })),
        ).toBeNull();
        expect(
            readPreviewCache(
                'lobpreis-jukebox',
                memoryStorage({
                    [key]: JSON.stringify({ version: 1, catalogVersion: 2, ...cache, services: [{ eventId: 'x' }] }),
                }),
            ),
        ).toBeNull();
        expect(readPreviewCache('lobpreis-jukebox', null)).toBeNull();
    });

    it('survives a storage that refuses to write', () => {
        const storage = memoryStorage();
        storage.setItem = () => {
            throw new Error('quota');
        };
        expect(() => writePreviewCache('lobpreis-jukebox', cache, storage)).not.toThrow();
    });

    it('only matches the settings it was built with', () => {
        expect(cacheMatches(cache, '2026-01-01', ['Gottesdienst'])).toBe(true);
        expect(cacheMatches(cache, '2025-01-01', ['Gottesdienst'])).toBe(false);
        expect(cacheMatches(cache, '2026-01-01', ['Gottesdienst', 'Jugendgottesdienst'])).toBe(false);
    });
});
