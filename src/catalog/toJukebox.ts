import type { Song } from '../jukebox/data/types';
import { normalizeGainDb } from '../jukebox/lib/gain';
import type { CatalogService, SegmentKind } from './types';

/**
 * Turns the published catalog into the prototype's flat Song list, which the ported jukebox
 * UI works on. Replaces the prototype's mergeSongs(songs.json, timings.json): timings are
 * already merged into the catalog on publish. Newest service first, segments in agenda order.
 * The music jukebox asks for `song` segments only; a sermon view would ask for `sermon`.
 */
export function catalogToSongs(services: CatalogService[], kinds: readonly SegmentKind[] = ['song']): Song[] {
    const wanted = new Set(kinds);
    const ordered = [...services].sort((a, b) => b.startDate.localeCompare(a.startDate));
    return ordered.flatMap((service) =>
        service.segments
            .filter((segment) => wanted.has(segment.kind))
            .map((segment) => {
                const timing = segment.timing;
                return {
                    agendaItemId: segment.agendaItemId,
                    kind: segment.kind,
                    title: segment.title,
                    ccli: segment.ccli,
                    date: service.date,
                    eventId: service.eventId,
                    // A sermon's people are its preacher; never fall back to the band.
                    team: (segment.team ?? (segment.kind === 'sermon' ? [] : service.team)).map((person) => person.firstName),
                    position: segment.position,
                    youtubeVideoId: timing?.youtubeVideoId ?? service.youtubeVideoId ?? null,
                    startSec: timing?.startSec ?? null,
                    endSec: timing?.endSec ?? null,
                    gainDb: normalizeGainDb(timing?.gainDb),
                };
            }),
    );
}
