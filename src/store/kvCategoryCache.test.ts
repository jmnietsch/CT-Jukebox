import { describe, expect, it } from 'vitest';
import { fakeKv } from '../test-support/fakes';
import { KvStore } from './kv';

const CATEGORY_POST = 'POST /custommodules/4/customdatacategories';

describe('KvStore category cache', () => {
    /**
     * Claim: A category that another client created after this store cached the (empty) category list is still found, so reads see the other client's values.
     * Checks: store A lists "recordings" (empty, caching the category list); store B then saves a value there; A.categoryId('recordings') returns B's category id and A.list('recordings') returns B's value.
     */
    it('finds a category created by someone else after the list was cached', async () => {
        const kv = fakeKv();
        const a = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await a.list('recordings')).toEqual([]);
        const b = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await b.save('recordings', { eventId: 1 });

        expect(await a.categoryId('recordings')).toBe(await b.categoryId('recordings'));
        expect((await a.list<{ eventId: number }>('recordings')).map((value) => value.data)).toEqual([{ eventId: 1 }]);
    });

    /**
     * Claim: Saving into a category that someone else created after the list was cached reuses that category instead of creating a second one with the same shorty.
     * Checks: after B created "recordings" (one category POST), A.save('recordings', ...) makes no further category POST, and both values end up in the one "recordings" category.
     */
    it('does not create a second category with the same shorty', async () => {
        const kv = fakeKv();
        const a = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await a.categoryId('recordings')).toBeNull();
        const b = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await b.save('recordings', { eventId: 1 });
        expect(kv.calls.filter((call) => call === CATEGORY_POST)).toHaveLength(1);

        await a.save('recordings', { eventId: 2 });

        // The POST count is what proves the fix (fakeKv would merge a duplicate POST by shorty).
        expect(kv.calls.filter((call) => call === CATEGORY_POST)).toHaveLength(1);
        expect(kv.dump().recordings).toEqual([{ eventId: 1 }, { eventId: 2 }]);
    });

    /**
     * Claim: A category that really does not exist is still reported as missing without creating anything.
     * Checks: categoryId('settings') on an empty module returns null and no POST call is made.
     */
    it('still reports a missing category without creating it', async () => {
        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await store.categoryId('settings')).toBeNull();
        expect(kv.calls.some((call) => call.startsWith('POST'))).toBe(false);
    });
});
