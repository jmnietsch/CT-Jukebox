// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachShortcuts } from './shortcuts';

// attachShortcuts adds a window listener per call; remove them after each test.
const added: Array<[string, EventListenerOrEventListenerObject]> = [];
const originalAdd = window.addEventListener.bind(window);
beforeEach(() => {
    document.body.innerHTML = `<input id="field" /><button id="btn">b</button><div id="plain"></div>`;
    vi.spyOn(window, 'addEventListener').mockImplementation(((
        type: string,
        listener: EventListenerOrEventListenerObject,
    ) => {
        added.push([type, listener]);
        originalAdd(type, listener);
    }) as typeof window.addEventListener);
});
afterEach(() => {
    for (const [type, listener] of added) window.removeEventListener(type, listener);
    added.length = 0;
    vi.restoreAllMocks();
});

function press(key: string, target: EventTarget, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
}

describe('attachShortcuts', () => {
    /**
     * Claim: A shortcut key on the page triggers its action and the browser default (e.g. page
     * scroll on space) is suppressed.
     * Checks: handler calls for space and "N" on a plain element, and defaultPrevented of the event.
     */
    it('maps keys to actions and prevents the default', () => {
        const handler = vi.fn();
        attachShortcuts(handler);
        const space = press(' ', document.getElementById('plain')!);
        press('N', document.getElementById('plain')!);
        expect(handler.mock.calls).toEqual([['toggle-play'], ['next']]);
        expect(space.defaultPrevented).toBe(true);
    });

    /**
     * Claim: Keys typed in a text field, space on a focused button, modified keys and unknown keys
     * keep their normal behaviour.
     * Checks: no handler call and defaultPrevented false in each case.
     */
    it('leaves typing, buttons, modifiers and other keys alone', () => {
        const handler = vi.fn();
        attachShortcuts(handler);
        const events = [
            press('n', document.getElementById('field')!),
            press(' ', document.getElementById('btn')!),
            press('n', document.getElementById('plain')!, { ctrlKey: true }),
            press('x', document.getElementById('plain')!),
        ];
        expect(handler).not.toHaveBeenCalled();
        expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false, false]);
    });

    /**
     * Claim: A key press already handled by another component (default prevented) is ignored.
     * Checks: no handler call when an earlier listener called preventDefault.
     */
    it('ignores events whose default was already prevented', () => {
        const handler = vi.fn();
        const plain = document.getElementById('plain')!;
        plain.addEventListener('keydown', (event) => event.preventDefault());
        attachShortcuts(handler);
        press('m', plain);
        expect(handler).not.toHaveBeenCalled();
    });
});
