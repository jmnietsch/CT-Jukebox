import { describe, expect, it } from 'vitest';
import { parseTimings } from '../jukebox/data/timings';
import { catalogToSongs } from './toJukebox';
import type { CatalogSegment, CatalogService, SegmentTiming } from './types';

const song = (
    agendaItemId: number,
    title: string,
    position: number,
    timing: SegmentTiming | null = null,
    kind: CatalogSegment['kind'] = 'song',
): CatalogSegment => ({
    agendaItemId,
    kind,
    position,
    timing,
    title,
    songId: null,
    arrangementId: null,
    ccli: null,
    fromTextItem: false,
    tags: [],
});

const service = (
    eventId: number,
    date: string,
    youtubeVideoId: string | null = null,
    segments?: CatalogSegment[],
): CatalogService => ({
    version: 2,
    eventId,
    date,
    startDate: `${date}T09:00:00Z`,
    name: 'Gottesdienst',
    youtubeVideoId,
    team: [
        { personId: 1, firstName: 'Anna' },
        { personId: 2, firstName: 'Miriam' },
    ],
    segments: segments ?? [song(eventId * 10, 'Way Maker', 1), song(eventId * 10 + 1, 'Großer Gott', 2)],
    publishedAt: '2026-12-11T10:00:00Z',
});

describe('catalogToSongs', () => {
    it('takes the timings from the segments and leaves untimed songs unplayable', () => {
        const songs = catalogToSongs([
            service(5, '2026-11-22', null, [
                song(50, 'Way Maker', 1, { youtubeVideoId: 'video', startSec: 120, endSec: 300, gainDb: 0 }),
                song(51, 'Großer Gott', 2),
            ]),
        ]);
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
        const songs = catalogToSongs([service(5, '2026-11-22', 'matched')]);
        expect(songs[0]).toMatchObject({ youtubeVideoId: 'matched', startSec: null, endSec: null });
    });

    it("uses the segment's own team where the admin deselected people", () => {
        const only = { ...song(70, 'Nur Anna', 1), team: [{ personId: 11, firstName: 'Anna' }] };
        const [first, second] = catalogToSongs([service(7, '2026-03-01', null, [only, song(71, 'Alle', 2)])]);
        expect(first.team).toEqual(['Anna']);
        expect(second.team).toEqual(['Anna', 'Miriam']);
    });

    it('lists the newest service first', () => {
        const songs = catalogToSongs([service(5, '2026-01-04'), service(6, '2026-11-22')]);
        expect(songs.map((entry) => entry.eventId)).toEqual([6, 6, 5, 5]);
    });
});

describe('catalogToSongs kinds', () => {
    it('shows songs by default and sermons only when asked', () => {
        const segments = [song(1, 'Way Maker', 1), song(2, 'Predigt', 1, null, 'sermon')];
        expect(catalogToSongs([service(5, '2026-11-22', null, segments)]).map((entry) => entry.kind)).toEqual(['song']);
        expect(catalogToSongs([service(5, '2026-11-22', null, segments)], ['sermon']).map((entry) => entry.title)).toEqual([
            'Predigt',
        ]);
    });

    /**
     * Claim: Several kinds can be asked for at once (all enabled modes), in agenda order, and
     * the band is only named on what the band plays, not on a reading or a sermon.
     * Checks: titles and teams for a service with a song, a reading and a sermon without people of their own.
     */
    it('mixes kinds and names the band only where it plays', () => {
        const segments = [song(1, 'Way Maker', 1), song(2, 'Psalm 23', 1, null, 'reading'), song(3, 'Gnade', 1, null, 'sermon')];
        const songs = catalogToSongs([service(5, '2026-11-22', null, segments)], ['sermon', 'reading', 'song']);
        expect(songs.map((entry) => [entry.title, entry.team])).toEqual([
            ['Way Maker', ['Anna', 'Miriam']],
            ['Psalm 23', []],
            ['Gnade', []],
        ]);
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

    it('accepts a timings file in the prototype format', () => {
        const prototypeTimings = {
            '101': { youtubeVideoId: 'testVideo01', startSec: 1441.5, endSec: 1582.3, gainDb: -5 },
            '102': { youtubeVideoId: 'testVideo01', startSec: 4938, endSec: 5157 },
        };
        expect(Object.keys(parseTimings(prototypeTimings))).toEqual(['101', '102']);
    });
});
