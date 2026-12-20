import { browserTimeZone, DEFAULT_MUSIC_SERVICES, DEFAULT_SERMON_SERVICES, isTimeZone } from '../catalog/build';
import type { KvStore, StoredValue } from './kv';

/**
 * What the jukebox is about: the songs of the services (default) or the sermons. Decides which
 * segments listeners see and how the page words things (jukebox/lib/focus.ts).
 */
export const FOCUSES = ['songs', 'sermons'] as const;
export type Focus = (typeof FOCUSES)[number];

export function isFocus(value: unknown): value is Focus {
    return typeof value === 'string' && (FOCUSES as readonly string[]).includes(value);
}

/** The build's default (extension.config.json "focus" or VITE_DEFAULT_FOCUS); 'songs' if unset. */
export const DEFAULT_FOCUS: Focus = isFocus(import.meta.env.VITE_DEFAULT_FOCUS) ? import.meta.env.VITE_DEFAULT_FOCUS : 'songs';

/** Jukebox settings (KV category "settings", one value). */
export interface JukeboxSettings {
    version: 1;
    /** Calendars whose events are services (D2). */
    calendarNames: string[];
    /** First service date in the catalog (D2: 2026-01-01). */
    fromDate: string;
    /** Church YouTube channel (@handle, UC… id or URL) for recording suggestions (Phase 3). */
    youtubeChannel?: string;
    /**
     * YouTube Data API key, restricted to the ChurchTools domains. Settings are readable by
     * jukebox admins only; the key is left out of backups.
     */
    youtubeApiKey?: string;
    /** Main focus; missing means DEFAULT_FOCUS. Published to listeners with the catalog. */
    focus?: Focus;
    /** Dienst names of the band (who played); missing means "Musik". */
    musicServices?: string[];
    /** Dienst names of the sermon (who preached, and Ablaufpunkte called so); missing means "Predigt". */
    sermonServices?: string[];
    /**
     * The church's time zone (IANA name), for the date of a service and of a recording.
     * Missing means the zone of the admin's browser; saving the Einstellungen stores it.
     */
    timeZone?: string;
}

/** The time zone to build the catalog with. */
export function timeZoneOf(settings: JukeboxSettings | null | undefined): string {
    return isTimeZone(settings?.timeZone) ? settings.timeZone : browserTimeZone();
}

/** The Dienst names to build the catalog with. */
export function serviceNames(settings: JukeboxSettings): { musicServiceNames: string[]; sermonServiceNames: string[] } {
    return {
        musicServiceNames: settings.musicServices?.length ? [...settings.musicServices] : [...DEFAULT_MUSIC_SERVICES],
        sermonServiceNames: settings.sermonServices?.length ? [...settings.sermonServices] : [...DEFAULT_SERMON_SERVICES],
    };
}

export const DEFAULT_JUKEBOX_SETTINGS: JukeboxSettings = {
    version: 1,
    calendarNames: ['Gottesdienst'],
    fromDate: '2026-01-01',
};

export async function readSettings(store: KvStore): Promise<StoredValue<JukeboxSettings> | null> {
    const [first] = await store.list<JukeboxSettings>('settings');
    if (!first) return null;
    return { valueId: first.valueId, data: { ...DEFAULT_JUKEBOX_SETTINGS, ...first.data } };
}

export async function saveSettings(
    store: KvStore,
    settings: JukeboxSettings,
    existing: StoredValue<JukeboxSettings> | null,
): Promise<StoredValue<JukeboxSettings>> {
    const valueId = await store.save('settings', settings, existing?.valueId);
    return { valueId, data: settings };
}
