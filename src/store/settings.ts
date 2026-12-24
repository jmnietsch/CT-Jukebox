import { browserTimeZone, DEFAULT_MUSIC_SERVICES, DEFAULT_SERMON_SERVICES, isTimeZone } from '../catalog/build';
import { isModeId, modeOffer, type ModeId, type ModeOffer } from '../modes';
import type { KvStore, StoredValue } from './kv';

/** The build's default mode (extension.config.json "focus" or VITE_DEFAULT_FOCUS); 'songs' if unset. */
export const DEFAULT_MODE: ModeId = isModeId(import.meta.env.VITE_DEFAULT_FOCUS) ? import.meta.env.VITE_DEFAULT_FOCUS : 'songs';

/** What listeners can choose from, by the settings or the published site info. */
export function offerOf(stored: { focus?: unknown; modes?: unknown } | null | undefined): ModeOffer {
    return modeOffer(stored, DEFAULT_MODE);
}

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
    /**
     * The mode listeners start with, and the only one unless `modes` lists more; missing means
     * DEFAULT_MODE. Read with offerOf(). Published to listeners with the catalog.
     */
    focus?: ModeId;
    /** The enabled modes; only stored when there is more than one (new in 1.1.0). */
    modes?: ModeId[];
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
