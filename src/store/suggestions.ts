import { normalizeGainDb } from '../jukebox/lib/gain';
import type { KvStore } from './kv';

/*
 * Marks the local segment finder (tools/segment-finder) found in a service's recording, in
 * KV category "suggestions", one value per service. The editor offers them as suggestions to
 * check ("Fehlende Marken vorschlagen"); they never go live by themselves. Not in backups: the
 * script can produce them again.
 */

export interface AudioMark {
    kind: string;
    startSec: number;
    endSec: number;
    gainDb: number;
    confidence: 'high' | 'medium' | 'low';
}

export interface SuggestionEntry {
    version: 1;
    eventId: number;
    youtubeVideoId: string;
    createdAt: string;
    source: string;
    /** Keyed like RecordingEntry.timings: agenda item id. */
    items: Record<string, AudioMark>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates a stored value; anything malformed is dropped rather than shown. */
export function parseSuggestion(value: unknown): SuggestionEntry | null {
    if (!isRecord(value) || value.version !== 1 || !Number.isSafeInteger(value.eventId)) return null;
    if (typeof value.youtubeVideoId !== 'string' || !isRecord(value.items)) return null;
    const items: Record<string, AudioMark> = {};
    for (const [key, raw] of Object.entries(value.items)) {
        if (!isRecord(raw)) continue;
        const { startSec, endSec } = raw;
        if (typeof startSec !== 'number' || typeof endSec !== 'number' || !(startSec >= 0) || !(endSec > startSec)) continue;
        const confidence = raw.confidence === 'high' || raw.confidence === 'medium' ? raw.confidence : 'low';
        items[key] = {
            kind: typeof raw.kind === 'string' ? raw.kind : 'song',
            startSec: Math.round(startSec * 10) / 10,
            endSec: Math.round(endSec * 10) / 10,
            gainDb: normalizeGainDb(raw.gainDb),
            confidence,
        };
    }
    return {
        version: 1,
        eventId: value.eventId as number,
        youtubeVideoId: value.youtubeVideoId,
        createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
        source: typeof value.source === 'string' ? value.source : '',
        items,
    };
}

export async function readSuggestion(store: KvStore, eventId: number): Promise<SuggestionEntry | null> {
    const values = await store.list<unknown>('suggestions');
    for (const value of values) {
        const parsed = parseSuggestion(value.data);
        if (parsed?.eventId === eventId) return parsed;
    }
    return null;
}

/** The marks that apply: wanted keys only, and only if made for the video the editor shows. */
export function audioMarksFor(
    entry: SuggestionEntry | null,
    keys: readonly string[],
    videoId: string | null,
): Map<string, AudioMark> {
    const result = new Map<string, AudioMark>();
    if (!entry || !videoId || entry.youtubeVideoId !== videoId) return result;
    for (const key of keys) {
        const mark = entry.items[key];
        if (mark) result.set(key, mark);
    }
    return result;
}
