import { describe, expect, it } from 'vitest';
import {
    buildCatalogService,
    catalogSegments,
    isSermonItem,
    linkedSongIds,
    localDate,
    isTimeZone,
    browserTimeZone,
    musicTeam,
    sermonTitle,
    DEFAULT_SETTINGS,
} from './build';
import { agenda, event, songs } from './fixtures/ct';

const songsById = new Map(songs.map((song) => [song.id!, song]));

const songSegments = () => catalogSegments(agenda, songsById).filter((segment) => segment.kind === 'song');

describe('catalogSegments', () => {
    it('keeps linked songs, song-like text items and sermons in agenda order', () => {
        const result = catalogSegments(agenda, songsById);
        expect(result.map((segment) => [segment.agendaItemId, segment.kind, segment.position])).toEqual([
            [901, 'song', 1],
            [902, 'sermon', 1],
            [903, 'song', 2],
            [904, 'song', 3],
        ]);
    });

    it('recognises sermons by title or by the Dienst [Predigt]', () => {
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Predigt: Lukas 15' })).toBe(true);
        expect(
            isSermonItem({ id: 1, type: 'text', position: 1, title: 'Wort', responsible: { text: '[Predigt]' } }),
        ).toBe(true);
        expect(isSermonItem({ id: 1, type: 'header', position: 1, title: 'Predigt' })).toBe(false);
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Gebet' })).toBe(false);
    });

    it('attaches timings by agenda item id', () => {
        const timing = { startSec: 10, endSec: 200, gainDb: -3 };
        const result = catalogSegments(agenda, songsById, { timings: { '903': timing } });
        expect(result.find((segment) => segment.agendaItemId === 903)?.timing).toEqual(timing);
        expect(result.find((segment) => segment.agendaItemId === 901)?.timing).toBeNull();
    });

    it('applies the admin\'s kinds, exclusions and tags', () => {
        const withExtra = { items: [...agenda.items, { id: 905, type: 'normal', position: 6, title: 'Nachspiel' }] };
        const result = catalogSegments(withExtra, songsById, {
            segments: {
                '901': { kind: 'presentation', tags: ['taufe'] },
                '904': { kind: 'none' },
                '905': { kind: 'instrumental' },
                '900': { kind: 'song' },
            },
        });
        expect(result.map((segment) => [segment.agendaItemId, segment.kind, segment.position, segment.tags])).toEqual([
            [901, 'presentation', 1, ['taufe']],
            [902, 'sermon', 1, []],
            [903, 'song', 1, []],
            [905, 'instrumental', 1, []],
        ]);
        expect(result[0]).toMatchObject({ title: 'FJ5, 126 - Ich folge dir', book: 'FJ5', number: '126', songId: 47 });
    });

    /**
     * Claim: A song linked by the admin to an agenda item names it and brings songbook and CCLI,
     * and wins over the Ablauf's link; the admin's own title wins over both.
     */
    it('applies the admin\'s song link and title to agenda items', () => {
        const linked = catalogSegments(agenda, songsById, { segments: { '901': { songId: 65 } } });
        expect(linked[0]).toMatchObject({
            agendaItemId: 901,
            title: 'FJ4, 130 - Heilig, heilig das Lamm Gottes',
            songId: 65,
            arrangementId: null,
            ccli: '5561759',
            book: 'FJ4',
            number: '130',
            fromTextItem: false,
        });
        const titled = catalogSegments(agenda, songsById, { segments: { '901': { songId: 65, title: 'Teil 1' } } });
        expect(titled[0]).toMatchObject({ title: 'Teil 1', songId: 65, book: 'FJ4' });
        expect(linkedSongIds(agenda, { segments: { '901': { songId: 99 } } })).toEqual([47, 65, 99]);
    });

    it('places hand-added segments: parts after their item, free ones by start time', () => {
        const t = (startSec: number) => ({ startSec, endSec: startSec + 10, gainDb: 0 });
        const result = catalogSegments(agenda, songsById, {
            eventId: 77,
            timings: { '901': t(100), '903': t(500), '904': t(900), m1: t(130), m2: t(600), m3: t(50) },
            manual: {
                m1: { title: '', kind: 'song', songId: 65, parentAgendaItemId: 901 },
                m2: { title: 'Spontanes Lied', kind: 'song', tags: ['x'] },
                m3: { title: 'Vorspiel', kind: 'instrumental' },
                m4: { title: 'Ohne Zeit', kind: 'reading' },
                bad: { title: 'ignored', kind: 'song' },
            },
        });
        expect(result.map((segment) => [segment.agendaItemId, segment.kind, segment.position])).toEqual([
            [-77003, 'instrumental', 1],
            [901, 'song', 1],
            [-77001, 'song', 2],
            [902, 'sermon', 1],
            [903, 'song', 3],
            [-77002, 'song', 4],
            [904, 'song', 5],
            [-77004, 'reading', 1],
        ]);
        const part = result.find((segment) => segment.manualKey === 'm1');
        expect(part).toMatchObject({
            title: 'FJ4, 130 - Heilig, heilig das Lamm Gottes',
            songId: 65,
            ccli: '5561759',
            book: 'FJ4',
            parentAgendaItemId: 901,
        });
        expect(result.find((segment) => segment.manualKey === 'm2')?.tags).toEqual(['x']);
    });

    it('leaves hidden segments out of the catalog', () => {
        const result = catalogSegments(agenda, songsById, {
            eventId: 1,
            segments: { '901': { hidden: true } },
            manual: { m1: { title: 'Extra', kind: 'song', hidden: true }, m2: { title: 'Bleibt', kind: 'song' } },
        });
        expect(result.map((segment) => segment.agendaItemId)).toEqual([902, 903, 904, -1002]);
        expect(result.find((segment) => segment.agendaItemId === 903)?.position).toBe(1);
    });

    it('gives a segment its own team when the admin deselected people', () => {
        const team = [
            { personId: 11, firstName: 'Anna' },
            { personId: 14, firstName: 'Miriam' },
        ];
        const result = catalogSegments(agenda, songsById, {
            team,
            segments: { '901': { without: [14] } },
            manual: { m1: { title: 'Extra', kind: 'song', without: [11, 14] } },
            eventId: 1,
        });
        expect(result.find((segment) => segment.agendaItemId === 901)?.team).toEqual([team[0]]);
        expect(result.find((segment) => segment.agendaItemId === 903)?.team).toBeUndefined();
        expect(result.find((segment) => segment.manualKey === 'm1')?.team).toEqual([]);
    });

    it('takes the title from the linked song, not the item title', () => {
        const [, second, third] = songSegments();
        expect(second).toMatchObject({
            title: 'FJ4, 130 - Heilig, heilig das Lamm Gottes',
            songId: 65,
            arrangementId: 75,
            ccli: '5561759',
            book: 'FJ4',
            number: '130',
            fromTextItem: false,
        });
        expect(third).toMatchObject({
            title: 'Großer Gott, wir loben dich',
            songId: null,
            ccli: null,
            fromTextItem: true,
        });
    });
});

describe('musicTeam', () => {
    it('uses accepted persons of the Musik Dienst from the song items', () => {
        expect(musicTeam(event, agenda, DEFAULT_SETTINGS)).toEqual([
            { personId: 11, firstName: 'Anna' },
            { personId: 14, firstName: 'Miriam' },
        ]);
    });

    it('falls back to the event services when the agenda names nobody', () => {
        const bare = { items: agenda.items.map((item) => ({ ...item, responsible: null })) };
        expect(musicTeam(event, bare, { ...DEFAULT_SETTINGS, musicServiceIds: [7] })).toEqual([
            { personId: 11, firstName: 'Anna' },
        ]);
        expect(musicTeam(event, bare, DEFAULT_SETTINGS)).toEqual([]);
    });
});

describe('buildCatalogService', () => {
    it('builds one published service', () => {
        const service = buildCatalogService({
            event,
            agenda,
            songsById,
            recording: { version: 1, eventId: 2064, youtubeVideoId: 'testVideo01', timings: {}, updatedAt: '' },
            now: new Date('2026-12-11T10:00:00Z'),
        });
        expect(service).toMatchObject({
            version: 2,
            eventId: 2064,
            date: '2026-11-15',
            name: 'Gottesdienst',
            youtubeVideoId: 'testVideo01',
            publishedAt: '2026-12-11T10:00:00.000Z',
        });
        expect(service.segments).toHaveLength(4);
        expect(JSON.stringify(service)).not.toContain('Muster');
    });

    it('uses the local date for late UTC times', () => {
        expect(localDate('2026-06-27T22:30:00Z', 'Europe/Berlin')).toBe('2026-06-28');
    });

    /**
     * Claim: The same moment falls on different local dates in different time zones, and only real zone names are accepted as a setting.
     * Checks: 2026-06-28 03:00 UTC is the 28th in Berlin and the 27th in Chicago; isTimeZone accepts "America/Chicago" and "UTC" and refuses "Mars/Olympus", an empty string and a number; browserTimeZone returns a name isTimeZone accepts.
     */
    it('dates by the given time zone and knows a time zone name', () => {
        expect(localDate('2026-06-28T03:00:00Z', 'Europe/Berlin')).toBe('2026-06-28');
        expect(localDate('2026-06-28T03:00:00Z', 'America/Chicago')).toBe('2026-06-27');
        expect(isTimeZone('America/Chicago')).toBe(true);
        expect(isTimeZone('UTC')).toBe(true);
        expect(isTimeZone('Mars/Olympus')).toBe(false);
        expect(isTimeZone('')).toBe(false);
        expect(isTimeZone(2)).toBe(false);
        expect(isTimeZone(browserTimeZone())).toBe(true);
    });

    it('lists linked song ids once', () => {
        expect(linkedSongIds(agenda)).toEqual([47, 65]);
    });
});

describe('sermons', () => {
    const person = (id: number, firstName: string) => ({ domainIdentifier: String(id), domainAttributes: { firstName } });
    const withPreacher = {
        items: agenda.items.map((item) =>
            item.id === 902
                ? {
                      ...item,
                      responsible: {
                          text: '[Predigt]',
                          persons: [{ service: 'Predigt', accepted: true, person: person(21, 'Paul') }],
                      },
                  }
                : item,
        ),
    };

    /**
     * Claim: The Dienst names for sermons are configurable: an Ablaufpunkt titled with one of
     * them, or with that Dienst responsible, is a sermon; the default "Predigt" no longer counts then.
     */
    it('recognises sermons by the configured names', () => {
        const names = ['Message'];
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Message: Hope' }, names)).toBe(true);
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Talk', responsible: { text: '[message]' } }, names)).toBe(true);
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Predigt' }, names)).toBe(false);
        expect(isSermonItem({ id: 1, type: 'text', position: 1, title: 'Messages from the team' }, names)).toBe(false);
    });

    /**
     * Claim: A sermon is named after its topic ("Predigt: Lukas 15" → "Lukas 15"), else after the
     * Ablaufpunkt itself ("Predigt", "Wort"); never after the service.
     */
    it('takes the title from the topic or the Ablaufpunkt', () => {
        const item = (title: string) => ({ id: 1, type: 'text', position: 1, title });
        expect(sermonTitle(item('Predigt: Lukas 15'))).toBe('Lukas 15');
        expect(sermonTitle(item('Predigt – Hoffnung'))).toBe('Hoffnung');
        expect(sermonTitle(item('Predigt'))).toBe('Predigt');
        expect(sermonTitle(item('Wort'))).toBe('Wort');
    });

    /**
     * Claim: In the published service a sermon carries the preacher (Dienst Predigt) as its
     * people, never the band, and the Ablaufpunkt's title (not the service's) as its name; songs keep the band.
     * Checks: segment 902's title and team with and without a preacher in the Ablaufplan,
     * and a song's team (none set, so the service team applies).
     */
    it('publishes the preacher, not the band, and the Ablaufpunkt title', () => {
        const build = (a: typeof agenda) =>
            buildCatalogService({ event: { ...event, name: 'Erntedank' }, agenda: a, songsById, now: new Date(0) });
        const sermon = build(withPreacher).segments.find((segment) => segment.agendaItemId === 902)!;
        expect(sermon).toMatchObject({ kind: 'sermon', title: 'Predigt', team: [{ personId: 21, firstName: 'Paul' }] });
        expect(build(agenda).segments.find((segment) => segment.agendaItemId === 902)!.team).toEqual([]);
        expect(build(withPreacher).segments.find((segment) => segment.agendaItemId === 901)!.team).toBeUndefined();
        expect(build(withPreacher).team.map((p) => p.firstName)).toEqual(['Anna', 'Miriam']);
    });
});
