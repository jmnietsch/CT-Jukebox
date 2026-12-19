import { describe, expect, it } from 'vitest';
import type { CatalogSegment, CatalogService, RecordingEntry } from '../catalog/types';
import { planPrototypeImport } from './importPrototype';

const segment = (agendaItemId: number): CatalogSegment => ({
    agendaItemId,
    kind: 'song',
    position: 1,
    title: 'x',
    songId: null,
    arrangementId: null,
    ccli: null,
    book: null,
    number: null,
    fromTextItem: false,
    tags: [],
    timing: null,
});

const service = (eventId: number, ids: number[]): CatalogService => ({
    version: 2,
    eventId,
    date: '2025-01-26',
    startDate: '2025-01-26T09:00:00Z',
    name: 'Gottesdienst',
    youtubeVideoId: null,
    team: [],
    segments: ids.map(segment),
    publishedAt: '',
});

const now = new Date('2026-12-19T12:00:00Z');

describe('planPrototypeImport', () => {
    it('maps through the seed map on the test instance and directly on production', () => {
        const plan = planPrototypeImport(
            {
                '18215': { youtubeVideoId: 'testVideo01', startSec: 1441.5683, endSec: 1582.3, gainDb: -5 },
                '500': { youtubeVideoId: 'other000000', startSec: 10, endSec: 20 },
                '999': { youtubeVideoId: 'testVideo01', startSec: 1, endSec: 2 },
            },
            { '18215': { eventId: 2, agendaItemId: 17, youtubeVideoId: 'testVideo01' } },
            [service(2, [17]), service(9, [500])],
            new Map(),
            now,
        );
        expect(plan.imported).toBe(2);
        expect(plan.notFound).toEqual(['999']);
        expect(plan.entries.get(2)).toEqual({
            version: 1,
            eventId: 2,
            youtubeVideoId: 'testVideo01',
            timings: { '17': { startSec: 1441.6, endSec: 1582.3, gainDb: -5 } },
            updatedAt: now.toISOString(),
        });
        expect(plan.entries.get(9)?.timings['500']).toEqual({ startSec: 10, endSec: 20, gainDb: 0 });
    });

    it('keeps existing timings and recordings and skips unchanged entries', () => {
        const existing: RecordingEntry = {
            version: 1,
            eventId: 2,
            youtubeVideoId: 'manual00000',
            timings: { '17': { startSec: 5, endSec: 6, gainDb: 0 } },
            updatedAt: 'before',
        };
        const plan = planPrototypeImport(
            { '17': { youtubeVideoId: 'testVideo01', startSec: 1, endSec: 2 } },
            {},
            [service(2, [17])],
            new Map([[2, existing]]),
            now,
        );
        expect(plan).toMatchObject({ imported: 0, kept: 1 });
        expect(plan.entries.size).toBe(0);
    });

    it('marks a timing in another video than the recording', () => {
        const plan = planPrototypeImport(
            {
                '17': { youtubeVideoId: 'aaaaaaaaaaa', startSec: 1, endSec: 2 },
                '18': { youtubeVideoId: 'bbbbbbbbbbb', startSec: 3, endSec: 4 },
            },
            {},
            [service(2, [17, 18])],
            new Map(),
            now,
        );
        expect(plan.entries.get(2)?.timings).toEqual({
            '17': { startSec: 1, endSec: 2, gainDb: 0 },
            '18': { youtubeVideoId: 'bbbbbbbbbbb', startSec: 3, endSec: 4, gainDb: 0 },
        });
    });
});
