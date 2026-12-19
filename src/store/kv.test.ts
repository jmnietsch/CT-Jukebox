import { describe, expect, it } from 'vitest';
import type { CatalogService } from '../catalog/types';
import { publishCatalog, publishService, readCatalog, readRecordings, RecordingConflictError, saveRecordingChecked } from './jukeboxData';
import type { RecordingEntry } from '../catalog/types';
import { KvStore, ModuleNotFoundError, type KvClient } from './kv';

/** In-memory stand-in for the /custommodules API. */
function fakeClient(modules = [{ id: 4, shorty: 'lobpreis-jukebox' }]) {
    const categories: Array<{ id: number; shorty: string }> = [];
    const values = new Map<number, Array<{ id: number; value: string }>>();
    let nextId = 100;
    const calls: string[] = [];
    const client: KvClient = {
        async get<T>(uri: string) {
            calls.push(`GET ${uri}`);
            if (uri === '/custommodules') return modules as T;
            if (uri === '/custommodules/4/customdatacategories') return categories as T;
            const match = /customdatacategories\/(\d+)\/customdatavalues$/.exec(uri);
            if (match) return (values.get(Number(match[1])) ?? []) as T;
            throw new Error(`unexpected GET ${uri}`);
        },
        async post<T>(uri: string, body?: Record<string, unknown>) {
            calls.push(`POST ${uri}`);
            if (uri === '/custommodules/4/customdatacategories') {
                const category = { id: nextId++, shorty: String(body!.shorty) };
                categories.push(category);
                return category as T;
            }
            const match = /customdatacategories\/(\d+)\/customdatavalues$/.exec(uri)!;
            const value = { id: nextId++, value: String(body!.value) };
            values.set(Number(match[1]), [...(values.get(Number(match[1])) ?? []), value]);
            return value as T;
        },
        async put<T>(uri: string, body: Record<string, unknown>) {
            calls.push(`PUT ${uri}`);
            const match = /customdatacategories\/(\d+)\/customdatavalues\/(\d+)$/.exec(uri)!;
            const list = values.get(Number(match[1]))!;
            list.find((entry) => entry.id === Number(match[2]))!.value = String(body.value);
            return {} as T;
        },
        async deleteApi<T>(uri: string) {
            calls.push(`DELETE ${uri}`);
            const match = /customdatacategories\/(\d+)\/customdatavalues\/(\d+)$/.exec(uri)!;
            values.set(
                Number(match[1]),
                values.get(Number(match[1]))!.filter((entry) => entry.id !== Number(match[2])),
            );
            return {} as T;
        },
    };
    return { client, calls, values };
}

const service = (eventId: number, name = 'Gottesdienst'): CatalogService => ({
    version: 2,
    eventId,
    date: '2026-01-04',
    startDate: '2026-01-04T09:00:00Z',
    name,
    youtubeVideoId: null,
    team: [],
    segments: [],
    publishedAt: new Date().toISOString(),
});

describe('KvStore', () => {
    it('reports a missing module', async () => {
        await expect(KvStore.open(fakeClient([]).client, 'lobpreis-jukebox')).rejects.toBeInstanceOf(
            ModuleNotFoundError,
        );
    });

    it('reads an empty catalog without creating anything', async () => {
        const fake = fakeClient();
        const store = await KvStore.open(fake.client, 'lobpreis-jukebox');
        expect(await readCatalog(store)).toEqual([]);
        expect(fake.calls.some((call) => call.startsWith('POST'))).toBe(false);
    });

    it('publishes, skips unchanged services, updates changed ones and removes stale ones', async () => {
        const fake = fakeClient();
        const store = await KvStore.open(fake.client, 'lobpreis-jukebox');
        expect(await publishCatalog(store, [service(1), service(2)])).toEqual({
            created: 2,
            updated: 0,
            unchanged: 0,
            removed: 0,
        });
        expect(await publishCatalog(store, [service(1), service(3, 'Neu')])).toEqual({
            created: 1,
            updated: 0,
            unchanged: 1,
            removed: 1,
        });
        expect(await publishCatalog(store, [service(1, 'Umbenannt'), service(3, 'Neu')])).toMatchObject({
            updated: 1,
            unchanged: 1,
        });
        const names = (await readCatalog(store)).map((entry) => `${entry.eventId} ${entry.name}`).sort();
        expect(names).toEqual(['1 Umbenannt', '3 Neu']);
    });

    it('refuses values over the API limit', async () => {
        const store = await KvStore.open(fakeClient().client, 'lobpreis-jukebox');
        await expect(store.save('catalog', { blob: 'x'.repeat(10001) })).rejects.toThrow(/zu groß/);
    });
});

describe('saveRecordingChecked', () => {
    const recording = (updatedAt: string, startSec = 1): RecordingEntry => ({
        version: 1,
        eventId: 7,
        youtubeVideoId: 'aaaaaaaaaaa',
        timings: { '1': { startSec, endSec: 9, gainDb: 0 } },
        updatedAt,
        updatedBy: { personId: 2, name: 'Anna' },
    });

    it('saves when nothing changed in between and refuses when someone else saved', async () => {
        const store = await KvStore.open(fakeClient().client, 'lobpreis-jukebox');
        const first = await saveRecordingChecked(store, recording('t1'), undefined);
        const second = await saveRecordingChecked(store, recording('t2', 2), first);
        expect(second.valueId).toBe(first.valueId);
        // A second editor still holds `first`:
        await expect(saveRecordingChecked(store, recording('t3', 3), first)).rejects.toBeInstanceOf(RecordingConflictError);
        await expect(saveRecordingChecked(store, recording('t3', 3), first)).rejects.toThrow(/von Anna/);
        await saveRecordingChecked(store, recording('t3', 3), first, true);
        const stored = await readRecordings(store);
        expect(stored.size).toBe(1);
        expect(stored.get(7)?.data.timings['1'].startSec).toBe(3);
    });

    it('refuses to create a second entry when another editor created one first', async () => {
        const store = await KvStore.open(fakeClient().client, 'lobpreis-jukebox');
        await saveRecordingChecked(store, recording('t1'), undefined);
        await expect(saveRecordingChecked(store, recording('t2'), undefined)).rejects.toBeInstanceOf(RecordingConflictError);
    });
});

describe('publishService', () => {
    it('creates the service value once and then replaces it', async () => {
        const fake = fakeClient();
        const store = await KvStore.open(fake.client, 'lobpreis-jukebox');
        await publishService(store, service(3, 'A'));
        await publishService(store, service(3, 'B'));
        const catalog = await readCatalog(store);
        expect(catalog.map((entry) => entry.name)).toEqual(['B']);
    });
});
