export interface Song {
    agendaItemId: number;
    /** Segment kind from the catalog (catalog/types.ts SegmentKind). */
    kind?: 'song' | 'instrumental' | 'presentation' | 'sermon' | 'reading';
    title: string;
    ccli: string | null;
    date: string;
    eventId: number;
    team: string[];
    position: number;
    youtubeVideoId: string | null;
    startSec: number | null;
    endSec: number | null;
    /** Loudness trim in dB (0 or negative), see lib/gain.ts. */
    gainDb: number;
}

export interface SongFilters {
    date: string | null;
    team: string | null;
    query: string;
    title: string | null;
}

export interface UrlState extends SongFilters {
    /** Id of the mode (modes.ts) as it stands in the link; null when there is only one. */
    mode: string | null;
    song: number | null;
}
