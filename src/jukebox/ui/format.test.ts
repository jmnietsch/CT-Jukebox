import { describe, expect, it } from 'vitest';
import { displayName, teamText } from './format';

describe('displayName', () => {
    /** Claim: titles are shown exactly as stored in ChurchTools. */
    it('shows the stored name unchanged', () => {
        expect(displayName('FJ1, 039 - Bald schon kann es sein')).toBe('FJ1, 039 - Bald schon kann es sein');
        expect(displayName(' Way Maker ')).toBe('Way Maker');
    });
});

describe('teamText', () => {
    it('joins names and hides an empty team', () => {
        expect(teamText(['David', 'Jonas'])).toBe('David, Jonas');
        expect(teamText([])).toBeNull();
    });
});
