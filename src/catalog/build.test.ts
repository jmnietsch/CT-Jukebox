import { describe, expect, it } from 'vitest';
import { buildCatalogService, catalogSegments, isSermonItem, linkedSongIds, localDate, musicTeam, DEFAULT_SETTINGS } from './build';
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

    it('lists linked song ids once', () => {
        expect(linkedSongIds(agenda)).toEqual([47, 65]);
    });
});
