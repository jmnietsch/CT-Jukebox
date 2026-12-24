import { describe, expect, it } from 'vitest';
import { effectiveVolume, formatGainDb, gainToFactor, normalizeGainDb } from './gain';

describe('normalizeGainDb', () => {
    it('only allows attenuation, rounded to half a dB', () => {
        expect(normalizeGainDb(-6.3)).toBe(-6.5);
        expect(normalizeGainDb(3)).toBe(0);
        expect(normalizeGainDb(-80)).toBe(-20);
    });

    it('treats anything that is not a finite number as no trim', () => {
        expect(normalizeGainDb(undefined)).toBe(0);
        expect(normalizeGainDb(Number.NaN)).toBe(0);
        expect(normalizeGainDb('-3')).toBe(0);
        expect(Object.is(normalizeGainDb(-0.1), 0)).toBe(true);
    });
});

describe('effectiveVolume', () => {
    it('leaves the volume alone without a trim', () => {
        expect(effectiveVolume(80, 0)).toBe(80);
    });

    it("scales the listener's volume by the trim", () => {
        expect(gainToFactor(-6)).toBeCloseTo(0.501, 3);
        expect(effectiveVolume(100, -6)).toBe(50);
        expect(effectiveVolume(50, -6)).toBe(25);
    });

    it('keeps silence silent but never rounds a quiet volume down to 0', () => {
        expect(effectiveVolume(0, -6)).toBe(0);
        expect(effectiveVolume(1, -20)).toBe(1);
    });
});

describe('formatGainDb', () => {
    it('shows a German decimal comma and a real minus sign', () => {
        expect(formatGainDb(0)).toBe('0 dB');
        expect(formatGainDb(-6.5)).toBe('−6,5 dB');
        expect(formatGainDb(-10)).toBe('−10,0 dB');
    });
});
