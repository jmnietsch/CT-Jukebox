import { describe, expect, it } from 'vitest';
import { clampToSegment, hasReachedEnd, isBeforeStart } from './segment';

describe('segment helpers', () => {
    it('clamps positions into the song', () => {
        expect(clampToSegment(5, 10, 20)).toBe(10);
        expect(clampToSegment(15, 10, 20)).toBe(15);
        expect(clampToSegment(99, 10, 20)).toBe(20);
    });

    it('detects the end, so scrubbing past it is stopped', () => {
        expect(hasReachedEnd(19, 20)).toBe(false);
        expect(hasReachedEnd(20, 20)).toBe(true);
        expect(hasReachedEnd(400, 20)).toBe(true);
    });

    it('detects positions before the start', () => {
        expect(isBeforeStart(8, 10)).toBe(true);
        expect(isBeforeStart(9.5, 10)).toBe(false);
    });
});
