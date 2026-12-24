import { describe, expect, it } from 'vitest';
import { isThemeChoice, nextTheme } from './theme';

describe('theme', () => {
    it('cycles system -> light -> dark -> system', () => {
        expect(nextTheme('system')).toBe('light');
        expect(nextTheme('light')).toBe('dark');
        expect(nextTheme('dark')).toBe('system');
    });

    it('validates stored values', () => {
        expect(isThemeChoice('dark')).toBe(true);
        expect(isThemeChoice('blue')).toBe(false);
        expect(isThemeChoice(null)).toBe(false);
    });
});
