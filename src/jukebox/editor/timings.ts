export interface TimingDraft {
    youtubeVideoId: string;
    startSec: number | null;
    endSec: number | null;
    /** Loudness trim in dB (0 or negative); missing means 0. */
    gainDb?: number;
}

export function isCompleteDraft(
    draft: TimingDraft | null,
): draft is TimingDraft & { startSec: number; endSec: number } {
    return Boolean(draft && draft.startSec !== null && draft.endSec !== null && draft.endSec > draft.startSec);
}

/**
 * Range shown by the custom timeline. Only a complete, valid song range may
 * restrict it; with a single mark the whole recording must stay reachable,
 * otherwise the marks could not be corrected by seeking backwards.
 */
export function timelineRange(
    draft: TimingDraft | null,
    duration: number,
    mode: 'song' | 'full',
): { min: number; max: number; isSongRange: boolean } {
    if (mode === 'song' && isCompleteDraft(draft)) {
        const min = Math.max(0, Math.min(draft.startSec, duration));
        const max = Math.max(min, Math.min(draft.endSec, duration));
        return { min, max, isSongRange: true };
    }
    return { min: 0, max: Math.max(0, duration), isSongRange: false };
}
