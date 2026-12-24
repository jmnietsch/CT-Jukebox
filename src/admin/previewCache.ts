import type { SourceSnapshot } from '../catalog/ctSource';
import { CATALOG_VERSION, type CatalogService } from '../catalog/types';

/**
 * The Verwaltung's last built service list, kept in the browser so the table can be shown at
 * once while ChurchTools is asked again. It is only a picture of the last visit: the page
 * always rebuilds and replaces it. With it comes the snapshot of the Ablaufpläne and songs
 * ChurchTools answered, so older services need not be asked for on every visit.
 *
 * It holds Ablaufpläne, so it must not outlive the visit: it is kept in sessionStorage (gone
 * when the tab or the browser is closed) under the logged-in person's id (someone else who
 * logs in on the same tab never gets it).
 */
export interface PreviewCache {
    /** ISO time of the build. */
    savedAt: string;
    /** The settings the list was built with; a cache for other settings is not shown. */
    fromDate: string;
    calendarNames: string[];
    summary: string;
    services: CatalogService[];
    /** Services the admin had hidden, so the cached list doesn't show them for a moment. */
    hiddenIds?: number[];
    /** Missing when the browser had no room for it. */
    snapshot?: SourceSnapshot;
}

const CACHE_VERSION = 2;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Whose cache: the extension (several can run on one instance) and the logged-in person. */
export function previewCacheScope(extensionKey: string, personId: number | undefined): string {
    return `${extensionKey}:u${personId ?? 0}`;
}

function cacheKey(scope: string): string {
    return `${scope}:admin-preview`;
}

/**
 * Versions before 1.0 kept the list in localStorage, where it stayed after logout. Removes
 * that copy.
 */
export function dropLegacyPreviewCache(extensionKey: string): void {
    try {
        globalThis.localStorage?.removeItem(`${extensionKey}:admin-preview`);
    } catch {
        // Storage blocked: then there is no old copy either.
    }
}

function browserStorage(): Storage | null {
    try {
        return globalThis.sessionStorage ?? null;
    } catch {
        // Storage can be blocked (private mode, embedded page).
        return null;
    }
}

export function readPreviewCache(scope: string, storage: Storage | null = browserStorage()): PreviewCache | null {
    try {
        const raw = storage?.getItem(cacheKey(scope));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PreviewCache> & { version?: number; catalogVersion?: number };
        if (parsed.version !== CACHE_VERSION || parsed.catalogVersion !== CATALOG_VERSION) return null;
        if (
            typeof parsed.savedAt !== 'string' ||
            typeof parsed.fromDate !== 'string' ||
            typeof parsed.summary !== 'string' ||
            !Array.isArray(parsed.calendarNames) ||
            !Array.isArray(parsed.services) ||
            !parsed.services.every(
                (service) => Number.isSafeInteger(service?.eventId) && Array.isArray(service?.segments),
            )
        ) {
            return null;
        }
        const snapshot = parsed.snapshot;
        const snapshotOk =
            typeof snapshot === 'object' &&
            snapshot !== null &&
            typeof snapshot.agendas === 'object' &&
            snapshot.agendas !== null &&
            typeof snapshot.songs === 'object' &&
            snapshot.songs !== null &&
            Object.values(snapshot.agendas).every((agenda) => agenda === null || Array.isArray(agenda?.items));
        return {
            ...(snapshotOk ? { snapshot } : {}),
            savedAt: parsed.savedAt,
            fromDate: parsed.fromDate,
            calendarNames: parsed.calendarNames,
            summary: parsed.summary,
            services: parsed.services,
            ...(Array.isArray(parsed.hiddenIds) && parsed.hiddenIds.every((id) => Number.isSafeInteger(id))
                ? { hiddenIds: parsed.hiddenIds }
                : {}),
        };
    } catch {
        return null;
    }
}

/** Best effort: a full or blocked storage only means the next visit starts empty. */
export function writePreviewCache(
    scope: string,
    cache: PreviewCache,
    storage: Storage | null = browserStorage(),
): void {
    const write = (value: PreviewCache): void =>
        storage?.setItem(
            cacheKey(scope),
            JSON.stringify({ version: CACHE_VERSION, catalogVersion: CATALOG_VERSION, ...value }),
        );
    try {
        write(cache);
    } catch {
        try {
            // No room for the Ablaufpläne: keep at least the list.
            const { snapshot: _dropped, ...list } = cache;
            write(list);
        } catch {
            try {
                storage?.removeItem(cacheKey(scope));
            } catch {
                // Nothing else to do.
            }
        }
    }
}

/** Is the cached list for these settings? */
export function cacheMatches(cache: PreviewCache, fromDate: string, calendarNames: string[]): boolean {
    return cache.fromDate === fromDate && cache.calendarNames.join('\n') === calendarNames.join('\n');
}
