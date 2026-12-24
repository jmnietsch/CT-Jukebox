import { describe, expect, it } from 'vitest';
import type { TimingDraft } from '../jukebox/editor/timings';
import {
    compareKeys,
    draftProblems,
    draftsFromEntry,
    editorShortcut,
    entryFromDrafts,
    formatClock,
    makeOverride,
    nextManualKey,
    orphanIds,
    parseTags,
} from './editorModel';

const draft = (
    startSec: number | null,
    endSec: number | null,
    youtubeVideoId = 'aaaaaaaaaaa',
    gainDb = 0,
): TimingDraft => ({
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
            ['m2', draft(500, 600)],
            ['m9', draft(700, 800)],
            ['11', draft(10.04, 200.26, 'aaaaaaaaaaa', -3)],
            ['12', draft(300, 400, 'bbbbbbbbbbb')],
            ['13', draft(null, null)],
        ]);
        const entry = entryFromDrafts({
            eventId: 5,
            youtubeVideoId: 'aaaaaaaaaaa',
            drafts,
            overrides: new Map([[12, { kind: 'presentation' as const }]]),
            manual: new Map([['m2', { title: ' Teil 2 ', kind: 'song' as const, parentAgendaItemId: 11, tags: [] }]]),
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
                m2: { startSec: 500, endSec: 600, gainDb: 0 },
            },
            segments: { '12': { kind: 'presentation' } },
            manual: { m2: { title: 'Teil 2', kind: 'song', parentAgendaItemId: 11 } },
            updatedAt: '2026-12-19T10:00:00.000Z',
            updatedBy: { personId: 1, name: 'Admin' },
        });
        const back = draftsFromEntry(entry);
        expect(Object.keys(entry.timings)).toEqual(['11', '12', 'm2']);
        expect(back.get('11')).toEqual(draft(10, 200.3, 'aaaaaaaaaaa', -3));
        expect(back.get('12')?.youtubeVideoId).toBe('bbbbbbbbbbb');
    });

    it('reports incomplete or reversed marks', () => {
        const problems = draftProblems(
            new Map([
                ['1', draft(10, null)],
                ['2', draft(50, 40)],
                ['3', draft(1, 2, '')],
                ['4', draft(1, 2)],
                ['5', draft(null, null)],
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
            orphanIds(
                new Map([
                    ['1', draft(1, 2)],
                    ['7', draft(1, 2)],
                    ['m1', draft(1, 2)],
                ]),
                new Map([[9, { tags: ['x'] }]]),
                new Set([1, 2]),
            ),
        ).toEqual([7, 9]);
    });
});

describe('keys of hand-added segments', () => {
    it('sorts agenda ids before hand-added keys and finds the next free key', () => {
        expect(['m10', '20', 'm2', '3'].sort(compareKeys)).toEqual(['3', '20', 'm2', 'm10']);
        expect(nextManualKey(['12', 'm1', 'm7'])).toBe('m8');
        expect(nextManualKey([])).toBe('m1');
    });
});

describe('overrides and tags', () => {
    it('stores only what differs from the Ablaufplan', () => {
        expect(makeOverride('song', 'auto', [])).toBeUndefined();
        expect(makeOverride('song', 'song', [])).toBeUndefined();
        expect(makeOverride(null, 'none', [])).toBeUndefined();
        expect(makeOverride('song', 'none', [])).toEqual({ kind: 'none' });
        expect(makeOverride(null, 'reading', ['ostern'])).toEqual({ kind: 'reading', tags: ['ostern'] });
        expect(makeOverride('song', 'auto', [], [14, 3, 14])).toEqual({ without: [3, 14] });
        expect(makeOverride('song', 'auto', [], [], true)).toEqual({ hidden: true });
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

describe('serviceHref', () => {
    it('links to the Dienstplan filtered to the event on its date', async () => {
        const { serviceHref } = await import('./editorPage');
        expect(serviceHref('https://x.church.tools/', 146, '2026-11-22')).toBe(
            'https://x.church.tools/?q=churchservice&date=2026-11-22#ListView/searchEntry:%23146',
        );
    });
});
