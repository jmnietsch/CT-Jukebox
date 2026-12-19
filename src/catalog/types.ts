/**
 * The published catalog (PLAN.md, decision D1). The jukebox admin builds it from ChurchTools
 * data with their own session and writes one value per service into the extension's
 * key-value store. Listeners only ever read this, never events/agendas/persons.
 *
 * Keep it small and free of anything listeners shouldn't see: first names only (D4).
 */
export const CATALOG_VERSION = 1;

export interface CatalogPerson {
    personId: number;
    firstName: string;
}

export interface CatalogSong {
    /** Key for timings, as in the prototype. Unique per song per service. */
    agendaItemId: number;
    /** Order within the service (1-based, songs only). */
    position: number;
    /** Display title: the linked song's name, else the agenda item's title. */
    title: string;
    songId: number | null;
    arrangementId: number | null;
    ccli: string | null;
    /** Songbook and number parsed from the song name convention, e.g. "FJ5" / "126". */
    book: string | null;
    number: string | null;
    /** True for older agendas, where the song is only a text item without a link. */
    fromTextItem: boolean;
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
    songs: CatalogSong[];
    publishedAt: string;
}
