/**
 * Rough start/end marks for segments that have none yet, so the admin only
 * checks and nudges instead of searching the whole recording.
 *
 * Sources, best first:
 * 1. Chapters in the video description ("12:34 Ich folge dir"), matched to the segment by title.
 * 2. The Ablaufplan's planned times. Each item's planned start is placed in the video relative
 *    to the nearest segment the admin already marked (keeps drift small), or, if nothing is
 *    marked yet, relative to the live stream's real start.
 */

export interface Chapter {
    startSec: number;
    title: string;
}

/** "12:34 Title" / "1:02:03 - Title" lines of a description. */
export function parseChapters(description: string): Chapter[] {
    const chapters: Chapter[] = [];
    for (const line of description.split(/\r?\n/)) {
        const match = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*(?:[-–—:|]\s*)?(.+?)\s*$/.exec(line);
        if (!match) continue;
        const [, h, m, s, title] = match;
        const minutes = Number(m);
        const seconds = Number(s);
        if (seconds >= 60 || (h !== undefined && minutes >= 60)) continue;
        chapters.push({ startSec: Number(h ?? 0) * 3600 + minutes * 60 + seconds, title });
    }
    return chapters.sort((a, b) => a.startSec - b.startSec);
}

function words(text: string): Set<string> {
    const plain = text
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '');
    return new Set(plain.split(/[^a-z0-9]+/).filter((word) => word.length > 1));
}

/** Titles with a numbered prefix ("Buch 12 - Titel", any book): compare only the part after " - ". */
function titlePart(title: string): string {
    const index = title.indexOf(' - ');
    return /^[^-]{0,20}\d/.test(title) && index >= 0 ? title.slice(index + 3) : title;
}

/** Share of the segment title's words found in the chapter title (0–1). */
export function titleScore(segmentTitle: string, chapterTitle: string): number {
    const wanted = words(titlePart(segmentTitle));
    if (wanted.size === 0) return 0;
    const have = words(chapterTitle);
    let hits = 0;
    for (const word of wanted) if (have.has(word)) hits += 1;
    return hits / wanted.size;
}

export interface PrefillItem {
    key: string;
    title: string;
    /** Another name a chapter may use for this segment. */
    otherTitle?: string;
    /** Planned start (ISO) from the Ablaufplan, null for hand-added segments. */
    plannedStart: string | null;
    /** Planned duration in seconds. */
    plannedDuration: number | null;
}

export interface PrefillAnchor {
    plannedStart: string;
    videoSec: number;
}

export interface PrefillInput {
    /** Segments to fill, in Ablauf order. */
    items: PrefillItem[];
    /** Segments the admin has marked (planned start + where it really is in the video). */
    anchors: PrefillAnchor[];
    /** Real start of the live stream (ISO), if known. */
    liveStart: string | null;
    chapters: Chapter[];
    /** Video length in seconds, if known; marks are kept inside it. */
    videoDuration?: number;
}

export type PrefillSource = 'chapter' | 'anchor' | 'liveStart';

export interface PrefillMark {
    startSec: number;
    endSec: number;
    source: PrefillSource;
}

const DEFAULT_DURATION = 240;
const MIN_SCORE = 0.6;

function round(seconds: number): number {
    return Math.round(seconds * 10) / 10;
}

export function prefillMarks(input: PrefillInput): Map<string, PrefillMark> {
    const result = new Map<string, PrefillMark>();
    const usedChapters = new Set<number>();
    const limit = input.videoDuration && input.videoDuration > 0 ? input.videoDuration : Infinity;

    for (const item of input.items) {
        const duration = item.plannedDuration && item.plannedDuration > 0 ? item.plannedDuration : DEFAULT_DURATION;

        let best = -1;
        let bestScore = MIN_SCORE;
        input.chapters.forEach((chapter, index) => {
            if (usedChapters.has(index)) return;
            const score = Math.max(
                titleScore(item.title, chapter.title),
                titleScore(item.otherTitle ?? '', chapter.title),
            );
            if (score > bestScore || (score === bestScore && best === -1 && score >= MIN_SCORE)) {
                best = index;
                bestScore = score;
            }
        });
        if (best >= 0) {
            usedChapters.add(best);
            const chapter = input.chapters[best];
            const next = input.chapters[best + 1]?.startSec ?? chapter.startSec + duration;
            result.set(item.key, { startSec: chapter.startSec, endSec: Math.min(next, limit), source: 'chapter' });
            continue;
        }

        if (!item.plannedStart) continue;
        const planned = Date.parse(item.plannedStart);
        if (Number.isNaN(planned)) continue;
        let startSec: number | null = null;
        let source: PrefillSource = 'anchor';
        const anchors = input.anchors
            .map((anchor) => ({ ...anchor, planned: Date.parse(anchor.plannedStart) }))
            .filter((anchor) => !Number.isNaN(anchor.planned));
        if (anchors.length > 0) {
            // Nearest marked segment, preferring one before this item (drift builds up over time).
            const before = anchors.filter((anchor) => anchor.planned <= planned);
            const pool = before.length > 0 ? before : anchors;
            const anchor = pool.reduce((a, b) =>
                Math.abs(b.planned - planned) < Math.abs(a.planned - planned) ? b : a,
            );
            startSec = anchor.videoSec + (planned - anchor.planned) / 1000;
        } else if (input.liveStart && !Number.isNaN(Date.parse(input.liveStart))) {
            startSec = (planned - Date.parse(input.liveStart)) / 1000;
            source = 'liveStart';
        }
        if (startSec === null) continue;
        startSec = Math.max(0, startSec);
        if (startSec >= limit) continue;
        result.set(item.key, {
            startSec: round(startSec),
            endSec: round(Math.min(startSec + duration, limit)),
            source,
        });
    }
    return result;
}
