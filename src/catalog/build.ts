import { looksLikeSongTitle, parseSongName, stripSongLabel } from './songName';
import {
    CATALOG_VERSION,
    type CatalogPerson,
    type CatalogSegment,
    type CatalogService,
    isSegmentKind,
    MANUAL_KEY,
    manualSegmentId,
    type ManualSegment,
    type RecordingEntry,
    type SegmentKind,
    type SegmentOverride,
    type SegmentTiming,
} from './types';

/*
 * Minimal structural views of the ChurchTools responses we read (full types in
 * src/utils/ct-types.d.ts). Kept loose on purpose: the generated AgendaItemSong type even
 * says `type: 'header'`, and fields differ slightly between ChurchTools versions.
 */
export interface CtPersonLike {
    domainIdentifier: string;
    frontendUrl?: string | null;
    domainAttributes?: { firstName?: string } | null;
}

export interface CtEventLike {
    id?: number;
    name?: string;
    startDate?: string;
    isCanceled?: boolean;
    calendar?: { domainIdentifier: string } | null;
    eventServices?: Array<{
        serviceId?: number;
        isAccepted?: boolean;
        person?: CtPersonLike | null;
    }>;
}

export interface CtAgendaItemLike {
    id: number;
    type: string;
    position: number;
    title: string;
    /** Planned start (ISO) and duration in seconds, as the Ablaufplan computes them. */
    start?: string | null;
    duration?: number | null;
    song?: { songId?: number; arrangementId?: number; title?: string } | null;
    responsible?: {
        text?: string;
        persons?: Array<{ service: string; accepted: boolean; person: CtPersonLike | null }>;
    } | null;
}

export interface CtAgendaLike {
    items: CtAgendaItemLike[];
}

export interface CtSongLike {
    id?: number;
    name?: string;
    ccli?: string | null;
}

export interface CatalogSettings {
    /** Dienst names that count as "who played" (D3: only "Musik"). */
    musicServiceNames: string[];
    /** Service ids of those Dienste, for the eventServices fallback. */
    musicServiceIds: number[];
    timeZone: string;
}

export const DEFAULT_SETTINGS: CatalogSettings = {
    musicServiceNames: ['Musik'],
    musicServiceIds: [],
    timeZone: 'Europe/Berlin',
};

export function localDate(iso: string, timeZone: string): string {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
        new Date(iso),
    );
}

function toPerson(person: CtPersonLike | null | undefined): CatalogPerson | null {
    const personId = Number(person?.domainIdentifier);
    const firstName = person?.domainAttributes?.firstName?.trim();
    if (!Number.isSafeInteger(personId) || personId <= 0 || !firstName) return null;
    return { personId, firstName };
}

/**
 * Who played: accepted persons of the music Dienst, taken from the song items'
 * `responsible` ("[Musik]"), else from the event's eventServices. First names only (D4).
 */
export function musicTeam(event: CtEventLike, agenda: CtAgendaLike, settings: CatalogSettings): CatalogPerson[] {
    const names = new Set(settings.musicServiceNames);
    const found = new Map<number, CatalogPerson>();
    const add = (person: CatalogPerson | null) => {
        if (person && !found.has(person.personId)) found.set(person.personId, person);
    };

    for (const item of agenda.items) {
        for (const entry of item.responsible?.persons ?? []) {
            if (entry.accepted && names.has(entry.service)) add(toPerson(entry.person));
        }
    }
    if (found.size === 0) {
        const ids = new Set(settings.musicServiceIds);
        for (const service of event.eventServices ?? []) {
            if (service.isAccepted && service.serviceId !== undefined && ids.has(service.serviceId)) {
                add(toPerson(service.person));
            }
        }
    }
    return [...found.values()].sort((a, b) => a.firstName.localeCompare(b.firstName, 'de'));
}

/** Sermon items: "Predigt …" as title, or the Dienst "[Predigt]" as responsible. */
export function isSermonItem(item: CtAgendaItemLike): boolean {
    if (item.type !== 'text' && item.type !== 'normal') return false;
    return /^predigt\b/iu.test(item.title.trim()) || /\[predigt\]/iu.test(item.responsible?.text ?? '');
}

/** The kind the Ablaufplan suggests, before the admin's choice; null = not a segment. */
export function autoSegmentKind(item: CtAgendaItemLike): SegmentKind | null {
    if (item.type === 'song' && item.song?.songId !== undefined) return 'song';
    if (item.type !== 'text' && item.type !== 'normal') return null;
    if (isSermonItem(item)) return 'sermon';
    return looksLikeSongTitle(item.title) ? 'song' : null;
}

/** Can the admin make this item a segment? Everything but section headers. */
export function isTimeableItem(item: CtAgendaItemLike): boolean {
    return item.type !== 'header';
}

/** The kind after the admin's override; null = not a segment. */
export function effectiveSegmentKind(item: CtAgendaItemLike, override?: SegmentOverride): SegmentKind | null {
    if (!isTimeableItem(item)) return null;
    if (override?.kind === 'none') return null;
    if (override?.kind && isSegmentKind(override.kind)) return override.kind;
    return autoSegmentKind(item);
}

function isLinkedSong(item: CtAgendaItemLike): boolean {
    return item.type === 'song' && item.song?.songId !== undefined;
}

/**
 * Display title of an agenda item. Linked songs show the song's name (the item title is in
 * flux: "FJ5, 38b - …", "Lied:" or empty); song-like text items lose their "Lied:" label.
 */
export function itemTitle(item: CtAgendaItemLike, songsById: ReadonlyMap<number, CtSongLike>): string {
    if (isLinkedSong(item)) {
        const song = songsById.get(item.song!.songId!);
        const name = song?.name || item.song?.title || stripSongLabel(item.title);
        if (name) return name.normalize('NFC');
    }
    if (looksLikeSongTitle(item.title)) {
        const stripped = stripSongLabel(item.title);
        if (stripped) return stripped.normalize('NFC');
    }
    return item.title.trim().normalize('NFC');
}

const MUSIC_KINDS: ReadonlySet<SegmentKind> = new Set(['song', 'instrumental', 'presentation']);

/** What catalogSegments takes from the admin's recording entry. */
export interface SegmentData {
    timings?: Readonly<Record<string, SegmentTiming>>;
    segments?: Readonly<Record<string, SegmentOverride>>;
    manual?: Readonly<Record<string, ManualSegment>>;
    /** Needed for the ids of hand-added segments. */
    eventId?: number;
    /** The service's team, for segments where the admin deselected people. */
    team?: CatalogPerson[];
}

function segmentTeam(team: CatalogPerson[] | undefined, without: number[] | undefined): { team?: CatalogPerson[] } {
    if (!team || !without || without.length === 0) return {};
    const out = new Set(without);
    return { team: team.filter((person) => !out.has(person.personId)) };
}

function musicFields(kind: SegmentKind, title: string): { book: string | null; number: string | null } {
    const parsed = MUSIC_KINDS.has(kind) ? parseSongName(title) : { book: null, number: null };
    return { book: parsed.book, number: parsed.number };
}

/**
 * The segments of a service: what the Ablaufplan suggests (linked songs, song-like text items
 * of older agendas, sermons), changed by the admin's overrides, plus segments added by hand.
 *
 * Order: agenda order. A further part of an agenda item follows that item (parts by start
 * time); a free hand-added segment follows the last agenda segment that starts before it,
 * or goes to the end while it has no timing.
 */
export function catalogSegments(
    agenda: CtAgendaLike,
    songsById: ReadonlyMap<number, CtSongLike>,
    data: SegmentData = {},
): CatalogSegment[] {
    const timings = data.timings ?? {};
    const overrides = data.segments ?? {};
    const items = [...agenda.items].sort((a, b) => a.position - b.position);
    const order = new Map(items.map((item, index) => [item.id, index + 1]));
    const placed: Array<{ segment: CatalogSegment; anchor: number; rank: number }> = [];

    for (const item of items) {
        const override = overrides[String(item.id)];
        const kind = effectiveSegmentKind(item, override);
        if (!kind || override?.hidden) continue;
        const title = itemTitle(item, songsById);
        if (!title) continue;
        const linked = isLinkedSong(item);
        const song = linked ? songsById.get(item.song!.songId!) : undefined;
        placed.push({
            anchor: order.get(item.id)!,
            rank: 0,
            segment: {
                agendaItemId: item.id,
                kind,
                position: 0,
                title,
                songId: linked ? item.song!.songId! : null,
                arrangementId: linked ? (item.song!.arrangementId ?? null) : null,
                ccli: song?.ccli || null,
                ...musicFields(kind, title),
                fromTextItem: kind === 'song' && !linked,
                tags: [...(override?.tags ?? [])],
                ...segmentTeam(data.team, override?.without),
                timing: timings[String(item.id)] ?? null,
            },
        });
    }

    const agendaPlaced = [...placed];
    for (const [key, manual] of Object.entries(data.manual ?? {})) {
        if (!MANUAL_KEY.test(key) || !isSegmentKind(manual.kind) || manual.hidden) continue;
        const song = manual.songId !== undefined ? songsById.get(manual.songId) : undefined;
        const title = (manual.title.trim() || song?.name || '').normalize('NFC');
        if (!title) continue;
        const timing = timings[key] ?? null;
        let anchor: number;
        if (manual.parentAgendaItemId !== undefined && order.has(manual.parentAgendaItemId)) {
            anchor = order.get(manual.parentAgendaItemId)!;
        } else if (timing) {
            const before = agendaPlaced.filter((entry) => entry.segment.timing && entry.segment.timing.startSec <= timing.startSec);
            anchor = before.length ? Math.max(...before.map((entry) => entry.anchor)) : 0;
        } else {
            anchor = Number.MAX_SAFE_INTEGER;
        }
        placed.push({
            anchor,
            rank: 1,
            segment: {
                agendaItemId: manualSegmentId(data.eventId ?? 0, key),
                manualKey: key,
                ...(manual.parentAgendaItemId !== undefined ? { parentAgendaItemId: manual.parentAgendaItemId } : {}),
                kind: manual.kind,
                position: 0,
                title,
                songId: song ? manual.songId! : null,
                arrangementId: null,
                ccli: song?.ccli || null,
                ...musicFields(manual.kind, song?.name || title),
                fromTextItem: false,
                tags: [...(manual.tags ?? [])],
                ...segmentTeam(data.team, manual.without),
                timing,
            },
        });
    }

    placed.sort(
        (a, b) =>
            a.anchor - b.anchor ||
            a.rank - b.rank ||
            (a.segment.timing?.startSec ?? Number.POSITIVE_INFINITY) - (b.segment.timing?.startSec ?? Number.POSITIVE_INFINITY),
    );
    const counts = new Map<SegmentKind, number>();
    return placed.map(({ segment }) => {
        const position = (counts.get(segment.kind) ?? 0) + 1;
        counts.set(segment.kind, position);
        return { ...segment, position };
    });
}

export interface BuildInput {
    event: CtEventLike;
    agenda: CtAgendaLike;
    songsById: ReadonlyMap<number, CtSongLike>;
    /** The admin's recording and timings for this service, if any. */
    recording?: RecordingEntry | null;
    settings?: CatalogSettings;
    now?: Date;
}

export function buildCatalogService(input: BuildInput): CatalogService {
    const settings = input.settings ?? DEFAULT_SETTINGS;
    const { event } = input;
    if (event.id === undefined || !event.startDate) throw new Error('Event ohne id oder startDate');
    const team = musicTeam(event, input.agenda, settings);
    return {
        version: CATALOG_VERSION,
        eventId: event.id,
        date: localDate(event.startDate, settings.timeZone),
        startDate: event.startDate,
        name: event.name ?? '',
        youtubeVideoId: input.recording?.youtubeVideoId ?? null,
        team,
        segments: catalogSegments(input.agenda, input.songsById, { ...input.recording, eventId: event.id, team }),
        publishedAt: (input.now ?? new Date()).toISOString(),
    };
}

/** Song ids an agenda (and the admin's hand-added segments) link to, to fetch them in one go. */
export function linkedSongIds(agenda: CtAgendaLike, recording?: Pick<RecordingEntry, 'manual'> | null): number[] {
    const ids = agenda.items
        .filter((item) => item.type === 'song' && item.song?.songId !== undefined)
        .map((item) => item.song!.songId!);
    for (const manual of Object.values(recording?.manual ?? {})) {
        if (manual.songId !== undefined) ids.push(manual.songId);
    }
    return [...new Set(ids)];
}
