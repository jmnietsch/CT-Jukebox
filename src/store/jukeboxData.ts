import { CATALOG_VERSION, type CatalogService, type RecordingEntry } from '../catalog/types';
import { mapLimit } from '../catalog/mapLimit';
import type { KvStore, StoredValue } from './kv';

/** Published services, for listeners. Entries of other catalog versions are ignored. */
export async function readCatalog(store: KvStore): Promise<CatalogService[]> {
    const values = await store.list<CatalogService>('catalog');
    return values.map((value) => value.data).filter((service) => service?.version === CATALOG_VERSION);
}

export async function readRecordings(store: KvStore): Promise<Map<number, StoredValue<RecordingEntry>>> {
    const values = await store.list<RecordingEntry>('recordings');
    return new Map(
        values.filter((value) => Number.isSafeInteger(value.data?.eventId)).map((value) => [value.data.eventId, value]),
    );
}

export async function saveRecording(
    store: KvStore,
    entry: RecordingEntry,
    existing?: StoredValue<RecordingEntry>,
): Promise<StoredValue<RecordingEntry>> {
    const valueId = await store.save('recordings', entry, existing?.valueId);
    return { valueId, data: entry };
}

export interface PublishResult {
    created: number;
    updated: number;
    unchanged: number;
    removed: number;
}

function withoutStamp(service: CatalogService): string {
    const { publishedAt: _ignored, ...rest } = service;
    return JSON.stringify(rest);
}

/**
 * Writes one value per service and removes services that are no longer in the catalog.
 * Unchanged services are not rewritten, so republishing is cheap.
 */
export async function publishCatalog(store: KvStore, services: CatalogService[]): Promise<PublishResult> {
    const existing = await store.list<CatalogService>('catalog');
    const byEvent = new Map(existing.map((value) => [value.data?.eventId, value]));
    const result: PublishResult = { created: 0, updated: 0, unchanged: 0, removed: 0 };

    const writes: Array<() => Promise<unknown>> = [];
    for (const service of services) {
        const old = byEvent.get(service.eventId);
        byEvent.delete(service.eventId);
        if (!old) {
            writes.push(() => store.save('catalog', service));
            result.created += 1;
        } else if (old.data.version === service.version && withoutStamp(old.data) === withoutStamp(service)) {
            result.unchanged += 1;
        } else {
            writes.push(() => store.save('catalog', service, old.valueId));
            result.updated += 1;
        }
    }
    for (const stale of byEvent.values()) {
        writes.push(() => store.remove('catalog', stale.valueId));
        result.removed += 1;
    }
    // The category must exist before parallel writes, or each would try to create it.
    if (writes.length > 0) await store.categoryId('catalog', true);
    await mapLimit(writes, 4, (write) => write());
    return result;
}
