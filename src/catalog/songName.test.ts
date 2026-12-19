import { describe, expect, it } from 'vitest';
import { looksLikeSongTitle, parseSongName, stripSongLabel } from './songName';

describe('parseSongName', () => {
    it('reads book, number and title from the database convention', () => {
        expect(parseSongName('FJ5, 126 - Ich folge dir')).toEqual({
            book: 'FJ5',
            number: '126',
            language: null,
            title: 'Ich folge dir',
        });
        expect(parseSongName('FJ1, 037 - Awesome God').number).toBe('37');
    });

    it('keeps variant letters and language markers', () => {
        expect(parseSongName('FJ5, 38b - Komm heute zum Vater')).toMatchObject({ number: '38b' });
        expect(parseSongName('FJ4, 018 (en) - Lead Me To The Cross')).toMatchObject({
            book: 'FJ4',
            number: '18',
            language: 'en',
            title: 'Lead Me To The Cross',
        });
    });

    it('handles a decomposed ü in Grün', () => {
        expect(parseSongName('Grün, 048 - Lobe den Herren').book).toBe('Grün');
    });

    it('leaves names without prefix alone', () => {
        expect(parseSongName('Way Maker')).toEqual({ book: null, number: null, language: null, title: 'Way Maker' });
        expect(parseSongName('FJ5 Sammlung').book).toBeNull();
    });
});

describe('song-like text items', () => {
    it('recognises song lines of older agendas', () => {
        expect(looksLikeSongTitle('Lied: Way Maker')).toBe(true);
        expect(looksLikeSongTitle('FJ5, 126 - Ich folge dir')).toBe(true);
        expect(looksLikeSongTitle('Predigt')).toBe(false);
        expect(looksLikeSongTitle('Liedersingen mit Kindern')).toBe(false);
    });

    it('strips the "Lied:" label', () => {
        expect(stripSongLabel('Lied: Way Maker')).toBe('Way Maker');
        expect(stripSongLabel('Way Maker')).toBe('Way Maker');
    });
});
