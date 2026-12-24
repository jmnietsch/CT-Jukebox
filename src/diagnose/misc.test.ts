import { describe, expect, it } from 'vitest';
import { defaultCounter, incrementCounter, parseCounter } from './counter';
import { describeError } from './errors';
import { permissionsPolicyFor, summarizeHeaders } from './headers';
import { embedUrl, errorName, stateName } from './youtubeStates';

describe('counter', () => {
    it('parses a stored counter', () => {
        const raw = JSON.stringify({ kind: 'spike-counter', counter: 4, updatedBy: 'A', updatedAt: 'x' });
        expect(parseCounter(raw)?.counter).toBe(4);
    });
    it('rejects junk and foreign values', () => {
        expect(parseCounter('nope')).toBeNull();
        expect(parseCounter(null)).toBeNull();
        expect(parseCounter('{"kind":"other"}')).toBeNull();
    });
    it('repairs a bad counter field', () => {
        expect(parseCounter('{"kind":"spike-counter","counter":"7"}')?.counter).toBe(0);
    });
    it('increments without metadata field names', () => {
        const next = incrementCounter(defaultCounter(), 'Test', new Date('2026-01-01T00:00:00Z'));
        expect(next).toEqual({
            kind: 'spike-counter',
            counter: 1,
            updatedBy: 'Test',
            updatedAt: '2026-01-01T00:00:00.000Z',
        });
        expect(next).not.toHaveProperty('id');
        expect(next).not.toHaveProperty('dataCategoryId');
    });
});

describe('describeError', () => {
    it('reads axios-like errors', () => {
        const info = describeError({ response: { status: 403, data: { message: 'Forbidden' } }, message: 'x' });
        expect(info).toEqual({ status: 403, message: 'Forbidden', hint: 'Angemeldet, aber keine Berechtigung.' });
    });
    it('handles network errors without a response', () => {
        expect(describeError(new Error('Network Error')).status).toBeNull();
    });
    it('handles non-objects', () => {
        expect(describeError('boom').message).toBe('boom');
    });
});

describe('headers', () => {
    it('lists interesting headers, null when absent', () => {
        const h = new Headers({ 'X-Frame-Options': 'SAMEORIGIN' });
        const rows = summarizeHeaders(h);
        expect(rows.find((r) => r.name === 'x-frame-options')?.value).toBe('SAMEORIGIN');
        expect(rows.find((r) => r.name === 'content-security-policy')?.value).toBeNull();
    });
    it('extracts one feature from Permissions-Policy', () => {
        expect(permissionsPolicyFor('camera=(), autoplay=(self "https://www.youtube.com")', 'autoplay')).toBe(
            '(self "https://www.youtube.com")',
        );
        expect(permissionsPolicyFor('camera=()', 'autoplay')).toBeNull();
        expect(permissionsPolicyFor(null, 'autoplay')).toBeNull();
    });
});

describe('youtube', () => {
    it('names states and errors', () => {
        expect(stateName(1)).toBe('playing');
        expect(stateName(9)).toBe('state 9');
        expect(errorName(150)).toMatch(/Einbetten/);
    });
    /**
     * Claim: The plain embeds start and end at the test segment's marks, in whole seconds.
     * Checks: host, path, start, end and origin of the URL for a segment with decimal marks.
     */
    it('builds embed URLs with the test segment', () => {
        const segment = { title: 'Lied', videoId: 'testVideo01', startSeconds: 100.5, endSeconds: 160.2 };
        const url = new URL(embedUrl('www.youtube-nocookie.com', 'https://x.church.tools', segment));
        expect(url.hostname).toBe('www.youtube-nocookie.com');
        expect(url.pathname).toBe('/embed/testVideo01');
        expect(url.searchParams.get('start')).toBe('100');
        expect(url.searchParams.get('end')).toBe('161');
        expect(url.searchParams.get('origin')).toBe('https://x.church.tools');
    });
});
