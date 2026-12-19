import type { Song, TimingsExport } from '../jukebox/data/types';
import { normalizeGainDb } from '../jukebox/lib/gain';
import type { CatalogService } from './types';

/**
 * Turns the published catalog plus the timings into the prototype's flat Song list, which
 * the ported jukebox UI works on. Replaces the prototype's mergeSongs(songs.json, timings.json).
 * Newest service first, songs in agenda order.
 */
export function catalogToSongs(services: CatalogService[], timings: TimingsExport): Song[] {
    const ordered = [...services].sort((a, b) => b.startDate.localeCompare(a.startDate));
    return ordered.flatMap((service) =>
        service.songs.map((song) => {
            const timing = timings[String(song.agendaItemId)];
            return {
                agendaItemId: song.agendaItemId,
                title: song.title,
                ccli: song.ccli,
                date: service.date,
                eventId: service.eventId,
                team: service.team.map((person) => person.firstName),
                position: song.position,
                youtubeVideoId: timing?.youtubeVideoId ?? service.youtubeVideoId ?? null,
                startSec: timing?.startSec ?? null,
                endSec: timing?.endSec ?? null,
                gainDb: normalizeGainDb(timing?.gainDb),
            };
        }),
    );
}
