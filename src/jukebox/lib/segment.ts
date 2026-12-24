/** Keeps a playback position inside a song segment. */
export function clampToSegment(time: number, startSec: number, endSec: number): number {
    return Math.min(endSec, Math.max(startSec, time));
}

/** True once playback has reached (or passed) the end of the segment. */
export function hasReachedEnd(time: number, endSec: number): boolean {
    return time >= endSec - 0.05;
}

/** True if the position lies before the segment start (e.g. after an external seek). */
export function isBeforeStart(time: number, startSec: number): boolean {
    return time < startSec - 1;
}
