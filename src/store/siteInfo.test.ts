import { describe, expect, it } from 'vitest';
import type { CatalogService } from '../catalog/types';
import { fakeKv } from '../test-support/fakes';
import { appName } from '../utils/appName';
import { publishCatalog, publishSiteInfo, readCatalog, readListenerCatalog, readPublished } from './jukeboxData';
import { KvStore } from './kv';

const service = (eventId: number): CatalogService => ({
    version: 2,
    eventId,
    date: '2026-11-15',
    startDate: '2026-11-15T09:00:00Z',
    name: 'Gottesdienst',
    youtubeVideoId: 'vid',
    team: [],
    segments: [],
    publishedAt: '2026-11-16T00:00:00Z',
});

describe('main focus for listeners (site info in the catalog)', () => {
    /**
     * Claim: The listener page reads songs as the focus when nothing was chosen, and the chosen
     * focus once the admin published it; the services are read alongside, without the site info.
     * Checks: readListenerCatalog before and after publishSiteInfo('sermons').
     */
    it('defaults to songs and reads the published focus', async () => {
        const kv = fakeKv();
        kv.seed('catalog', service(1));
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await readListenerCatalog(store)).toEqual({ services: [service(1)], focus: 'songs' });
        expect(await publishSiteInfo(store, 'sermons')).toBe(true);
        expect(await readListenerCatalog(store)).toEqual({ services: [service(1)], focus: 'sermons' });
        expect(await readCatalog(store)).toEqual([service(1)]);
    });

    /**
     * Claim: Publishing the same focus again writes nothing, and the default needs no value.
     * Checks: return values and the catalog category's contents.
     */
    it('writes only when the focus changes', async () => {
        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await publishSiteInfo(store, 'songs')).toBe(false);
        expect(kv.dump().catalog).toBeUndefined();
        expect(await publishSiteInfo(store, 'sermons')).toBe(true);
        expect(await publishSiteInfo(store, 'sermons')).toBe(false);
        expect(await publishSiteInfo(store, 'songs')).toBe(true);
        expect(kv.dump().catalog).toEqual([{ type: 'site', version: 1, focus: 'songs' }]);
    });

    /**
     * Claim: Publishing the catalog neither removes nor counts the site info.
     * Checks: publish result, readPublished and the stored site info afterwards.
     */
    it('is left alone by publishing the catalog', async () => {
        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await publishSiteInfo(store, 'sermons');
        expect(await publishCatalog(store, [service(1)])).toEqual({ created: 1, updated: 0, unchanged: 0, removed: 0 });
        expect((await readPublished(store)).map((value) => value.data.eventId)).toEqual([1]);
        expect(kv.dump().catalog).toContainEqual({ type: 'site', version: 1, focus: 'sermons' });
    });

    /**
     * Claim: Opening the store takes over the name the extension has in ChurchTools.
     * Checks: store.moduleName and appName() after KvStore.open (the fake module is named "Lobpreis-Jukebox").
     */
    it('takes the extension name from ChurchTools', async () => {
        const store = await KvStore.open(fakeKv('jukebox').client, 'jukebox');
        expect(store.moduleName).toBe('Lobpreis-Jukebox');
        expect(appName()).toBe('Lobpreis-Jukebox');
    });
});
