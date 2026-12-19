import { normalizeGainDb } from '../lib/gain';
import type { TimingsExport } from './types';

// Ported from Youtube_Jukebox src/data/repository.ts (parseTimingsExport). Timings move
// from timings.json into the key-value store; the format per entry stays the same.

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredNumber(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Ungültige Zahl in ${path}`);
    return value;
}

function requiredString(value: unknown, path: string): string {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`Ungültiger Text in ${path}`);
    return value;
}

export function parseTimings(value: unknown): TimingsExport {
    if (!isRecord(value)) throw new Error('Die Zeitmarken müssen ein Objekt sein.');
    const timings: TimingsExport = {};
    for (const [agendaItemId, timing] of Object.entries(value)) {
        if (agendaItemId === '_comment') continue;
        if (!isRecord(timing)) throw new Error(`Ungültige Zeitmarke für agendaItemId ${agendaItemId}`);
        const youtubeVideoId = requiredString(timing.youtubeVideoId, `timings.${agendaItemId}.youtubeVideoId`);
        const startSec = requiredNumber(timing.startSec, `timings.${agendaItemId}.startSec`);
        const endSec = requiredNumber(timing.endSec, `timings.${agendaItemId}.endSec`);
        if (startSec < 0 || endSec <= startSec) {
            throw new Error(`Ungültiger Zeitbereich für agendaItemId ${agendaItemId}`);
        }
        if (timing.gainDb === undefined) {
            timings[agendaItemId] = { youtubeVideoId, startSec, endSec };
        } else {
            // Out-of-range values are clamped when applied (lib/gain.ts); only junk is rejected.
            const gainDb = normalizeGainDb(requiredNumber(timing.gainDb, `timings.${agendaItemId}.gainDb`));
            timings[agendaItemId] = { youtubeVideoId, startSec, endSec, gainDb };
        }
    }
    return timings;
}
