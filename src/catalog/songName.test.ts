import { describe, expect, it } from 'vitest';
import { looksLikeSongTitle, stripSongLabel } from './songName';

describe('song-like text items', () => {
    /**
     * Claim: Only the "Lied" label marks a text item as a song; no songbook naming is built in.
     * Checks: true for "Lied: …", false for a numbered songbook title, "Predigt" and a longer word starting with "Lied".
     */
    it('recognises song lines of older agendas by their label', () => {
        expect(looksLikeSongTitle('Lied: Way Maker')).toBe(true);
        expect(looksLikeSongTitle('FJ5, 126 - Ich folge dir')).toBe(false);
        expect(looksLikeSongTitle('Predigt')).toBe(false);
        expect(looksLikeSongTitle('Liedersingen mit Kindern')).toBe(false);
    });

    it('strips the "Lied:" label', () => {
        expect(stripSongLabel('Lied: Way Maker')).toBe('Way Maker');
        expect(stripSongLabel('Way Maker')).toBe('Way Maker');
    });
});
