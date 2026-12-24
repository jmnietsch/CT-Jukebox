import { CATALOG_VERSION, type CatalogService, type RecordingEntry } from '../catalog/types';
import { mapLimit } from '../catalog/mapLimit';
import type { KvStore, StoredValue } from './kv';
import { storedOffer, type ModeId, type ModeOffer } from '../modes';
import { DEFAULT_MODE, offerOf } from './settings';
import { locale, t } from '../i18n/i18n';

/**
 * The one value in the catalog category that is not a service: what listeners need to know
 * besides the services. Listeners may read the catalog only, not the settings, so the admin's
 * choice of modes is published here.
 */
export interface SiteInfo {
    type: 'site';
    version: 1;
    /** The start mode; the only one when `modes` is missing (always so in 1.0.0). */
    focus: ModeId;
    modes?: ModeId[];
}

function isSiteInfo(data: unknown): data is SiteInfo {
    return (data as SiteInfo | null)?.type === 'site';
}

function isServiceValue(value: StoredValue<unknown>): value is StoredValue<CatalogService> {
    return !isSiteInfo(value.data) && Number.isSafeInteger((value.data as CatalogService | null)?.eventId);
}

function currentServices(values: Array<StoredValue<unknown>>): CatalogService[] {
    return values
        .filter(isServiceValue)
        .map((value) => value.data)
        .filter((service) => service.version === CATALOG_VERSION);
}

function publishedOffer(values: Array<StoredValue<unknown>>): ModeOffer {
    return offerOf(values.find((value) => isSiteInfo(value.data))?.data as SiteInfo | undefined);
}

/** Published services, for listeners. Entries of other catalog versions are ignored. */
export async function readCatalog(store: KvStore): Promise<CatalogService[]> {
    return currentServices(await store.list<unknown>('catalog'));
}

/** What the listener page needs: the published services and the modes, in one request. */
export async function readListenerCatalog(store: KvStore): Promise<{ services: CatalogService[]; offer: ModeOffer }> {
    const values = await store.list<unknown>('catalog');
    return { services: currentServices(values), offer: publishedOffer(values) };
}

/**
 * Publishes the modes for listeners if they differ from the published one. Returns true when
 * something was written. Without a catalog category there is nothing to show yet, but the
 * category is created so the choice is there once services are published.
 */
export async function publishSiteInfo(store: KvStore, offer: ModeOffer): Promise<boolean> {
    const values = await store.list<unknown>('catalog');
    const existing = values.find((value) => isSiteInfo(value.data)) as StoredValue<SiteInfo> | undefined;
    const info: SiteInfo = { type: 'site', version: 1, ...storedOffer(offer) };
    if (existing && JSON.stringify(existing.data) === JSON.stringify(info)) return false;
    if (!existing && !info.modes && info.focus === DEFAULT_MODE) return false;
    await store.categoryId('catalog', true);
    await store.save('catalog', info, existing?.valueId);
    return true;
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

/** Someone else saved this service's recording since it was loaded. */
export class RecordingConflictError extends Error {
    readonly current: StoredValue<RecordingEntry>;

    constructor(current: StoredValue<RecordingEntry>) {
        const who = current.data.updatedBy?.name;
        const when = current.data.updatedAt ? new Date(current.data.updatedAt).toLocaleString(locale()) : '';
        const changed = who
            ? t('Dieser Gottesdienst wurde inzwischen von {who} geändert', { who })
            : t('Dieser Gottesdienst wurde inzwischen geändert');
        super(
            `${changed}${when ? ` (${when})` : ''}. ` +
                t('Neu laden, um die Änderungen zu sehen, oder trotzdem speichern und sie überschreiben.'),
        );
        this.current = current;
    }
}

/**
 * Optimistic concurrency: re-reads the entry before writing and refuses when it
 * changed since `loaded` was read, unless `force` is set. Values have no key, so the
 * category is listed and searched by event id.
 */
export async function saveRecordingChecked(
    store: KvStore,
    entry: RecordingEntry,
    loaded: StoredValue<RecordingEntry> | undefined,
    force = false,
): Promise<StoredValue<RecordingEntry>> {
    const current = (await readRecordings(store)).get(entry.eventId);
    if (!force && current && current.data.updatedAt !== loaded?.data.updatedAt) {
        throw new RecordingConflictError(current);
    }
    return saveRecording(store, entry, current ?? loaded);
}

/** Writes one service's catalog value (after saving in the editor), creating it if needed. */
export async function publishService(store: KvStore, service: CatalogService): Promise<void> {
    const existing = (await readPublished(store)).find((value) => value.data.eventId === service.eventId);
    await store.save('catalog', service, existing?.valueId);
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

export interface CatalogDiff<T extends { data: CatalogService }> {
    /** In the preview, not published yet. */
    created: CatalogService[];
    /** Published, but the preview differs (ignoring the publish stamp). */
    updated: Array<{ service: CatalogService; old: T }>;
    unchanged: CatalogService[];
    /** Published, no longer in the preview. */
    removed: T[];
}

/**
 * Compares a built preview with the published catalog values. Pure; publishCatalog writes what
 * it reports, and the admin view shows it as the publish status.
 */
export function diffCatalog<T extends { data: CatalogService }>(
    published: T[],
    services: CatalogService[],
): CatalogDiff<T> {
    const byEvent = new Map(published.map((value) => [value.data?.eventId, value]));
    const diff: CatalogDiff<T> = { created: [], updated: [], unchanged: [], removed: [] };
    for (const service of services) {
        const old = byEvent.get(service.eventId);
        byEvent.delete(service.eventId);
        if (!old) diff.created.push(service);
        else if (old.data.version === service.version && withoutStamp(old.data) === withoutStamp(service)) {
            diff.unchanged.push(service);
        } else diff.updated.push({ service, old });
    }
    diff.removed = [...byEvent.values()];
    return diff;
}

/** Event ids of services whose published state differs from the preview (removed ones included). */
export function unpublishedEventIds(diff: CatalogDiff<{ data: CatalogService }>): Set<number> {
    return new Set([
        ...diff.created.map((service) => service.eventId),
        ...diff.updated.map(({ service }) => service.eventId),
        ...diff.removed.map((value) => value.data?.eventId).filter((id): id is number => Number.isSafeInteger(id)),
    ]);
}

/** The published service values with their value ids, for diffCatalog (the site info is left out). */
export async function readPublished(store: KvStore): Promise<Array<StoredValue<CatalogService>>> {
    return (await store.list<unknown>('catalog')).filter(isServiceValue);
}

/**
 * Writes one value per service and removes services that are no longer in the catalog.
 * Unchanged services are not rewritten, so republishing is cheap.
 */
export async function publishCatalog(store: KvStore, services: CatalogService[]): Promise<PublishResult> {
    const diff = diffCatalog(await readPublished(store), services);
    const writes: Array<() => Promise<unknown>> = [
        ...diff.created.map((service) => () => store.save('catalog', service)),
        ...diff.updated.map(
            ({ service, old }) =>
                () =>
                    store.save('catalog', service, old.valueId),
        ),
        ...diff.removed.map((stale) => () => store.remove('catalog', stale.valueId)),
    ];
    // The category must exist before parallel writes, or each would try to create it.
    if (writes.length > 0) await store.categoryId('catalog', true);
    await mapLimit(writes, 4, (write) => write());
    return {
        created: diff.created.length,
        updated: diff.updated.length,
        unchanged: diff.unchanged.length,
        removed: diff.removed.length,
    };
}

/** Services the admin has not hidden, in their order: what gets published and counted. */
export function withoutHidden(
    services: CatalogService[],
    recordings: ReadonlyMap<number, { data: RecordingEntry }>,
): CatalogService[] {
    return services.filter((service) => !recordings.get(service.eventId)?.data.hidden);
}

/**
 * Hides a service in the Verwaltung, or shows it again. Works on the entry as it is stored now
 * (time marks may have been saved in the editor meanwhile); a service without an entry gets
 * one without a recording. Returns the stored value (undefined: nothing stored, nothing to show).
 */
export async function setServiceHidden(
    store: KvStore,
    eventId: number,
    hidden: boolean,
    now: Date = new Date(),
): Promise<StoredValue<RecordingEntry> | undefined> {
    const existing = (await readRecordings(store)).get(eventId);
    if (!!existing?.data.hidden === hidden) return existing;
    const entry: RecordingEntry = {
        version: 1,
        eventId,
        youtubeVideoId: null,
        timings: {},
        ...existing?.data,
        updatedAt: now.toISOString(),
    };
    if (hidden) entry.hidden = true;
    else delete entry.hidden;
    return saveRecording(store, entry, existing);
}
