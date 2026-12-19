import type { KvStore, StoredValue } from './kv';

/** Jukebox settings (KV category "settings", one value). */
export interface JukeboxSettings {
    version: 1;
    /** Calendars whose events are services (D2). */
    calendarNames: string[];
    /** First service date in the catalog (D2: 2026-01-01). */
    fromDate: string;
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
