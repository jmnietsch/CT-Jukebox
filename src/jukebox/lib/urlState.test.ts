import { describe, expect, it } from 'vitest';
import { DEFAULT_URL_STATE, parseUrlState, serializeUrlState } from './urlState';

describe('URL state', () => {
    /**
     * Claim: Mode, song and filters survive the way through the link.
     * Checks: a state with every field set equals itself after serializing and parsing.
     */
    it('round-trips current mode, song and filters through the hash', () => {
        const state = {
            mode: 'sermons',
            song: 555,
            date: '2026-11-22',
            team: 'Anna',
            query: 'Way Maker',
            title: 'Way Maker',
        };
        const hash = serializeUrlState(state);
        expect(hash).toContain('song=555');
        expect(parseUrlState(hash)).toEqual(state);
    });

    it('ignores invalid song IDs and restores default filters', () => {
        expect(parseUrlState('#song=1.5&date=&team=')).toEqual(DEFAULT_URL_STATE);
        expect(parseUrlState('#song=0')).toEqual(DEFAULT_URL_STATE);
    });

    it('accepts the negative ids of hand-added segments', () => {
        expect(parseUrlState('#song=-146002').song).toBe(-146002);
        expect(serializeUrlState(DEFAULT_URL_STATE)).toBe('');
    });
});
