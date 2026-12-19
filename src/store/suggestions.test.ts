import { describe, expect, it } from 'vitest';
import { audioMarksFor, parseSuggestion } from './suggestions';

const stored = {
    version: 1,
    eventId: 2,
    youtubeVideoId: 'testVideo04',
    createdAt: '2026-12-19T20:00:00+00:00',
    source: 'segment-finder',
    items: {
        '17': { kind: 'song', startSec: 1253.04, endSec: 1508, gainDb: -7.2, confidence: 'high' },
        '20': { kind: 'song', startSec: 1600, endSec: 1500, gainDb: 0, confidence: 'high' },
        '30': { kind: 'sermon', startSec: 2000, endSec: 3800, gainDb: 0, confidence: 'whatever' },
    },
};

describe('segment finder suggestions', () => {
    it('keeps valid marks, rounds them and drops broken ones', () => {
        const entry = parseSuggestion(stored)!;
        expect(Object.keys(entry.items)).toEqual(['17', '30']);
        expect(entry.items['17']).toEqual({ kind: 'song', startSec: 1253, endSec: 1508, gainDb: -7, confidence: 'high' });
        expect(entry.items['30'].confidence).toBe('low');
    });

    it('rejects values that are not suggestions', () => {
        expect(parseSuggestion({ version: 2, eventId: 2 })).toBeNull();
        expect(parseSuggestion('x')).toBeNull();
    });

    it('applies only to the video the editor shows and to wanted keys', () => {
        const entry = parseSuggestion(stored);
        expect([...audioMarksFor(entry, ['17', '99'], 'testVideo04').keys()]).toEqual(['17']);
        expect(audioMarksFor(entry, ['17'], 'otherVideo1').size).toBe(0);
        expect(audioMarksFor(null, ['17'], 'testVideo04').size).toBe(0);
    });
});
