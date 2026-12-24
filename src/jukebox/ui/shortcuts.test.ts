import { describe, expect, it } from 'vitest';
import { shortcutFor } from './shortcuts';

describe('shortcutFor', () => {
    it('maps the documented keys', () => {
        expect(shortcutFor({ key: ' ' })).toBe('toggle-play');
        expect(shortcutFor({ key: 'ArrowLeft' })).toBe('seek-back');
        expect(shortcutFor({ key: 'ArrowRight' })).toBe('seek-forward');
        expect(shortcutFor({ key: 'n' })).toBe('next');
        expect(shortcutFor({ key: 'P' })).toBe('previous');
        expect(shortcutFor({ key: 'm' })).toBe('toggle-mute');
        expect(shortcutFor({ key: '/' })).toBe('focus-search');
    });

    it('ignores unknown keys', () => {
        expect(shortcutFor({ key: 'x' })).toBeNull();
        expect(shortcutFor({ key: 'Enter' })).toBeNull();
    });

    it('ignores keys with modifiers', () => {
        expect(shortcutFor({ key: 'n', ctrlKey: true })).toBeNull();
        expect(shortcutFor({ key: 'm', metaKey: true })).toBeNull();
        expect(shortcutFor({ key: 'p', altKey: true })).toBeNull();
    });

    it('leaves typing and native widgets alone', () => {
        expect(shortcutFor({ key: 'n', targetTag: 'INPUT' })).toBeNull();
        expect(shortcutFor({ key: 'ArrowLeft', targetTag: 'INPUT' })).toBeNull();
        expect(shortcutFor({ key: 'm', targetTag: 'TEXTAREA' })).toBeNull();
        expect(shortcutFor({ key: 'ArrowRight', targetTag: 'SELECT' })).toBeNull();
        expect(shortcutFor({ key: 'n', targetEditable: true })).toBeNull();
    });

    it('lets space activate focused buttons and links', () => {
        expect(shortcutFor({ key: ' ', targetTag: 'BUTTON' })).toBeNull();
        expect(shortcutFor({ key: ' ', targetTag: 'A' })).toBeNull();
        expect(shortcutFor({ key: 'n', targetTag: 'BUTTON' })).toBe('next');
    });
});
