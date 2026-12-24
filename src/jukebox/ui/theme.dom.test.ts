// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initThemeToggle } from './theme';

let button: HTMLButtonElement;
beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    button = document.createElement('button');
    document.body.replaceChildren(button);
});
afterEach(() => vi.restoreAllMocks());

describe('initThemeToggle', () => {
    /**
     * Claim: Without a stored choice the dark theme is applied.
     * Checks: <html data-theme> and the button's aria-label/title.
     */
    it('defaults to dark', () => {
        initThemeToggle(button);
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(button.getAttribute('aria-label')).toBe('Darstellung: Dunkel');
        expect(button.title).toBe('Darstellung: Dunkel');
    });

    /**
     * Claim: An invalid stored value falls back to the default instead of being applied.
     * Checks: data-theme "dark" with localStorage theme "blue".
     */
    it('ignores an invalid stored value', () => {
        localStorage.setItem('theme', 'blue');
        initThemeToggle(button);
        expect(document.documentElement.dataset.theme).toBe('dark');
    });

    /**
     * Claim: Clicking cycles Dunkel -> System -> Hell and stores each choice; "System" removes the
     * explicit theme so the OS preference applies.
     * Checks: data-theme presence/value and localStorage after each click.
     */
    it('cycles and stores the choice', () => {
        initThemeToggle(button);
        button.click();
        expect('theme' in document.documentElement.dataset).toBe(false);
        expect(localStorage.getItem('theme')).toBe('system');
        button.click();
        expect(document.documentElement.dataset.theme).toBe('light');
        expect(localStorage.getItem('theme')).toBe('light');
    });

    /**
     * Claim: If storage is unavailable the toggle still works for the session.
     * Checks: with getItem/setItem throwing, init applies dark and a click switches to system
     * without an exception.
     */
    it('works when storage throws', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        initThemeToggle(button);
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(() => button.click()).not.toThrow();
        expect(button.getAttribute('aria-label')).toBe('Darstellung: System');
    });
});
