import {
    buildCatalogService,
    DEFAULT_SETTINGS,
    linkedSongIds,
    type CatalogSettings,
    type CtAgendaLike,
    type CtEventLike,
    type CtSongLike,
} from './build';
import { mapLimit } from './mapLimit';
import type { CatalogService, RecordingEntry } from './types';
import { t } from '../i18n/i18n';

/**
 * Reads the ChurchTools data the catalog is built from, with the session of whoever runs it
 * (the jukebox admin). The subset of churchtoolsClient we use, so tests can pass a fake.
 */
export interface CtApi {
    get<T>(uri: string, params?: Record<string, unknown>): Promise<T>;
    getAllPages<T>(uri: string, params?: Record<string, unknown>, resultsPerPage?: number): Promise<T[]>;
}

export interface SourceOptions {
    /** First day, inclusive. */
    from: string;
    /** Last day, inclusive. ChurchTools' `to` is exclusive, so one day is added. */
    until: string;
    /** Calendar ids of the services ("Gottesdienst", presumably 2; check on the instance). */
    calendarIds: string[] | Promise<string[]>;
    settings?: CatalogSettings;
    /**
     * Ablaufpläne and songs read on an earlier visit. Services before `refreshFrom` that are
     * in the snapshot are not asked for again; newer ones and unknown ones always are.
     * Leave it out to read everything (publishing, "Neu laden").
     */
    reuse?: { snapshot: SourceSnapshot; refreshFrom: string };
}

/** What ChurchTools answered, by id, so a later visit need not ask again (see SourceOptions.reuse). */
export interface SourceSnapshot {
    /** Event id -> Ablaufplan, or null for an event without one. */
    agendas: Record<string, CtAgendaLike | null>;
    songs: Record<string, CtSongLike>;
}

export function addDays(date: string, days: number): string {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** Most events `/events` returns per call (documented limit). */
export const EVENTS_PER_CALL = 100;

function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

/**
 * Events from `from` (inclusive) to `to` (exclusive). `/events` has no pagination meta, so a
 * full answer (EVENTS_PER_CALL events) may be cut off: then the window is halved and both halves
 * are read again. A single day that still comes back full is an error rather than a silent gap,
 * because publishing a catalog with missing services would delete their published entries.
 */
async function readEventWindow(api: CtApi, from: string, to: string, out: Map<number, CtEventLike>): Promise<void> {
    const events = await api.get<CtEventLike[]>('/events', {
        from,
        to,
        include: 'eventServices',
        limit: EVENTS_PER_CALL,
    });
    if (events.length >= EVENTS_PER_CALL) {
        const days = daysBetween(from, to);
        if (days <= 1) {
            throw new Error(
                t(
                    'Am {date} gibt es {count} oder mehr Termine; ChurchTools liefert nicht alle. Der Katalog wurde nicht gebaut.',
                    { date: from, count: EVENTS_PER_CALL },
                ),
            );
        }
        const middle = addDays(from, Math.floor(days / 2));
        await readEventWindow(api, from, middle, out);
        await readEventWindow(api, middle, to, out);
        return;
    }
    for (const event of events) if (event.id !== undefined) out.set(event.id, event);
}

/**
 * Services in the date range and calendars. The range is read in windows of 60 days, all at
 * once; a window that comes back full is split further (see readEventWindow).
 */
export async function listServices(api: CtApi, options: SourceOptions): Promise<CtEventLike[]> {
    const end = addDays(options.until, 1);
    const windows: Array<{ from: string; to: string }> = [];
    for (let from = options.from; from < end; from = addDays(from, 60)) {
        windows.push({ from, to: addDays(from, 60) < end ? addDays(from, 60) : end });
    }
    const [perWindow, calendarIds] = await Promise.all([
        mapLimit(windows, 6, async ({ from, to }) => {
            const found = new Map<number, CtEventLike>();
            await readEventWindow(api, from, to, found);
            return found;
        }),
        options.calendarIds,
    ]);
    // Merged in window order, so the result does not depend on which answer came first.
    const byId = new Map<number, CtEventLike>();
    for (const found of perWindow) for (const [id, event] of found) byId.set(id, event);
    const calendars = new Set(calendarIds);
    return [...byId.values()].filter(
        (event) => !event.isCanceled && event.calendar && calendars.has(event.calendar.domainIdentifier),
    );
}

function isNotFound(error: unknown): boolean {
    const status = (error as { response?: { status?: number }; status?: number } | null)?.response?.status;
    return status === 404 || (error as { status?: number } | null)?.status === 404;
}

/** The Ablaufplan, or null if the event has none. */
export async function getAgenda(api: CtApi, eventId: number): Promise<CtAgendaLike | null> {
    try {
        return await api.get<CtAgendaLike>(`/events/${eventId}/agenda`);
    } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
    }
}

export async function getSongs(api: CtApi, ids: number[]): Promise<Map<number, CtSongLike>> {
    if (ids.length === 0) return new Map();
    const songs = await api.getAllPages<CtSongLike>('/songs', { ids }, 200);
    return new Map(songs.filter((song) => song.id !== undefined).map((song) => [song.id!, song]));
}

/** Ids of the Dienste named in the settings, for the eventServices fallback. */
export async function musicServiceIds(api: CtApi, names: string[]): Promise<number[]> {
    return (await serviceIds(api, [names]))[0];
}

/** Ids of the Dienste per list of names, with one request (names compared case-insensitively). */
export async function serviceIds(api: CtApi, nameLists: ReadonlyArray<readonly string[]>): Promise<number[][]> {
    const services = await api.get<Array<{ id: number; name: string }>>('/services');
    const key = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('de');
    return nameLists.map((names) => {
        const wanted = new Set(names.map(key));
        return services.filter((service) => wanted.has(key(service.name))).map((service) => service.id);
    });
}

/**
 * The source with other Dienst names than it was read with (the Verwaltung starts reading
 * before its settings are loaded). Asks ChurchTools for the ids only when the names differ.
 */
export async function withServiceNames(
    api: CtApi,
    source: CatalogSource,
    names: Pick<CatalogSettings, 'musicServiceNames' | 'sermonServiceNames'> & { timeZone?: string },
): Promise<CatalogSource> {
    // The time zone needs no request: it only decides the date of each service when the catalog is assembled.
    if (names.timeZone && names.timeZone !== source.settings.timeZone) {
        source = { ...source, settings: { ...source.settings, timeZone: names.timeZone } };
    }
    const same = (a: readonly string[], b: readonly string[]) => a.join('\n') === b.join('\n');
    if (
        same(source.settings.musicServiceNames, names.musicServiceNames) &&
        same(source.settings.sermonServiceNames, names.sermonServiceNames)
    ) {
        return source;
    }
    const [musicIds, sermonIds] = await serviceIds(api, [names.musicServiceNames, names.sermonServiceNames]);
    return {
        ...source,
        settings: {
            ...source.settings,
            musicServiceNames: names.musicServiceNames,
            sermonServiceNames: names.sermonServiceNames,
            musicServiceIds: musicIds,
            sermonServiceIds: sermonIds,
        },
    };
}

export interface BuildResult {
    services: CatalogService[];
    /** Events without an Ablaufplan, so the admin sees why they're missing. */
    withoutAgenda: CtEventLike[];
    /** For the next visit, see SourceOptions.reuse. */
    snapshot: SourceSnapshot;
}

/** Ablaufpläne asked for at once. Browsers queue what the connection cannot carry. */
const AGENDA_REQUESTS = 12;

/** Events and their Ablaufpläne, before the recordings are merged in (see assembleCatalog). */
export interface CatalogSource {
    events: CtEventLike[];
    agendas: Map<number, CtAgendaLike>;
    withoutAgenda: CtEventLike[];
    settings: CatalogSettings;
    /** Songs taken over from an earlier visit. */
    knownSongs: Map<number, CtSongLike>;
    /** Events whose Ablaufplan was read from ChurchTools just now. */
    fresh: Set<number>;
}

/**
 * Reads the services and their Ablaufpläne. Needs no recordings, so it can run while the
 * extension's store is still being read.
 */
export async function readSource(api: CtApi, options: SourceOptions): Promise<CatalogSource> {
    const base = options.settings ?? DEFAULT_SETTINGS;
    const [[musicIds, sermonIds], events] = await Promise.all([
        serviceIds(api, [base.musicServiceNames, base.sermonServiceNames]),
        listServices(api, options),
    ]);
    const reuse = options.reuse;
    const reusable = (event: CtEventLike): boolean =>
        reuse !== undefined &&
        (event.startDate ?? '').slice(0, 10) !== '' &&
        (event.startDate ?? '').slice(0, 10) < reuse.refreshFrom &&
        Object.prototype.hasOwnProperty.call(reuse.snapshot.agendas, String(event.id));

    const fresh = new Set<number>();
    const fetched = await mapLimit(events, AGENDA_REQUESTS, (event) => {
        if (reusable(event)) return Promise.resolve(reuse!.snapshot.agendas[String(event.id)]);
        fresh.add(event.id!);
        return getAgenda(api, event.id!);
    });
    const agendas = new Map<number, CtAgendaLike>();
    const withoutAgenda: CtEventLike[] = [];
    events.forEach((event, index) => {
        const agenda = fetched[index];
        if (agenda) agendas.set(event.id!, agenda);
        else withoutAgenda.push(event);
    });
    const knownSongs = new Map<number, CtSongLike>(
        Object.entries(reuse?.snapshot.songs ?? {}).map(([id, song]) => [Number(id), song]),
    );
    return {
        events,
        agendas,
        withoutAgenda,
        settings: { ...base, musicServiceIds: musicIds, sermonServiceIds: sermonIds },
        knownSongs,
        fresh,
    };
}

/** Merges the recordings into what readSource read, and reads the songs that are still unknown. */
export async function assembleCatalog(
    api: CtApi,
    source: CatalogSource,
    recordingFor: (eventId: number) => RecordingEntry | null,
): Promise<BuildResult> {
    const { events, agendas, withoutAgenda, settings } = source;
    const linked = new Set<number>();
    const wanted = new Set<number>();
    for (const [eventId, agenda] of agendas) {
        for (const id of linkedSongIds(agenda, recordingFor(eventId))) {
            linked.add(id);
            // Songs of freshly read Ablaufpläne are read again too; older ones only if unknown.
            if (source.fresh.has(eventId) || !source.knownSongs.has(id)) wanted.add(id);
        }
    }
    const songsById = new Map(source.knownSongs);
    for (const [id, song] of await getSongs(api, [...wanted])) songsById.set(id, song);

    const services = events
        .filter((event) => agendas.has(event.id!))
        .map((event) =>
            buildCatalogService({
                event,
                agenda: agendas.get(event.id!)!,
                songsById,
                recording: recordingFor(event.id!),
                settings,
            }),
        );
    const snapshot: SourceSnapshot = { agendas: {}, songs: {} };
    for (const event of events) snapshot.agendas[String(event.id)] = agendas.get(event.id!) ?? null;
    for (const id of linked) {
        const song = songsById.get(id);
        if (song) snapshot.songs[String(id)] = song;
    }
    return { services, withoutAgenda, snapshot };
}

export async function buildCatalog(
    api: CtApi,
    options: SourceOptions,
    recordingFor: (eventId: number) => RecordingEntry | null,
): Promise<BuildResult> {
    return assembleCatalog(api, await readSource(api, options), recordingFor);
}

/** Ids of the calendars with these names. */
export async function findCalendarIds(api: CtApi, names: string[]): Promise<string[]> {
    const calendars = await api.get<Array<{ id: number; name: string }>>('/calendars');
    const wanted = new Set(names.map((name) => name.trim().toLocaleLowerCase('de')));
    return calendars
        .filter((calendar) => wanted.has(calendar.name.trim().toLocaleLowerCase('de')))
        .map((calendar) => String(calendar.id));
}
