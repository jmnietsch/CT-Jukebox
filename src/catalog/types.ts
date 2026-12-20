/**
 * The published catalog. The jukebox admin builds it from ChurchTools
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
 * Exactly one kind per segment. `song` and `sermon` are recognised from the Ablaufplan; the
 * others are set by the admin in the editor. The music jukebox shows only `song`; views for
 * the other kinds are ideas, not built yet. Themes that cut across kinds ("ostern") go into
 * `tags`. Adding a kind needs no catalog migration: older readers just don't show it.
 */
export const SEGMENT_KINDS = ['song', 'instrumental', 'presentation', 'sermon', 'reading'] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

export const SEGMENT_KIND_LABELS: Record<SegmentKind, string> = {
    song: 'Lied',
    instrumental: 'Instrumental',
    presentation: 'Vortragslied',
    sermon: 'Predigt',
    reading: 'Lesung',
};

export function isSegmentKind(value: unknown): value is SegmentKind {
    return typeof value === 'string' && (SEGMENT_KINDS as readonly string[]).includes(value);
}

/**
 * The admin's choice for one agenda item, overriding what the Ablaufplan suggests:
 * another kind, `none` to leave a recognised item out, and tags.
 */
export interface SegmentOverride {
    kind?: SegmentKind | 'none';
    tags?: string[];
    /** Person ids of the service's team who did NOT play this segment. */
    without?: number[];
    /** Left out of the catalog (e.g. sound problems); timing and data stay. */
    hidden?: boolean;
    /** Title for listeners set by the admin (e.g. a sermon's topic); else the automatic one. */
    title?: string;
    /**
     * Song from the song database linked by the admin, for items the Ablauf doesn't link (e.g. a
     * block called "Lobpreis"); wins over the Ablauf's link. Supplies name, songbook and CCLI.
     */
    songId?: number;
}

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
    /**
     * Key for timings, as in the prototype; unique across the catalog. For segments the admin
     * added by hand it is negative (see manualSegmentId), as they have no agenda item.
     */
    agendaItemId: number;
    /** Set for hand-added segments: their key in RecordingEntry.manual ("m1"). */
    manualKey?: string;
    /** Set for further parts of an agenda item (a medley, song + prayer in one item). */
    parentAgendaItemId?: number;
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
    /** Free labels across kinds, e.g. "ostern"; set by the admin in the editor. */
    tags: string[];
    /** Who played this segment, when the admin deselected someone; else the service's team. */
    team?: CatalogPerson[];
    /** Null until the admin has marked it in the recording. */
    timing: SegmentTiming | null;
}

export interface CatalogService {
    version: typeof CATALOG_VERSION;
    eventId: number;
    /** Local date in the church's time zone (Einstellungen), YYYY-MM-DD. */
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
 * A segment the admin added by hand: one that isn't in the Ablaufplan, or a further part of
 * an agenda item ("Teilen"). Keyed "m1", "m2", … in RecordingEntry.manual and .timings.
 */
export interface ManualSegment {
    title: string;
    kind: SegmentKind;
    /** Song from the song database, for name, songbook and CCLI. */
    songId?: number;
    /** Set when this is a further part of that agenda item. */
    parentAgendaItemId?: number;
    tags?: string[];
    /** Person ids of the service's team who did NOT play this segment. */
    without?: number[];
    /** Left out of the catalog (e.g. sound problems); timing and data stay. */
    hidden?: boolean;
}

export const MANUAL_KEY = /^m([1-9]\d{0,2})$/;

/**
 * Catalog id of a hand-added segment: negative, so it never collides with agenda item ids,
 * and unique across services (at most 999 per service).
 */
export function manualSegmentId(eventId: number, key: string): number {
    const match = MANUAL_KEY.exec(key);
    if (!match) throw new Error(`Ungültiger Abschnittsschlüssel ${key}`);
    return -(eventId * 1000 + Number(match[1]));
}

/**
 * What the admin owns per service (KV category "recordings"): the recording and the
 * timings of its segments, keyed by agenda item id (or "m1" for hand-added segments).
 * Merged into the catalog on publish.
 * `segments` and `updatedBy` came with the editor (Phase 2) and are optional, so older
 * entries stay valid.
 */
export interface RecordingEntry {
    version: 1;
    eventId: number;
    youtubeVideoId: string | null;
    timings: Record<string, SegmentTiming>;
    /** Kind and tags set by hand, by agenda item id. */
    segments?: Record<string, SegmentOverride>;
    /** Segments added by hand, by key "m1", "m2", …; their timings are in `timings` too. */
    manual?: Record<string, ManualSegment>;
    updatedAt: string;
    /** Title of the YouTube video, when known: the sermon's name if nothing better is entered. */
    videoTitle?: string;
    /**
     * Hidden by the admin in the Verwaltung (no recording, or not to be listed): left out of the
     * catalog, the counts and the recording search; everything else stays.
     */
    hidden?: boolean;
    /** Who saved last, for the "changed by someone else" warning. */
    updatedBy?: { personId: number; name: string };
}
