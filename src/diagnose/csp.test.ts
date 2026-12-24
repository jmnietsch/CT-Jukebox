import { describe, expect, it } from 'vitest';
import { effectiveSources, embedVerdict, parseCsp, predictAllowed, toViolationRecord } from './csp';

const SELF = 'https://gemeinde.church.tools';

describe('parseCsp', () => {
    it('splits directives and lowercases names', () => {
        const [p] = parseCsp("Default-Src 'self'; frame-src https://www.youtube.com");
        expect(p.get('default-src')).toEqual(["'self'"]);
        expect(p.get('frame-src')).toEqual(['https://www.youtube.com']);
    });

    it('handles several comma-joined policies', () => {
        expect(parseCsp("default-src 'self', script-src 'none'")).toHaveLength(2);
    });

    it('keeps the first occurrence of a duplicate directive', () => {
        const [p] = parseCsp('script-src a.com; script-src b.com');
        expect(p.get('script-src')).toEqual(['a.com']);
    });
});

describe('effectiveSources', () => {
    it('falls back from frame-src to child-src to default-src', () => {
        const [p] = parseCsp("default-src 'self'");
        expect(effectiveSources(p, 'frame-src')).toEqual(["'self'"]);
        const [q] = parseCsp("default-src 'self'; child-src *.youtube.com");
        expect(effectiveSources(q, 'frame-src')).toEqual(['*.youtube.com']);
    });

    it('returns null when nothing restricts the directive', () => {
        const [p] = parseCsp("img-src 'self'");
        expect(effectiveSources(p, 'script-src')).toBeNull();
    });
});

describe('predictAllowed', () => {
    it("blocks YouTube under default-src 'self'", () => {
        const [p] = parseCsp("default-src 'self'");
        expect(predictAllowed(p, 'frame-src', 'https://www.youtube.com/embed/x', SELF)).toBe(false);
        expect(predictAllowed(p, 'script-src', `${SELF}/x.js`, SELF)).toBe(true);
    });

    it('allows wildcard hosts and bare schemes', () => {
        const [p] = parseCsp('frame-src *.youtube.com; script-src https:');
        expect(predictAllowed(p, 'frame-src', 'https://www.youtube.com/embed/x', SELF)).toBe(true);
        expect(predictAllowed(p, 'frame-src', 'https://www.youtube-nocookie.com/embed/x', SELF)).toBe(false);
        expect(predictAllowed(p, 'script-src', 'https://www.youtube.com/iframe_api', SELF)).toBe(true);
    });

    it("treats 'none' as block", () => {
        const [p] = parseCsp("frame-src 'none'");
        expect(predictAllowed(p, 'frame-src', 'https://www.youtube.com/', SELF)).toBe(false);
    });
});

describe('toViolationRecord', () => {
    it('prefers effectiveDirective and formats the source', () => {
        const r = toViolationRecord(
            {
                effectiveDirective: 'frame-src',
                violatedDirective: 'default-src',
                blockedURI: 'https://www.youtube.com',
                sourceFile: 'https://x/app.js',
                lineNumber: 12,
            },
            'event',
            new Date('2026-11-25T10:11:12Z'),
        );
        expect(r).toMatchObject({
            time: '10:11:12',
            directive: 'frame-src',
            source: 'https://x/app.js:12',
            disposition: 'enforce',
        });
    });
});

describe('embedVerdict', () => {
    const base = { apiReady: false, apiPlayed: false, apiErrorCode: null, plainIframeLoaded: false, violations: [] };
    const v = (directive: string) =>
        toViolationRecord({ effectiveDirective: directive, blockedURI: 'https://www.youtube.com' }, 'event');

    it('detects a frame-src block', () => {
        expect(embedVerdict({ ...base, violations: [v('frame-src')] })).toBe('frame-blocked');
    });
    it('detects a script-src block', () => {
        expect(embedVerdict({ ...base, violations: [v('script-src-elem')] })).toBe('script-blocked');
    });
    it('reports ok when the API played', () => {
        expect(embedVerdict({ ...base, apiReady: true, apiPlayed: true })).toBe('ok');
    });
    it('reports a YouTube error code', () => {
        expect(embedVerdict({ ...base, apiReady: true, apiErrorCode: 150 })).toBe('youtube-error');
    });
});
