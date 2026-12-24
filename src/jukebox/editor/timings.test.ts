import { describe, expect, it } from 'vitest';
import { timelineRange } from './timings';

describe('timelineRange', () => {
    it('keeps the whole recording reachable while marks are incomplete', () => {
        // Regression: a start mark alone used to raise the timeline minimum,
        // making it impossible to seek back and correct the start.
        const draft = { youtubeVideoId: 'v', startSec: 600, endSec: null };
        expect(timelineRange(draft, 3000, 'song')).toEqual({ min: 0, max: 3000, isSongRange: false });
    });

    it('limits to the song only when both marks are valid', () => {
        const draft = { youtubeVideoId: 'v', startSec: 600, endSec: 800 };
        expect(timelineRange(draft, 3000, 'song')).toEqual({ min: 600, max: 800, isSongRange: true });
        expect(timelineRange(draft, 3000, 'full').isSongRange).toBe(false);
    });
});
