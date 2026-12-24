import { afterEach, describe, expect, it } from 'vitest';
import { SEGMENT_KINDS } from './catalog/types';
import { EN } from './i18n/en';
import { setLanguage } from './i18n/i18n';
import { jukeboxMode, MODE_IDS, modeOffer, storedOffer } from './modes';

afterEach(() => setLanguage('de'));

describe('modes', () => {
    /**
     * Claim: Every mode is complete: known segment kinds, and an English text for each wording
     * (t() gets these texts from the table, so the literal check in i18n.test.ts can't see them).
     * Checks: kinds against SEGMENT_KINDS, all texts against EN; runs for every mode in the list.
     */
    it.each(MODE_IDS)('%s has known kinds and English texts', (id) => {
        const { id: _id, kinds, ...words } = jukeboxMode(id);
        expect(kinds.length).toBeGreaterThan(0);
        for (const kind of kinds) expect(SEGMENT_KINDS).toContain(kind);
        expect(Object.values(words).filter((text) => !(text in EN))).toEqual([]);
    });

    /**
     * Claim: A mode's texts follow the language, its id and kinds don't.
     * Checks: the sermon mode in English.
     */
    it('translates the wording', () => {
        setLanguage('en');
        expect(jukeboxMode('sermons')).toMatchObject({
            id: 'sermons',
            kinds: ['sermon'],
            many: 'Sermons',
            next: 'Next sermon',
        });
    });
});

describe('modeOffer', () => {
    /**
     * Claim: Data from 1.0.0 (only `focus`, or nothing) gives that one mode, else the build's default.
     * Checks: offers for a focus, for empty data and for null.
     */
    it('reads 1.0.0 data as a single mode', () => {
        expect(modeOffer({ focus: 'sermons' }, 'songs')).toEqual({ modes: ['sermons'], start: 'sermons' });
        expect(modeOffer({}, 'songs')).toEqual({ modes: ['songs'], start: 'songs' });
        expect(modeOffer(null, 'sermons')).toEqual({ modes: ['sermons'], start: 'sermons' });
    });

    /**
     * Claim: Unknown modes are ignored and the start mode is always one of the enabled ones.
     * Checks: a list with an unknown id, a start mode that is not enabled, and only unknown ids.
     */
    it('repairs what does not fit', () => {
        expect(modeOffer({ focus: 'sermons', modes: ['podcasts', 'sermons', 'songs'] }, 'songs')).toEqual({
            modes: ['songs', 'sermons'],
            start: 'sermons',
        });
        expect(modeOffer({ focus: 'songs', modes: ['sermons'] }, 'songs')).toEqual({
            modes: ['sermons'],
            start: 'sermons',
        });
        expect(modeOffer({ focus: 'podcasts', modes: ['podcasts'] }, 'songs')).toEqual({
            modes: ['songs'],
            start: 'songs',
        });
    });

    /**
     * Claim: A single mode is stored as in 1.0.0; several add the list.
     * Checks: storedOffer for one and for two modes.
     */
    it('stores a list only when there is a choice', () => {
        expect(storedOffer({ modes: ['sermons'], start: 'sermons' })).toEqual({ focus: 'sermons' });
        expect(storedOffer({ modes: ['songs', 'sermons'], start: 'sermons' })).toEqual({
            focus: 'sermons',
            modes: ['songs', 'sermons'],
        });
    });
});
