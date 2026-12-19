import type { TimingsExport } from '../jukebox/data/types';
import { normalizeGainDb } from '../jukebox/lib/gain';
import type { CatalogService, RecordingEntry, SegmentTiming } from '../catalog/types';

/** data/import/seed-map.json: prototype agenda item id → the test instance's item. */
export type SeedMap = Record<string, { eventId: number; agendaItemId: number; youtubeVideoId: string }>;

export interface ImportPlan {
    /** New or extended recording entries, by event id. */
    entries: Map<number, RecordingEntry>;
    imported: number;
    /** Prototype ids found neither directly nor through the seed map. */
    notFound: string[];
    /** Timings that already existed and were kept. */
    kept: number;
}

/**
 * Maps the prototype's timings.json onto this instance's agenda items. On the production
 * instance the prototype ids are the real agenda item ids; on the test instance the seed map
 * translates them. Whatever is found in the current (unpublished) catalog is used, so the
 * same code works on both. Existing timings are never overwritten.
 */
export function planPrototypeImport(
    timings: TimingsExport,
    seedMap: SeedMap,
    services: CatalogService[],
    existing: ReadonlyMap<number, RecordingEntry>,
    now: Date = new Date(),
): ImportPlan {
    const eventOf = new Map<number, number>();
    for (const service of services) {
        for (const segment of service.segments) eventOf.set(segment.agendaItemId, service.eventId);
    }

    const entries = new Map<number, RecordingEntry>();
    const plan: ImportPlan = { entries, imported: 0, notFound: [], kept: 0 };
    for (const [prototypeId, timing] of Object.entries(timings)) {
        const candidates = [Number(prototypeId), seedMap[prototypeId]?.agendaItemId].filter(
            (id): id is number => Number.isSafeInteger(id),
        );
        const agendaItemId = candidates.find((id) => eventOf.has(id));
        if (agendaItemId === undefined) {
            plan.notFound.push(prototypeId);
            continue;
        }
        const eventId = eventOf.get(agendaItemId)!;
        const entry =
            entries.get(eventId) ??
            structuredClone(existing.get(eventId)) ?? {
                version: 1 as const,
                eventId,
                youtubeVideoId: null,
                timings: {},
                updatedAt: '',
            };
        entries.set(eventId, entry);
        entry.youtubeVideoId ??= timing.youtubeVideoId;
        if (entry.timings[String(agendaItemId)]) {
            plan.kept += 1;
            continue;
        }
        const segmentTiming: SegmentTiming = {
            startSec: Math.round(timing.startSec * 10) / 10,
            endSec: Math.round(timing.endSec * 10) / 10,
            gainDb: normalizeGainDb(timing.gainDb),
        };
        if (timing.youtubeVideoId !== entry.youtubeVideoId) segmentTiming.youtubeVideoId = timing.youtubeVideoId;
        entry.timings[String(agendaItemId)] = segmentTiming;
        entry.updatedAt = now.toISOString();
        plan.imported += 1;
    }
    // Entries where nothing new was added don't need a write.
    for (const [eventId, entry] of entries) {
        if (existing.has(eventId) && JSON.stringify(existing.get(eventId)) === JSON.stringify(entry)) {
            entries.delete(eventId);
        }
    }
    return plan;
}
