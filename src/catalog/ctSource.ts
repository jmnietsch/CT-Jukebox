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

/**
 * Reads the ChurchTools data the catalog is built from, with the session of whoever runs it
 * (the jukebox admin, D1). The subset of churchtoolsClient we use, so tests can pass a fake.
 */
export interface CtApi {
    get<T>(uri: string, params?: Record<string, unknown>): Promise<T>;
    getAllPages<T>(uri: string, params?: Record<string, unknown>, resultsPerPage?: number): Promise<T[]>;
}

export interface SourceOptions {
    /** First day, inclusive (D2: 2026-01-01). */
    from: string;
    /** Last day, inclusive. ChurchTools' `to` is exclusive, so one day is added. */
    until: string;
    /** Calendar ids of the services ("Gottesdienst", presumably 2; check on the instance). */
    calendarIds: string[];
    settings?: CatalogSettings;
}

export function addDays(date: string, days: number): string {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/**
 * Services in the date range and calendars. `/events` has no pagination meta (the client's
 * getAllPages fails on it) and is documented with at most 100 per call, so the range is read
 * in windows of 60 days, which never hold 100 events of ours.
 */
export async function listServices(api: CtApi, options: SourceOptions): Promise<CtEventLike[]> {
    const end = addDays(options.until, 1);
    const byId = new Map<number, CtEventLike>();
    for (let from = options.from; from < end; from = addDays(from, 60)) {
        const to = addDays(from, 60) < end ? addDays(from, 60) : end;
        const events = await api.get<CtEventLike[]>('/events', { from, to, include: 'eventServices', limit: 100 });
        for (const event of events) if (event.id !== undefined) byId.set(event.id, event);
    }
    const calendars = new Set(options.calendarIds);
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
    const services = await api.get<Array<{ id: number; name: string }>>('/services');
    const wanted = new Set(names);
    return services.filter((service) => wanted.has(service.name)).map((service) => service.id);
}

export interface BuildResult {
    services: CatalogService[];
    /** Events without an Ablaufplan, so the admin sees why they're missing. */
    withoutAgenda: CtEventLike[];
}

export async function buildCatalog(
    api: CtApi,
    options: SourceOptions,
    recordingFor: (eventId: number) => RecordingEntry | null,
): Promise<BuildResult> {
    const base = options.settings ?? DEFAULT_SETTINGS;
    const settings = { ...base, musicServiceIds: await musicServiceIds(api, base.musicServiceNames) };
    const events = await listServices(api, options);

    const agendas = new Map<number, CtAgendaLike>();
    const withoutAgenda: CtEventLike[] = [];
    const fetched = await mapLimit(events, 6, (event) => getAgenda(api, event.id!));
    events.forEach((event, index) => {
        const agenda = fetched[index];
        if (agenda) agendas.set(event.id!, agenda);
        else withoutAgenda.push(event);
    });
    const songsById = await getSongs(api, [
        ...new Set([...agendas].flatMap(([eventId, agenda]) => linkedSongIds(agenda, recordingFor(eventId)))),
    ]);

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
    return { services, withoutAgenda };
}

/** Ids of the calendars with these names (D2: "Gottesdienst"). */
export async function findCalendarIds(api: CtApi, names: string[]): Promise<string[]> {
    const calendars = await api.get<Array<{ id: number; name: string }>>('/calendars');
    const wanted = new Set(names.map((name) => name.trim().toLocaleLowerCase('de')));
    return calendars
        .filter((calendar) => wanted.has(calendar.name.trim().toLocaleLowerCase('de')))
        .map((calendar) => String(calendar.id));
}
