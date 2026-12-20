import { normalizeGainDb } from '../jukebox/lib/gain';

/*
 * The result file of the local segment finder (tools/segment-finder, out/<date>_<video>.segments.json,
 * format "jukebox-segments" v1). The editor loads it with „Vorschläge aus Datei laden“
 * and fills its marks in as suggestions to check; nothing is stored until the admin saves.
 */

export const SEGMENTS_FORMAT = 'jukebox-segments';
/** Written by the segment finder before the extension got its generic name; still read. */
const LEGACY_SEGMENTS_FORMATS = ['lobpreis-jukebox-segments'];

export interface AudioMark {
    kind: string;
    startSec: number;
    endSec: number;
    gainDb: number;
    confidence: 'high' | 'medium' | 'low';
}

export interface AudioSuggestions {
    youtubeVideoId: string;
    createdAt: string;
    /** Keyed like RecordingEntry.timings: agenda item id. */
    items: Record<string, AudioMark>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
    throw new Error(`Datei nicht verwendbar: ${message}`);
}

/**
 * Checks the file against the service in the editor: same recording, and (when the script read
 * the Ablauf from ChurchTools) the same event. Broken marks are skipped.
 */
export function parseSegmentsFile(value: unknown, eventId: number, videoId: string | null): AudioSuggestions {
    if (!isRecord(value) || !(value.format === SEGMENTS_FORMAT || LEGACY_SEGMENTS_FORMATS.includes(value.format as string))) fail('keine Ergebnisdatei des Segment-Finders (…segments.json).');
    if (value.version !== 1) fail(`Version ${String(value.version)} wird nicht unterstützt.`);
    if (typeof value.youtubeVideoId !== 'string') fail('Video-ID fehlt.');
    if (!videoId) fail('erst die YouTube-Aufnahme des Gottesdienstes eintragen.');
    if (value.youtubeVideoId !== videoId) {
        fail(`sie gehört zum Video ${value.youtubeVideoId}, hier ist ${videoId} eingetragen.`);
    }
    const event = isRecord(value.event) ? value.event : null;
    if (event?.source === 'churchtools' && Number.isSafeInteger(event.eventId) && event.eventId !== eventId) {
        fail(`sie gehört zum Gottesdienst ${String(event.eventId)}, nicht zu diesem (${eventId}).`);
    }
    const items: Record<string, AudioMark> = {};
    for (const raw of Array.isArray(value.suggestions) ? value.suggestions : []) {
        if (!isRecord(raw) || typeof raw.key !== 'string' || !Number.isSafeInteger(raw.agendaItemId)) continue;
        const { startSec, endSec } = raw;
        if (typeof startSec !== 'number' || typeof endSec !== 'number' || !(startSec >= 0) || !(endSec > startSec)) continue;
        items[raw.key] = {
            kind: typeof raw.kind === 'string' ? raw.kind : 'song',
            startSec: Math.round(startSec * 10) / 10,
            endSec: Math.round(endSec * 10) / 10,
            gainDb: normalizeGainDb(raw.gainDb),
            confidence: raw.confidence === 'high' || raw.confidence === 'medium' ? raw.confidence : 'low',
        };
    }
    if (Object.keys(items).length === 0) fail('sie enthält keine Abschnitte aus dem Ablauf.');
    return {
        youtubeVideoId: value.youtubeVideoId,
        createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
        items,
    };
}

/** The marks for the given keys (segments without a mark yet). */
export function audioMarksFor(suggestions: AudioSuggestions | null, keys: readonly string[]): Map<string, AudioMark> {
    const result = new Map<string, AudioMark>();
    if (!suggestions) return result;
    for (const key of keys) {
        const mark = suggestions.items[key];
        if (mark) result.set(key, mark);
    }
    return result;
}
