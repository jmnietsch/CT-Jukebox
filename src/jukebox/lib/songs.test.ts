import { describe, expect, it } from 'vitest';
import type { Song, SongFilters } from '../data/types';
import { filterSongs, nextSong, previousSong } from './songs';

// The prototype built these from songs.json via mergeSongs; that join now lives in
// src/catalog/toJukebox.ts (tested there).
const base: Omit<Song, 'agendaItemId' | 'title' | 'ccli' | 'position'> = {
    date: '2026-11-22',
    eventId: 5,
    team: ['Anna', 'Miriam'],
    youtubeVideoId: null,
    startSec: null,
    endSec: null,
    gainDb: 0,
};
const mergedSongs: Song[] = [
    {
        ...base,
        agendaItemId: 10,
        title: 'Way Maker',
        ccli: '123',
        position: 1,
        youtubeVideoId: 'video',
        startSec: 120,
        endSec: 300,
    },
    { ...base, agendaItemId: 11, title: 'Großer Gott', ccli: null, position: 2 },
];
const filters: SongFilters = { date: null, team: null, query: '', title: null };

describe('filterSongs', () => {
    it('combines date, team, title, and accent-insensitive search filters', () => {
        const result = filterSongs(mergedSongs, {
            ...filters,
            date: '2026-11-22',
            team: 'Anna',
            query: 'GROSSER',
        });
        expect(result.map((song) => song.agendaItemId)).toEqual([11]);
    });

    it('finds every version of an exact song title', () => {
        const versions: Song[] = [mergedSongs[0], { ...mergedSongs[0], agendaItemId: 12, date: '2026-11-15' }];
        expect(filterSongs(versions, { ...filters, title: 'way maker' })).toHaveLength(2);
    });
});

describe('song navigation', () => {
    const timed = (agendaItemId: number): Song => ({
        ...mergedSongs[0],
        agendaItemId,
        youtubeVideoId: 'video',
        startSec: 10,
        endSec: 20,
    });
    const untimed = (agendaItemId: number): Song => ({
        ...mergedSongs[1],
        agendaItemId,
        startSec: null,
        endSec: null,
    });
    const list = [timed(1), untimed(2), untimed(3), timed(4), untimed(5)];

    it('wraps to the first playable song', () => {
        expect(nextSong(4, list, false)?.agendaItemId).toBe(1);
        expect(nextSong(null, list, false)?.agendaItemId).toBe(1);
        expect(nextSong(10, [], false)).toBeNull();
    });

    it('skips songs without timings in both directions', () => {
        expect(nextSong(1, list, false)?.agendaItemId).toBe(4);
        expect(previousSong(4, list)?.agendaItemId).toBe(1);
        expect(previousSong(1, list)?.agendaItemId).toBe(4);
        expect(previousSong(99, list)?.agendaItemId).toBe(4);
    });

    it('returns null when nothing is playable', () => {
        expect(nextSong(2, [untimed(2), untimed(3)], false)).toBeNull();
        expect(previousSong(2, [untimed(2), untimed(3)])).toBeNull();
        expect(nextSong(2, [untimed(2)], true)).toBeNull();
    });

    it('shuffles only among other playable songs', () => {
        const songs = [timed(1), untimed(2), timed(4), timed(6)];
        expect(nextSong(1, songs, true, () => 0)?.agendaItemId).toBe(4);
        expect(nextSong(1, songs, true, () => 0.99)?.agendaItemId).toBe(6);
        expect(nextSong(1, [timed(1), untimed(2)], true)?.agendaItemId).toBe(1);
    });
});
