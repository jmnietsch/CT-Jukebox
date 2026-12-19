/**
 * The published catalog (PLAN.md, decision D1). The jukebox admin builds it from ChurchTools
 * data with their own session and writes one value per service into the extension's
 * key-value store. Listeners only ever read this, never events/agendas/persons.
 *
 * Keep it small and free of anything listeners shouldn't see: first names only (D4).
 *
 * Version 2: a service has typed *segments* (song, sermon, …), each with its own place in
 * the service's recording. The music jukebox shows the `song` segments; a sermon view later
 * only needs another filter on `kind`.
 */
export const CATALOG_VERSION = 2;

/**
 * Exactly one kind per segment. Planned views (not built yet): instrumental, Vortragslied
 * (presented song), reading. Themes that cut across kinds ("ostern") go into `tags`.
 */
export type SegmentKind = 'song' | 'sermon';

export interface CatalogPerson {
    personId: number;
    firstName: string;
}

/** Where a segment is in the recording. Owned by the extension (admin data, see store). */
export interface SegmentTiming {
    /** Only set when the segment is in another video than the service's recording. */
    youtubeVideoId?: string;
    startSec: number;
    endSec: number;
    /** Loudness trim in dB (0 or negative), see jukebox/lib/gain.ts. */
    gainDb: number;
}

export interface CatalogSegment {
    /** Key for timings, as in the prototype. Unique per segment per service. */
    agendaItemId: number;
    kind: SegmentKind;
    /** Order within the service among segments of the same kind (1-based). */
    position: number;
    /** Display title: for songs the linked song's name, else the agenda item's title. */
    title: string;
    songId: number | null;
    arrangementId: number | null;
    ccli: string | null;
    /** Songbook and number parsed from the song name convention, e.g. "FJ5" / "126". */
    book: string | null;
    number: string | null;
    /** True for older agendas, where the song is only a text item without a link. */
    fromTextItem: boolean;
    /** Free labels across kinds, e.g. "ostern". Empty for now; set by the admin later. */
    tags: string[];
    /** Null until the admin has marked it in the recording. */
    timing: SegmentTiming | null;
}

export interface CatalogService {
    version: typeof CATALOG_VERSION;
    eventId: number;
    /** Local date (Europe/Berlin), YYYY-MM-DD. */
    date: string;
    /** ISO start time as ChurchTools returns it. */
    startDate: string;
    name: string;
    /** Recording of the whole service, entered by the admin (D5). */
    youtubeVideoId: string | null;
    team: CatalogPerson[];
    segments: CatalogSegment[];
    publishedAt: string;
}

/**
 * What the admin owns per service (KV category "recordings"): the recording and the
 * timings of its segments, keyed by agenda item id. Merged into the catalog on publish.
 */
export interface RecordingEntry {
    version: 1;
    eventId: number;
    youtubeVideoId: string | null;
    timings: Record<string, SegmentTiming>;
    updatedAt: string;
}
