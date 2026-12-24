import { describe, expect, it } from 'vitest';
import { audioMarksFor, parseSegmentsFile } from './segmentsFile';

const file = {
    format: 'lobpreis-jukebox-segments',
    version: 1,
    createdAt: '2026-12-19T20:00:00+00:00',
    youtubeVideoId: 'testVideo04',
    event: { source: 'churchtools', eventId: 2, startDate: '2026-10-11T08:00:00Z', name: 'Gottesdienst' },
    suggestions: [
        {
            key: '17',
            agendaItemId: 17,
            kind: 'song',
            startSec: 1253.04,
            endSec: 1508,
            gainDb: -7.2,
            confidence: 'high',
        },
        { key: '20', agendaItemId: 20, kind: 'song', startSec: 1600, endSec: 1500, gainDb: 0, confidence: 'high' },
        { key: '30', agendaItemId: 30, kind: 'sermon', startSec: 2000, endSec: 3800, gainDb: 0, confidence: 'x' },
        { key: 'music1', kind: 'music', startSec: 1, endSec: 100, gainDb: 0, confidence: 'low' },
    ],
};

describe('segment finder file', () => {
    it('keeps valid agenda marks, rounds them and drops broken or unkeyed ones', () => {
        const parsed = parseSegmentsFile(file, 2, 'testVideo04');
        expect(Object.keys(parsed.items)).toEqual(['17', '30']);
        expect(parsed.items['17']).toEqual({
            kind: 'song',
            startSec: 1253,
            endSec: 1508,
            gainDb: -7,
            confidence: 'high',
        });
        expect(parsed.items['30'].confidence).toBe('low');
    });

    it('reads the current format name and the one from before the generic name', () => {
        expect(Object.keys(parseSegmentsFile({ ...file, format: 'jukebox-segments' }, 2, 'testVideo04').items)).toEqual(
            ['17', '30'],
        );
        expect(Object.keys(parseSegmentsFile(file, 2, 'testVideo04').items)).toEqual(['17', '30']);
    });

    it('refuses files of another video, another event or another format', () => {
        expect(() => parseSegmentsFile(file, 2, 'otherVideo1')).toThrow(/Video testVideo04/);
        expect(() => parseSegmentsFile(file, 3, 'testVideo04')).toThrow(/Gottesdienst 2/);
        expect(() => parseSegmentsFile(file, 2, null)).toThrow(/Aufnahme/);
        expect(() => parseSegmentsFile({ format: 'lobpreis-jukebox-backup' }, 2, 'testVideo04')).toThrow(
            /segments\.json/,
        );
    });

    it('accepts prototype-agenda files for any event (no ChurchTools event in them)', () => {
        const prototype = { ...file, event: { source: 'prototype', eventId: 1575 } };
        expect(Object.keys(parseSegmentsFile(prototype, 2, 'testVideo04').items)).toEqual(['17', '30']);
    });

    it('picks the marks for the wanted keys', () => {
        const parsed = parseSegmentsFile(file, 2, 'testVideo04');
        expect([...audioMarksFor(parsed, ['17', '99']).keys()]).toEqual(['17']);
        expect(audioMarksFor(null, ['17']).size).toBe(0);
    });
});
