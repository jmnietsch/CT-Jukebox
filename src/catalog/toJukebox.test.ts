import { describe, expect, it } from 'vitest';
import prototypeTimings from '../../data/import/timings.prototype.json';
import { parseTimings } from '../jukebox/data/timings';
import { catalogToSongs } from './toJukebox';
import type { CatalogService, CatalogSong } from './types';

const song = (agendaItemId: number, title: string, position: number): CatalogSong => ({
    agendaItemId,
    position,
    title,
    songId: null,
    arrangementId: null,
    ccli: null,
    book: null,
    number: null,
    fromTextItem: false,
});

const service = (eventId: number, date: string, youtubeVideoId: string | null = null): CatalogService => ({
    version: 1,
    eventId,
    date,
    startDate: `${date}T09:00:00Z`,
    name: 'Gottesdienst',
    youtubeVideoId,
    team: [
        { personId: 1, firstName: 'Anna' },
        { personId: 2, firstName: 'Miriam' },
    ],
    songs: [song(eventId * 10, 'Way Maker', 1), song(eventId * 10 + 1, 'Großer Gott', 2)],
    publishedAt: '2026-12-11T10:00:00Z',
});

describe('catalogToSongs', () => {
    it('joins timings by agendaItemId and leaves untimed songs unplayable', () => {
        const songs = catalogToSongs([service(5, '2026-11-22')], parseTimings({
            '50': { youtubeVideoId: 'video', startSec: 120, endSec: 300 },
        }));
        expect(songs[0]).toMatchObject({
            agendaItemId: 50,
            date: '2026-11-22',
            team: ['Anna', 'Miriam'],
            youtubeVideoId: 'video',
            startSec: 120,
            endSec: 300,
            gainDb: 0,
        });
        expect(songs[1]).toMatchObject({ agendaItemId: 51, youtubeVideoId: null, startSec: null });
    });

    it("uses the service's recording for songs without timing", () => {
        const songs = catalogToSongs([service(5, '2026-11-22', 'matched')], {});
        expect(songs[0]).toMatchObject({ youtubeVideoId: 'matched', startSec: null, endSec: null });
    });

    it('lists the newest service first', () => {
        const songs = catalogToSongs([service(5, '2026-01-04'), service(6, '2026-11-22')], {});
        expect(songs.map((entry) => entry.eventId)).toEqual([6, 6, 5, 5]);
    });
});

describe('parseTimings', () => {
    it('reads an explicit loudness trim and skips the comment', () => {
        const timings = parseTimings({
            _comment: 'x',
            '10': { youtubeVideoId: 'video', startSec: 120, endSec: 300, gainDb: -7.5 },
        });
        expect(timings['10'].gainDb).toBe(-7.5);
        expect(Object.keys(timings)).toEqual(['10']);
    });

    it('rejects junk', () => {
        expect(() => parseTimings({ '10': { youtubeVideoId: 'v', startSec: 1, endSec: 2, gainDb: 'leise' } })).toThrow(
            /gainDb/,
        );
        expect(() => parseTimings({ '10': { youtubeVideoId: 'v', startSec: 300, endSec: 120 } })).toThrow(
            /Ungültiger Zeitbereich/,
        );
    });

    it('accepts the prototype timings file', () => {
        expect(Object.keys(parseTimings(prototypeTimings)).length).toBeGreaterThan(0);
    });
});
