import { describe, expect, it } from 'vitest';
import { composeTitle } from './pageTitle';

describe('composeTitle', () => {
    it('keeps the ChurchTools prefix and fills the page part', () => {
        expect(composeTitle('Meine Gemeinde - ', 'Lobpreis-Jukebox')).toBe('Meine Gemeinde - Lobpreis-Jukebox');
        expect(composeTitle('Meine Gemeinde - Events', 'X')).toBe('Meine Gemeinde - X');
        expect(composeTitle('Lobpreis-Jukebox', 'X')).toBe('X');
    });
});
