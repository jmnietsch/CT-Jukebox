/*
 * Catalog build and publish on data shaped like the production instance, not only like the
 * test instance the fixtures come from: older agendas with songs as plain text items,
 * deleted songs, hidden persons, cancelled events, other calendars, missing or forbidden
 * agendas, long date ranges, two services a day, the same song twice.
 *
 * Publishing writes one KV value per service and DELETES values of services that are no
 * longer in the built catalog, so the last block checks what a failing ChurchTools call
 * does to already published entries.
 */
import { describe, expect, it } from 'vitest';
import { fakeCtApi, fakeKv, httpError } from '../test-support/fakes';
import { KvStore } from '../store/kv';
import { publishCatalog } from '../store/jukeboxData';
import type { CtAgendaItemLike, CtAgendaLike, CtEventLike, CtPersonLike, CtSongLike } from './build';
import { addDays, buildCatalog, type SourceOptions } from './ctSource';
import type { CatalogService, RecordingEntry } from './types';

const CAL = '2';

function person(id: number, firstName: string | undefined, lastName = 'Nachname'): CtPersonLike & { title: string } {
    return {
        domainIdentifier: String(id),
        title: `${firstName ?? ''} ${lastName}`.trim(),
        frontendUrl: `https://example.church.tools/publicgroup/person/${id}`,
        domainAttributes: firstName === undefined ? {} : { firstName },
    };
}

function ev(id: number, startDate: string, overrides: Partial<CtEventLike> = {}): CtEventLike {
    return {
        id,
        name: 'Gottesdienst',
        startDate,
        isCanceled: false,
        calendar: { domainIdentifier: CAL },
        eventServices: [],
        ...overrides,
    };
}

const musik = (p: CtPersonLike | null, accepted = true) => ({ service: 'Musik', accepted, person: p });

function songItem(
    id: number,
    position: number,
    songId: number,
    extra: Partial<CtAgendaItemLike> = {},
): CtAgendaItemLike {
    return {
        id,
        type: 'song',
        position,
        title: '',
        song: { songId, arrangementId: songId * 10 },
        responsible: { text: '[Musik]', persons: [musik(person(11, 'Anna'))] },
        ...extra,
    };
}

/** A typical new-style agenda: one linked song. */
function simpleAgenda(itemId: number, songId = 47): CtAgendaLike {
    return { items: [songItem(itemId, 1, songId)] };
}

interface World {
    events: CtEventLike[];
    /** Agenda per event id, or an Error the agenda call throws. Missing = 404. */
    agendas: Record<number, CtAgendaLike | Error>;
    songs?: CtSongLike[];
    /** Max events /events returns per call (ChurchTools documents 100). */
    eventsCap?: number;
    /** Makes /events fail for the window starting at this date. */
    eventsErrorFrom?: string;
}

const SONGS: CtSongLike[] = [
    { id: 47, name: 'FJ5, 126 - Ich folge dir', ccli: '41099' },
    { id: 65, name: 'FJ4, 130 - Heilig, heilig das Lamm Gottes', ccli: '5561759' },
];

/** ChurchTools double: /events filters by the window's dates (from inclusive, to exclusive). */
function ctApi(world: World) {
    const routes: Record<string, unknown> = {
        '/services': [
            { id: 7, name: 'Musik' },
            { id: 3, name: 'Technik' },
        ],
        '/events': (params: Record<string, unknown> | undefined) => {
            const from = String(params!.from);
            const to = String(params!.to);
            if (world.eventsErrorFrom === from) throw httpError(500);
            const inWindow = world.events.filter(
                (e) => e.startDate!.slice(0, 10) >= from && e.startDate!.slice(0, 10) < to,
            );
            return structuredClone(inWindow.slice(0, world.eventsCap ?? Number.POSITIVE_INFINITY));
        },
        '/songs': (params: Record<string, unknown> | undefined) => {
            const ids = params!.ids as number[];
            return structuredClone((world.songs ?? SONGS).filter((song) => ids.includes(song.id!)));
        },
    };
    for (const event of world.events) {
        const agenda = world.agendas[event.id!];
        routes[`/events/${event.id}/agenda`] = () => {
            if (agenda === undefined) throw httpError(404);
            if (agenda instanceof Error) throw agenda;
            return structuredClone(agenda);
        };
    }
    return fakeCtApi(routes);
}

const OPTIONS: SourceOptions = { from: '2026-01-01', until: '2026-12-20', calendarIds: [CAL] };
const noRecording = () => null;

async function build(
    world: World,
    options: SourceOptions = OPTIONS,
    recordingFor: (id: number) => RecordingEntry | null = noRecording,
) {
    const api = ctApi(world);
    const result = await buildCatalog(api, options, recordingFor);
    return { api, ...result };
}

function songsOf(service: CatalogService) {
    return service.segments.filter((segment) => segment.kind === 'song');
}

describe('older agendas: songs as plain text items', () => {
    /**
     * Claim: In older agendas, where songs are only text items ("Lied: …"), every labelled song still becomes a song segment with a clean title, and other text items do not, songbook titles included.
     * Checks: the built service's song segments are exactly the two labelled items in agenda order with titles without "Lied:", songId null, fromTextItem true; header, "Begrüßung", "FJ5, 38b - …" and "Gebet" are not segments; no /songs call is made.
     */
    it('turns song-like text items into song segments', async () => {
        const agenda: CtAgendaLike = {
            items: [
                { id: 1, type: 'header', position: 1, title: 'Lobpreis' },
                { id: 2, type: 'text', position: 2, title: 'Begrüßung' },
                { id: 3, type: 'text', position: 3, title: 'Lied: Way Maker' },
                { id: 4, type: 'normal', position: 4, title: 'FJ5, 38b - Du bist mein Zufluchtsort' },
                { id: 5, type: 'text', position: 5, title: 'Gebet' },
                { id: 6, type: 'text', position: 6, title: 'Lied: Großer Gott' },
            ],
        };
        const { api, services } = await build({ events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } });
        expect(services).toHaveLength(1);
        expect(services[0].segments.map((s) => [s.agendaItemId, s.kind])).toEqual([
            [3, 'song'],
            [6, 'song'],
        ]);
        expect(songsOf(services[0]).map((s) => [s.title, s.songId, s.fromTextItem, s.position])).toEqual([
            ['Way Maker', null, true, 1],
            ['Großer Gott', null, true, 2],
        ]);
        expect(api.calls.some((call) => call.uri === '/songs')).toBe(false);
    });
});

describe('songs that are not linked or were deleted', () => {
    /**
     * Claim: A linked song that was deleted from the song database (the songs call returns fewer songs) keeps its place in the catalog, titled from the agenda's song title, without CCLI.
     * Checks: with song 999 missing from /songs, the segment for item 21 has title "FJ5, 7 - Alter Titel" (from item.song.title), songId 999, ccli null; the existing song 47 next to it keeps its name and CCLI.
     */
    it('keeps a deleted song titled from the agenda item', async () => {
        const agenda: CtAgendaLike = {
            items: [
                songItem(20, 1, 47),
                songItem(21, 2, 999, { song: { songId: 999, arrangementId: 1, title: 'FJ5, 7 - Alter Titel' } }),
            ],
        };
        const { api, services } = await build({ events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } });
        expect(api.calls.find((call) => call.uri === '/songs')?.params).toEqual({ ids: [47, 999] });
        const [first, deleted] = songsOf(services[0]);
        expect(first).toMatchObject({ title: 'FJ5, 126 - Ich folge dir', songId: 47, ccli: '41099' });
        expect(deleted).toMatchObject({ agendaItemId: 21, title: 'FJ5, 7 - Alter Titel', songId: 999, ccli: null });
    });

    /**
     * Claim: A deleted song whose agenda item carries no title at all is left out (there is nothing to show), without breaking the rest of the service.
     * Checks: with song 998 missing from /songs and empty item/song titles, the service's song segments are only item 20 (song 47), at position 1.
     */
    it('drops a deleted song with no title anywhere', async () => {
        const agenda: CtAgendaLike = { items: [songItem(20, 1, 47), songItem(22, 2, 998, { title: '' })] };
        const { services } = await build({ events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } });
        expect(songsOf(services[0]).map((s) => [s.agendaItemId, s.position])).toEqual([[20, 1]]);
    });

    /**
     * Claim: A song-type agenda item without a linked song is not suggested as a segment automatically, but the admin can still make it one.
     * Checks: with item 23 {type:"song", song:null, title:"Lied: Spontan"}, the built service has no segment 23; with the admin override {kind:"song"} for item 23 it has a song segment 23 titled "Spontan" with songId null and no /songs id for it.
     */
    it('needs the admin to include a song item without a linked song', async () => {
        const agenda: CtAgendaLike = {
            items: [songItem(20, 1, 47), { id: 23, type: 'song', position: 2, title: 'Lied: Spontan', song: null }],
        };
        const world = { events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } };
        const plain = await build(world);
        expect(plain.services[0].segments.map((s) => s.agendaItemId)).toEqual([20]);

        const recording: RecordingEntry = {
            version: 1,
            eventId: 100,
            youtubeVideoId: null,
            timings: {},
            segments: { '23': { kind: 'song' } },
            updatedAt: '',
        };
        const overridden = await build(world, OPTIONS, (id) => (id === 100 ? recording : null));
        expect(songsOf(overridden.services[0]).find((s) => s.agendaItemId === 23)).toMatchObject({
            title: 'Spontan',
            songId: null,
        });
        expect(overridden.api.calls.find((call) => call.uri === '/songs')?.params).toEqual({ ids: [47] });
    });
});

describe('people', () => {
    /**
     * Claim: Hidden persons (person null), persons without a first name and persons who did not accept are left out of the team; only first names are published.
     * Checks: with responsible entries [Anna accepted, null person, person without firstName, blank firstName, Ben not accepted, Dora accepted], team is [Anna, Dora]; the service JSON contains no "Nachname" and no frontendUrl.
     */
    it('leaves out hidden and nameless persons and publishes first names only', async () => {
        const agenda: CtAgendaLike = {
            items: [
                songItem(20, 1, 47, {
                    responsible: {
                        text: '[Musik]',
                        persons: [
                            musik(person(11, 'Anna')),
                            musik(null),
                            musik(person(12, undefined)),
                            musik(person(13, '   ')),
                            musik(person(14, 'Ben'), false),
                            musik(person(15, 'Dora')),
                        ],
                    },
                }),
            ],
        };
        const { services } = await build({ events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } });
        expect(services[0].team).toEqual([
            { personId: 11, firstName: 'Anna' },
            { personId: 15, firstName: 'Dora' },
        ]);
        const json = JSON.stringify(services[0]);
        expect(json).not.toContain('Nachname');
        expect(json).not.toContain('frontendUrl');
    });

    /**
     * Claim: When the agenda names only hidden persons, the team comes from the event's accepted Musik service entries, again skipping hidden ones.
     * Checks: agenda persons are all null; eventServices [Musik accepted Carl, Musik accepted null person, Musik not accepted Eva, Technik accepted Tom] give team [Carl].
     */
    it('falls back to event services when the agenda only has hidden persons', async () => {
        const agenda: CtAgendaLike = {
            items: [songItem(20, 1, 47, { responsible: { text: '[Musik]', persons: [musik(null), musik(null)] } })],
        };
        const event = ev(100, '2026-02-01T09:00:00Z', {
            eventServices: [
                { serviceId: 7, isAccepted: true, person: person(21, 'Carl') },
                { serviceId: 7, isAccepted: true, person: null },
                { serviceId: 7, isAccepted: false, person: person(22, 'Eva') },
                { serviceId: 3, isAccepted: true, person: person(23, 'Tom') },
            ],
        });
        const { services } = await build({ events: [event], agendas: { 100: agenda } });
        expect(services[0].team).toEqual([{ personId: 21, firstName: 'Carl' }]);
    });
});

describe('which events become services', () => {
    /**
     * Claim: Cancelled events, events of other calendars and events without calendar are not in the catalog and their agendas are not even loaded.
     * Checks: of events 100 (ok), 101 (isCanceled), 102 (calendar "5"), 103 (calendar null), only 100 is built; no agenda call is made for 101-103.
     */
    it('skips cancelled events and other calendars', async () => {
        const events = [
            ev(100, '2026-03-01T09:00:00Z'),
            ev(101, '2026-03-08T09:00:00Z', { isCanceled: true }),
            ev(102, '2026-03-08T09:00:00Z', { calendar: { domainIdentifier: '5' } }),
            ev(103, '2026-03-15T09:00:00Z', { calendar: null }),
        ];
        const agendas = { 100: simpleAgenda(1), 101: simpleAgenda(2), 102: simpleAgenda(3), 103: simpleAgenda(4) };
        const { api, services, withoutAgenda } = await build({ events, agendas });
        expect(services.map((s) => s.eventId)).toEqual([100]);
        expect(withoutAgenda).toEqual([]);
        const agendaCalls = api.calls.filter((call) => call.uri.endsWith('/agenda')).map((call) => call.uri);
        expect(agendaCalls).toEqual(['/events/100/agenda']);
    });

    /**
     * Claim: An event without an agenda (404) is not built but reported, so the admin sees why it is missing; the other services are built.
     * Checks: with event 101's agenda answering 404, services are [100] and withoutAgenda is [101].
     */
    it('reports events without agenda (404)', async () => {
        const { services, withoutAgenda } = await build({
            events: [ev(100, '2026-03-01T09:00:00Z'), ev(101, '2026-03-08T09:00:00Z')],
            agendas: { 100: simpleAgenda(1) },
        });
        expect(services.map((s) => s.eventId)).toEqual([100]);
        expect(withoutAgenda.map((e) => e.id)).toEqual([101]);
    });

    /**
     * Claim: An agenda the admin may not read (403) or a server error (500) fails the whole build instead of silently dropping that service.
     * Checks: buildCatalog rejects with an error whose response.status is 403, and in a second run 500, when one of two events' agenda call fails that way.
     */
    it('fails the build on agenda 403 or 500', async () => {
        for (const status of [403, 500]) {
            const world = {
                events: [ev(100, '2026-03-01T09:00:00Z'), ev(101, '2026-03-08T09:00:00Z')],
                agendas: { 100: simpleAgenda(1), 101: httpError(status) },
            };
            await expect(build(world)).rejects.toMatchObject({ response: { status } });
        }
    });

    /**
     * Claim: A morning and an evening service on the same day are two separate services with their own songs and team, both published.
     * Checks: events 200 (09:00Z) and 201 (17:00Z) on 2026-11-15 give two services with date "2026-11-15", different eventIds, song 47 vs 65, teams Anna vs Jonas; publishing them into an empty KV creates 2 values.
     */
    it('keeps morning and evening service on the same day apart', async () => {
        const evening: CtAgendaLike = {
            items: [songItem(31, 1, 65, { responsible: { text: '[Musik]', persons: [musik(person(40, 'Jonas'))] } })],
        };
        const { services } = await build({
            events: [ev(200, '2026-11-15T09:00:00Z'), ev(201, '2026-11-15T17:00:00Z', { name: 'Abendgottesdienst' })],
            agendas: { 200: simpleAgenda(30, 47), 201: evening },
        });
        expect(services.map((s) => [s.eventId, s.date, s.segments[0].songId, s.team.map((p) => p.firstName)])).toEqual([
            [200, '2026-11-15', 47, ['Anna']],
            [201, '2026-11-15', 65, ['Jonas']],
        ]);
        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await publishCatalog(store, services)).toMatchObject({ created: 2, removed: 0 });
        expect((kv.dump().catalog as CatalogService[]).map((s) => s.eventId).sort()).toEqual([200, 201]);
    });
});

describe('the same song twice, duplicate titles', () => {
    /**
     * Claim: The same song sung twice in one service gives two song segments with their own agenda item ids and positions, and the song is fetched once.
     * Checks: items 40 and 42 both link song 47: segments [40, pos 1] and [42, pos 2] both with songId 47 and the song's name; the /songs call asks for ids [47] only.
     */
    it('keeps the same song twice in one service', async () => {
        const agenda: CtAgendaLike = {
            items: [
                songItem(40, 1, 47),
                { id: 41, type: 'normal', position: 2, title: 'Predigt' },
                songItem(42, 3, 47),
            ],
        };
        const { api, services } = await build({ events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: agenda } });
        expect(songsOf(services[0]).map((s) => [s.agendaItemId, s.position, s.songId, s.title])).toEqual([
            [40, 1, 47, 'FJ5, 126 - Ich folge dir'],
            [42, 2, 47, 'FJ5, 126 - Ich folge dir'],
        ]);
        expect(api.calls.filter((call) => call.uri === '/songs').map((call) => call.params)).toEqual([{ ids: [47] }]);
    });

    /**
     * Claim: Two different songs with the same name (e.g. two arrangements entered as separate songs) stay two segments with their own song id and CCLI.
     * Checks: songs 50 and 51 both named "Way Maker" with CCLI 7115744 and null give segments with songId 50/ccli "7115744" and songId 51/ccli null.
     */
    it('keeps different songs with the same title apart', async () => {
        const songs: CtSongLike[] = [
            { id: 50, name: 'Way Maker', ccli: '7115744' },
            { id: 51, name: 'Way Maker', ccli: null },
        ];
        const agenda: CtAgendaLike = { items: [songItem(43, 1, 50), songItem(44, 2, 51)] };
        const { services } = await build({
            events: [ev(100, '2026-02-01T09:00:00Z')],
            agendas: { 100: agenda },
            songs,
        });
        expect(songsOf(services[0]).map((s) => [s.title, s.songId, s.ccli])).toEqual([
            ['Way Maker', 50, '7115744'],
            ['Way Maker', 51, null],
        ]);
    });
});

describe('long date ranges and many services', () => {
    /** Every Sunday 09:00Z from `from` for `count` weeks, ids from 1000. */
    function sundays(from: string, count: number): CtEventLike[] {
        return Array.from({ length: count }, (_, i) => ev(1000 + i, `${addDays(from, 7 * i)}T09:00:00Z`));
    }

    /**
     * Claim: A long date range is read from /events in consecutive 60-day windows that together cover exactly the range, with no gaps or overlaps.
     * Checks: for 2025-01-01..2026-12-20 the /events calls' windows start at 2025-01-01, each `from` equals the previous `to`, each window is at most 60 days, the last `to` is 2026-12-21 (until + 1), and every call has limit 100 and include eventServices.
     */
    it('reads the range in gapless 60-day windows', async () => {
        const { api } = await build({ events: [], agendas: {} }, { ...OPTIONS, from: '2025-01-01' });
        const windows = api.calls.filter((call) => call.uri === '/events').map((call) => call.params!);
        expect(windows[0].from).toBe('2025-01-01');
        expect(windows.at(-1)!.to).toBe('2026-12-21');
        for (let i = 0; i < windows.length; i++) {
            expect(windows[i]).toMatchObject({ limit: 100, include: 'eventServices' });
            if (i > 0) expect(windows[i].from).toBe(windows[i - 1].to);
            expect(String(windows[i].to) <= addDays(String(windows[i].from), 60)).toBe(true);
        }
    });

    /**
     * Claim: More than 100 services over several years are all built, each once, even when an event is returned by two windows.
     * Checks: 120 weekly services from 2024-09-01 give 120 services with 120 distinct event ids; an /events fake that also returns the first event in every window does not duplicate it; all songs are fetched in a single /songs call.
     */
    it('builds more than 100 services, each once', async () => {
        const events = sundays('2024-09-01', 120);
        const agendas = Object.fromEntries(events.map((e, i) => [e.id!, simpleAgenda(5000 + i, i % 2 ? 47 : 65)]));
        const world: World = { events, agendas };
        const api = ctApi(world);
        // Some ChurchTools versions return an event overlapping a window border in both windows.
        const overlapping = {
            ...api,
            async get<T>(uri: string, params?: Record<string, unknown>): Promise<T> {
                const answer = await api.get<T>(uri, params);
                return (uri === '/events' ? [...(answer as CtEventLike[]), structuredClone(events[0])] : answer) as T;
            },
        };
        const result = await buildCatalog(overlapping, { ...OPTIONS, from: '2024-09-01' }, noRecording);
        expect(result.services).toHaveLength(120);
        expect(new Set(result.services.map((s) => s.eventId)).size).toBe(120);
        expect(api.calls.filter((call) => call.uri === '/songs')).toHaveLength(1);
    });

    /**
     * Claim: All services of the range end up in the catalog even when a 60-day window holds more than the 100 events /events returns per call (e.g. many calendars on the production instance).
     * Checks: with 130 Musik services in one 60-day window and an /events fake that returns at most 100 per call, the build contains all 130 services, each once; the first /events call covers the whole 60-day window 03-01..04-30 (and comes back full), and every later call is a narrower window inside it.
     */
    it('does not lose services when a window has more than 100 events', async () => {
        const events = Array.from({ length: 130 }, (_, i) =>
            ev(
                3000 + i,
                `${addDays('2026-03-01', Math.floor(i / 3))}T${String(8 + (i % 3) * 3).padStart(2, '0')}:00:00Z`,
            ),
        );
        const agendas = Object.fromEntries(events.map((e, i) => [e.id!, simpleAgenda(6000 + i)]));
        const { services, api } = await build(
            { events, agendas, eventsCap: 100 },
            { ...OPTIONS, from: '2026-03-01', until: '2026-04-29' },
        );
        expect(services).toHaveLength(130);
        expect(new Set(services.map((s) => s.eventId)).size).toBe(130);
        // The range is one 60-day window (03-01..04-30); its full answer was re-read in halves.
        const windows = api.calls.filter((call) => call.uri === '/events').map((call) => call.params!);
        expect(windows[0]).toMatchObject({ from: '2026-03-01', to: '2026-04-30' });
        expect(windows.length).toBeGreaterThan(1);
        for (const w of windows.slice(1)) {
            const from = String(w.from);
            const to = String(w.to);
            expect(from >= '2026-03-01' && to <= '2026-04-30', `${from}..${to} inside`).toBe(true);
            expect(from === '2026-03-01' && to === '2026-04-30', `${from}..${to} narrower`).toBe(false);
        }
    });

    /**
     * Claim: If even a single day returns a full page of events, the build fails with a clear German message instead of building a catalog with services missing (which publishing would then delete).
     * Checks: with 100 events on 2026-03-02 and an /events fake capped at 100, buildCatalog rejects with a message naming that day and the limit; the window was narrowed down to that one day before giving up.
     */
    it('fails instead of dropping services when one day holds 100 or more events', async () => {
        const events = Array.from({ length: 100 }, (_, i) => ev(5000 + i, '2026-03-02T09:00:00Z'));
        const api = ctApi({ events, agendas: {}, eventsCap: 100 });
        await expect(
            buildCatalog(api, { ...OPTIONS, from: '2026-03-01', until: '2026-04-29' }, noRecording),
        ).rejects.toThrow('Am 2026-03-02 gibt es 100 oder mehr Termine');
        const windows = api.calls.filter((call) => call.uri === '/events').map((call) => call.params!);
        expect(windows.some((w) => w.from === '2026-03-02' && w.to === '2026-03-03')).toBe(true);
    });
});

describe('publish safety net: failing ChurchTools calls must not delete published services', () => {
    /** Builds and publishes like the admin page's "Veröffentlichen" button (build, then publish). */
    async function buildAndPublish(store: KvStore, world: World) {
        const result = await buildCatalog(ctApi(world), OPTIONS, noRecording);
        return publishCatalog(store, result.services);
    }

    async function publishedStore(world: World) {
        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await buildAndPublish(store, world);
        return { kv, store };
    }

    const twoServices = (): World => ({
        events: [ev(100, '2026-03-01T09:00:00Z'), ev(101, '2026-03-08T09:00:00Z')],
        agendas: { 100: simpleAgenda(1), 101: simpleAgenda(2, 65) },
    });

    /**
     * Claim: If one service's agenda temporarily fails to load (403 or 500), publishing aborts and both already published services stay in the catalog unchanged.
     * Checks: after a successful first publish of services 100 and 101, a second build-and-publish with 101's agenda failing (403, then 500) rejects, and the KV catalog still holds exactly the same two values (deep-equal), with no DELETE/PUT/POST call made by the failed run.
     */
    it('keeps published services when an agenda fails with 403 or 500', async () => {
        for (const status of [403, 500]) {
            const { kv, store } = await publishedStore(twoServices());
            const before = structuredClone(kv.dump().catalog);
            expect((before as CatalogService[]).map((s) => s.eventId).sort()).toEqual([100, 101]);
            const callsBefore = kv.calls.length;

            const failing = twoServices();
            failing.agendas[101] = httpError(status);
            await expect(buildAndPublish(store, failing)).rejects.toMatchObject({ response: { status } });

            expect(kv.dump().catalog).toEqual(before);
            expect(kv.calls.slice(callsBefore).filter((call) => !call.startsWith('GET'))).toEqual([]);
        }
    });

    /**
     * Claim: If the events list or the songs call fails, publishing aborts and nothing published is removed.
     * Checks: after publishing 100 and 101, a build-and-publish where /events answers 500 for the window starting 2026-03-02 rejects, as does one where /songs answers 500; in both cases the KV catalog deep-equals the state before.
     */
    it('keeps published services when the events or songs call fails', async () => {
        const { kv, store } = await publishedStore(twoServices());
        const before = structuredClone(kv.dump().catalog);

        // The windows from 2026-01-01 are 01-01, 03-02, …; the second holds both events.
        const eventsDown = { ...twoServices(), eventsErrorFrom: '2026-03-02' };
        await expect(buildAndPublish(store, eventsDown)).rejects.toMatchObject({ response: { status: 500 } });
        expect(kv.dump().catalog).toEqual(before);

        const songsDown = twoServices();
        const api = ctApi(songsDown);
        const broken = { ...api, getAllPages: async () => Promise.reject(httpError(500)) };
        await expect(
            buildCatalog(broken, OPTIONS, noRecording).then((r) => publishCatalog(store, r.services)),
        ).rejects.toMatchObject({ response: { status: 500 } });
        expect(kv.dump().catalog).toEqual(before);
    });

    /**
     * Claim: A service whose agenda is gone (404), or that was cancelled, is removed from the published catalog on the next publish, while the admin's recording and timings stay.
     * Checks: after publishing 100 and 101 and seeding a recording for 101, republishing with 101's agenda answering 404 reports removed 1 and leaves only 100 in the catalog; with 101 cancelled instead, the same; the recordings category still holds 101's entry.
     */
    it('removes a service without agenda or cancelled, keeping its recording', async () => {
        for (const change of ['404', 'cancelled'] as const) {
            const { kv, store } = await publishedStore(twoServices());
            const recording: RecordingEntry = {
                version: 1,
                eventId: 101,
                youtubeVideoId: 'vid',
                timings: {},
                updatedAt: 'x',
            };
            kv.seed('recordings', recording);

            const next = twoServices();
            if (change === '404') delete next.agendas[101];
            else next.events[1] = { ...next.events[1], isCanceled: true };
            const result = await buildAndPublish(store, next);

            expect(result).toMatchObject({ removed: 1, unchanged: 1 });
            expect((kv.dump().catalog as CatalogService[]).map((s) => s.eventId)).toEqual([100]);
            expect(kv.dump().recordings).toEqual([recording]);
        }
    });
});

describe('size of a production service', () => {
    /**
     * Claim: A long production service (14 songs with long titles, sermon, 8 team members, all timed in a second video) still fits the KV store's per-value limit and publishes.
     * Checks: the built service's JSON is shorter than 10000 characters (MAX_VALUE_LENGTH) and publishCatalog creates 1 value whose stored data deep-equals the built service.
     */
    it('publishes a long service within the value size limit', async () => {
        const team = Array.from({ length: 8 }, (_, i) => musik(person(60 + i, `Mitglied${i}`)));
        const items: CtAgendaItemLike[] = Array.from({ length: 14 }, (_, i) =>
            songItem(700 + i, i + 1, 800 + i, { responsible: { text: '[Musik]', persons: team } }),
        );
        items.push({ id: 799, type: 'normal', position: 20, title: 'Predigt: Lukas 15, 11-32 – Der verlorene Sohn' });
        const songs = Array.from({ length: 14 }, (_, i) => ({
            id: 800 + i,
            name: `FJ6, ${100 + i} - Ein ziemlich langer Liedtitel mit vielen Wörtern Nummer ${i}`,
            ccli: String(7000000 + i),
        }));
        const timings = Object.fromEntries(
            [...items.map((item) => item.id)].map((id, i) => [
                String(id),
                { youtubeVideoId: 'abcdefghijk', startSec: 100 * i + 0.5, endSec: 100 * i + 95.5, gainDb: -3.5 },
            ]),
        );
        const recording: RecordingEntry = {
            version: 1,
            eventId: 100,
            youtubeVideoId: 'testVideo01',
            timings,
            updatedAt: '',
        };
        const { services } = await build(
            { events: [ev(100, '2026-02-01T09:00:00Z')], agendas: { 100: { items } }, songs },
            OPTIONS,
            () => recording,
        );
        expect(services[0].segments).toHaveLength(15);
        expect(JSON.stringify(services[0]).length).toBeLessThan(10000);

        const kv = fakeKv();
        const store = await KvStore.open(kv.client, 'lobpreis-jukebox');
        expect(await publishCatalog(store, services)).toMatchObject({ created: 1 });
        expect(kv.dump().catalog).toEqual([services[0]]);
    });
});
