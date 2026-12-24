import { describe, expect, it } from 'vitest';
import { parseChapters, prefillMarks, titleScore, type PrefillItem } from './prefill';

const items: PrefillItem[] = [
    { key: '1', title: 'FJ1, 31 - Groß ist unser Gott', plannedStart: '2026-11-08T09:05:00Z', plannedDuration: 240 },
    { key: '2', title: 'FJ5, 84 - Das ist mein König', plannedStart: '2026-11-08T09:09:00Z', plannedDuration: 240 },
    { key: '3', title: 'Predigt', plannedStart: '2026-11-08T09:22:40Z', plannedDuration: 1800 },
    { key: 'm1', title: 'Spontanes Lied', plannedStart: null, plannedDuration: null },
];

describe('parseChapters', () => {
    it('reads timestamp lines', () => {
        expect(parseChapters('Intro\n0:00 Begrüßung\n05:12 - Groß ist unser Gott\n1:02:03 Segen\n7:99 kaputt')).toEqual(
            [
                { startSec: 0, title: 'Begrüßung' },
                { startSec: 312, title: 'Groß ist unser Gott' },
                { startSec: 3723, title: 'Segen' },
            ],
        );
    });
});

describe('titleScore', () => {
    it('ignores a numbered prefix and umlaut spelling', () => {
        expect(titleScore('FJ1, 31 - Groß ist unser Gott', 'Gross ist unser Gott (FJ1, 31)')).toBe(1);
        expect(titleScore('FJ5, 84 - Das ist mein König', 'Predigt')).toBe(0);
    });
});

describe('prefillMarks', () => {
    it('places items by the live start when nothing is marked', () => {
        const marks = prefillMarks({ items, anchors: [], liveStart: '2026-11-08T08:55:00Z', chapters: [] });
        expect(marks.get('1')).toEqual({ startSec: 600, endSec: 840, source: 'liveStart' });
        expect(marks.get('3')).toEqual({ startSec: 1660, endSec: 3460, source: 'liveStart' });
        expect(marks.has('m1')).toBe(false);
    });

    it('uses the nearest marked segment before the item', () => {
        const marks = prefillMarks({
            items: items.slice(1),
            anchors: [{ plannedStart: '2026-11-08T09:05:00Z', videoSec: 700 }],
            liveStart: '2026-11-08T08:55:00Z',
            chapters: [],
        });
        expect(marks.get('2')).toEqual({ startSec: 940, endSec: 1180, source: 'anchor' });
    });

    it('prefers chapters and ends at the next chapter', () => {
        const chapters = parseChapters(
            '0:00 Begrüßung\n6:10 Groß ist unser Gott\n10:30 Das ist mein König\n12:00 Gebet',
        );
        const marks = prefillMarks({ items, anchors: [], liveStart: null, chapters, videoDuration: 5000 });
        expect(marks.get('1')).toEqual({ startSec: 370, endSec: 630, source: 'chapter' });
        expect(marks.get('2')).toEqual({ startSec: 630, endSec: 720, source: 'chapter' });
        expect(marks.has('3')).toBe(false);
    });

    it('keeps marks inside the video', () => {
        const marks = prefillMarks({
            items,
            anchors: [],
            liveStart: '2026-11-08T08:55:00Z',
            chapters: [],
            videoDuration: 2000,
        });
        expect(marks.get('3')?.endSec).toBe(2000);
    });
});
