// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '../data/types';
import { createTimeline } from './timeline';

function song(partial: Partial<Song> & Pick<Song, 'agendaItemId'>): Song {
    return {
        title: `Lied ${partial.agendaItemId}`,
        ccli: null,
        date: '2026-11-15',
        eventId: 1,
        team: [],
        position: 1,
        youtubeVideoId: 'vid',
        startSec: 0,
        endSec: 100,
        gainDb: 0,
        ...partial,
    };
}
// Deliberately out of order by position; plus songs that must not appear on this timeline.
const S2 = song({ agendaItemId: 2, position: 2, startSec: 500, endSec: 1000 });
const S1 = song({ agendaItemId: 1, position: 1, startSec: 0, endSec: 250 });
const UNTIMED = song({ agendaItemId: 3, position: 3, startSec: null, endSec: null });
const OTHER_SERVICE = song({ agendaItemId: 4, eventId: 2, startSec: 0, endSec: 100 });
const OTHER_VIDEO = song({ agendaItemId: 5, position: 4, youtubeVideoId: 'vid2', startSec: 0, endSec: 100 });
const ALL = [S2, S1, UNTIMED, OTHER_SERVICE, OTHER_VIDEO];

let root: HTMLElement;
beforeEach(() => {
    root = document.createElement('section');
    document.body.replaceChildren(root);
});
const segments = () => [...root.querySelectorAll<HTMLButtonElement>('.timeline-segment')];

describe('createTimeline', () => {
    /**
     * Claim: Only timed songs of the same service and video appear, by start time, each
     * positioned and sized proportionally to the video length.
     * Checks: segment labels in order, left/width styles for a 1000 s video, and the range text
     * and duration label.
     */
    it("places the current video's timed songs proportionally", () => {
        createTimeline(root, vi.fn()).render(ALL, S2, 0);
        expect(segments().map((s) => s.getAttribute('aria-label'))).toEqual([
            'Lied 1 · 00:00–04:10',
            'Lied 2 · 08:20–16:40',
        ]);
        expect(segments().map((s) => [s.style.left, s.style.width])).toEqual([
            ['0%', '25%'],
            ['50%', '50%'],
        ]);
        expect(root.querySelector('#timeline-range')!.textContent).toBe('Lied 2 von 2 · 08:20–16:40');
        expect(root.querySelector('#video-duration')!.textContent).toBe('16:40');
        expect(segments()[1].classList.contains('is-current')).toBe(true);
        expect(segments()[1].getAttribute('aria-current')).toBe('true');
    });

    /**
     * Claim: Segments are counted by their place in the video, not by `position`, which only counts
     * within one kind (a mode may show several).
     * Checks: labels and range text for two segments whose positions run against their start times.
     */
    it('orders by start time', () => {
        const later = song({ agendaItemId: 7, position: 1, startSec: 500, endSec: 600 });
        const earlier = song({ agendaItemId: 8, position: 2, startSec: 0, endSec: 100 });
        createTimeline(root, vi.fn()).render([later, earlier], later, 0);
        expect(segments().map((s) => s.getAttribute('aria-label'))).toEqual([
            'Lied 8 · 00:00–01:40',
            'Lied 7 · 08:20–10:00',
        ]);
        expect(root.querySelector('#timeline-range')!.textContent).toBe('Lied 2 von 2 · 08:20–10:00');
    });

    /**
     * Claim: The player's real video duration, when known, scales the segments.
     * Checks: duration label and the second segment's left offset with playerDuration 2000.
     */
    it("uses the player's duration when given", () => {
        createTimeline(root, vi.fn()).render(ALL, S1, 2000);
        expect(root.querySelector('#video-duration')!.textContent).toBe('33:20');
        expect(segments()[1].style.left).toBe('25%');
    });

    /**
     * Claim: Clicking a segment selects its song.
     * Checks: onSelect called with S1 after clicking the first segment.
     */
    it("selects the clicked segment's song", () => {
        const onSelect = vi.fn();
        createTimeline(root, onSelect).render(ALL, S2, 0);
        segments()[0].click();
        expect(onSelect).toHaveBeenCalledExactlyOnceWith(S1);
    });

    /**
     * Claim: Without a current song the timeline is empty, and a current song without marks says
     * "Noch keine Zeitmarke" while the timed songs of its service and video stay visible, none
     * marked current.
     * Checks: segment count and range text in both cases (no song: 0 segments, ""; untimed song:
     * 2 segments, "Noch keine Zeitmarke"), and no .is-current segment for the untimed song.
     */
    it('handles no current song and an untimed current song', () => {
        const timeline = createTimeline(root, vi.fn());
        timeline.render(ALL, S1, 0);
        timeline.render(ALL, null, 0);
        expect(segments()).toHaveLength(0);
        expect(root.querySelector('#timeline-range')!.textContent).toBe('');
        timeline.render(ALL, UNTIMED, 0);
        expect(root.querySelector('#timeline-range')!.textContent).toBe('Noch keine Zeitmarke');
        expect(segments()).toHaveLength(2);
        expect(segments().filter((s) => s.classList.contains('is-current'))).toHaveLength(0);
    });

    /**
     * Claim: Very short songs stay visible with a minimum segment width.
     * Checks: width style "0.35%" for a 1 s song in a 1000 s video.
     */
    it('gives tiny segments a minimum width', () => {
        const tiny = song({ agendaItemId: 9, position: 9, startSec: 999, endSec: 1000 });
        createTimeline(root, vi.fn()).render([tiny], tiny, 1000);
        expect(segments()[0].style.width).toBe('0.35%');
    });
});
