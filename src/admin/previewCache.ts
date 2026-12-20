import { CATALOG_VERSION, type CatalogService } from '../catalog/types';

/**
 * The Verwaltung's last built service list, kept in the browser so the table can be shown at
 * once while ChurchTools is asked again (about 100 requests for a year of services). It is
 * only a picture of the last visit: the page always rebuilds and replaces it.
 * It holds what the published catalog holds (services, songs, first names), nothing more.
 */
export interface PreviewCache {
    /** ISO time of the build. */
    savedAt: string;
    /** The settings the list was built with; a cache for other settings is not shown. */
    fromDate: string;
    calendarNames: string[];
    summary: string;
    services: CatalogService[];
}

const CACHE_VERSION = 1;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

function cacheKey(extensionKey: string): string {
    return `${extensionKey}:admin-preview`;
}

function browserStorage(): Storage | null {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        // Storage can be blocked (private mode, embedded page).
        return null;
    }
}

export function readPreviewCache(extensionKey: string, storage: Storage | null = browserStorage()): PreviewCache | null {
    try {
        const raw = storage?.getItem(cacheKey(extensionKey));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PreviewCache> & { version?: number; catalogVersion?: number };
        if (parsed.version !== CACHE_VERSION || parsed.catalogVersion !== CATALOG_VERSION) return null;
        if (
            typeof parsed.savedAt !== 'string' ||
            typeof parsed.fromDate !== 'string' ||
            typeof parsed.summary !== 'string' ||
            !Array.isArray(parsed.calendarNames) ||
            !Array.isArray(parsed.services) ||
            !parsed.services.every((service) => Number.isSafeInteger(service?.eventId) && Array.isArray(service?.segments))
        ) {
            return null;
        }
        return {
            savedAt: parsed.savedAt,
            fromDate: parsed.fromDate,
            calendarNames: parsed.calendarNames,
            summary: parsed.summary,
            services: parsed.services,
        };
    } catch {
        return null;
    }
}

/** Best effort: a full or blocked storage only means the next visit starts empty. */
export function writePreviewCache(extensionKey: string, cache: PreviewCache, storage: Storage | null = browserStorage()): void {
    try {
        storage?.setItem(
            cacheKey(extensionKey),
            JSON.stringify({ version: CACHE_VERSION, catalogVersion: CATALOG_VERSION, ...cache }),
        );
    } catch {
        try {
            storage?.removeItem(cacheKey(extensionKey));
        } catch {
            // Nothing else to do.
        }
    }
}

/** Is the cached list for these settings? */
export function cacheMatches(cache: PreviewCache, fromDate: string, calendarNames: string[]): boolean {
    return cache.fromDate === fromDate && cache.calendarNames.join('\n') === calendarNames.join('\n');
}
