import { describe, expect, it } from 'vitest';
import type { TimingDraft } from '../jukebox/editor/timings';
import {
    draftProblems,
    draftsFromEntry,
    editorShortcut,
    entryFromDrafts,
    formatClock,
    makeOverride,
    orphanIds,
    parseTags,
} from './editorModel';

const draft = (startSec: number | null, endSec: number | null, youtubeVideoId = 'aaaaaaaaaaa', gainDb = 0): TimingDraft => ({
    youtubeVideoId,
    startSec,
    endSec,
    gainDb,
});

describe('formatClock', () => {
    it('formats minutes, hours and tenths', () => {
        expect(formatClock(65)).toBe('01:05');
        expect(formatClock(3725.46, true)).toBe('1:02:05,5');
        expect(formatClock(null)).toBe('–');
    });
});

describe('drafts and entries', () => {
    it('round-trips, keeps per-segment videos and drops empty drafts', () => {
        const drafts = new Map([
            [11, draft(10.04, 200.26, 'aaaaaaaaaaa', -3)],
            [12, draft(300, 400, 'bbbbbbbbbbb')],
            [13, draft(null, null)],
        ]);
        const entry = entryFromDrafts({
            eventId: 5,
            youtubeVideoId: 'aaaaaaaaaaa',
            drafts,
            overrides: new Map([[12, { kind: 'presentation' as const }]]),
            now: new Date('2026-12-19T10:00:00Z'),
            by: { personId: 1, name: 'Admin' },
        });
        expect(entry).toEqual({
            version: 1,
            eventId: 5,
            youtubeVideoId: 'aaaaaaaaaaa',
            timings: {
                '11': { startSec: 10, endSec: 200.3, gainDb: -3 },
                '12': { startSec: 300, endSec: 400, gainDb: 0, youtubeVideoId: 'bbbbbbbbbbb' },
            },
            segments: { '12': { kind: 'presentation' } },
            updatedAt: '2026-12-19T10:00:00.000Z',
            updatedBy: { personId: 1, name: 'Admin' },
        });
        const back = draftsFromEntry(entry);
        expect(back.get(11)).toEqual(draft(10, 200.3, 'aaaaaaaaaaa', -3));
        expect(back.get(12)?.youtubeVideoId).toBe('bbbbbbbbbbb');
    });

    it('reports incomplete or reversed marks', () => {
        const problems = draftProblems(
            new Map([
                [1, draft(10, null)],
                [2, draft(50, 40)],
                [3, draft(1, 2, '')],
                [4, draft(1, 2)],
                [5, draft(null, null)],
            ]),
            (id) => `Lied ${id}`,
        );
        expect(problems).toEqual([
            '„Lied 1“: Ende fehlt.',
            '„Lied 2“: das Ende liegt nicht nach dem Start.',
            '„Lied 3“: kein Video.',
        ]);
    });

    it('finds timings and overrides of agenda items that are gone', () => {
        expect(
            orphanIds(new Map([[1, draft(1, 2)], [7, draft(1, 2)]]), new Map([[9, { tags: ['x'] }]]), new Set([1, 2])),
        ).toEqual([7, 9]);
    });
});

describe('overrides and tags', () => {
    it('stores only what differs from the Ablaufplan', () => {
        expect(makeOverride('song', 'auto', [])).toBeUndefined();
        expect(makeOverride('song', 'song', [])).toBeUndefined();
        expect(makeOverride(null, 'none', [])).toBeUndefined();
        expect(makeOverride('song', 'none', [])).toEqual({ kind: 'none' });
        expect(makeOverride(null, 'reading', ['ostern'])).toEqual({ kind: 'reading', tags: ['ostern'] });
    });

    it('normalises tags', () => {
        expect(parseTags(' Ostern, taufe ,ostern,, ')).toEqual(['ostern', 'taufe']);
    });
});

describe('editorShortcut', () => {
    it('maps keys and leaves fields alone', () => {
        expect(editorShortcut({ key: 's' })).toEqual({ action: 'mark-start' });
        expect(editorShortcut({ key: 'E' })).toEqual({ action: 'mark-end' });
        expect(editorShortcut({ key: 'ArrowLeft', shiftKey: true })).toEqual({ action: 'seek', seconds: -1 });
        expect(editorShortcut({ key: 'ArrowRight' })).toEqual({ action: 'seek', seconds: 5 });
        expect(editorShortcut({ key: 's', targetTag: 'INPUT' })).toBeNull();
        expect(editorShortcut({ key: ' ', targetTag: 'BUTTON' })).toBeNull();
        expect(editorShortcut({ key: 's', ctrlKey: true })).toBeNull();
    });
});
