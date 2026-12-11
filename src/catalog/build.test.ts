import { describe, expect, it } from 'vitest';
import { buildCatalogService, catalogSongs, linkedSongIds, localDate, musicTeam, DEFAULT_SETTINGS } from './build';
import { agenda, event, songs } from './fixtures/ct';

const songsById = new Map(songs.map((song) => [song.id!, song]));

describe('catalogSongs', () => {
    it('keeps linked songs and song-like text items in agenda order', () => {
        const result = catalogSongs(agenda, songsById);
        expect(result.map((song) => [song.agendaItemId, song.position])).toEqual([
            [901, 1],
            [903, 2],
            [904, 3],
        ]);
    });

    it('takes the title from the linked song, not the item title', () => {
        const [, second, third] = catalogSongs(agenda, songsById);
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
            youtubeVideoId: 'testVideo01',
            now: new Date('2026-12-11T10:00:00Z'),
        });
        expect(service).toMatchObject({
            version: 1,
            eventId: 2064,
            date: '2026-11-15',
            name: 'Gottesdienst',
            youtubeVideoId: 'testVideo01',
            publishedAt: '2026-12-11T10:00:00.000Z',
        });
        expect(service.songs).toHaveLength(3);
        expect(JSON.stringify(service)).not.toContain('Muster');
    });

    it('uses the local date for late UTC times', () => {
        expect(localDate('2026-06-27T22:30:00Z', 'Europe/Berlin')).toBe('2026-06-28');
    });

    it('lists linked song ids once', () => {
        expect(linkedSongIds(agenda)).toEqual([47, 65]);
    });
});
