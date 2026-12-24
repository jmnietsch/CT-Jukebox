export type ShortcutAction =
    'toggle-play' | 'seek-back' | 'seek-forward' | 'next' | 'previous' | 'toggle-mute' | 'focus-search';

export interface KeyInfo {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    /** Tag name of the focused element, upper case (e.g. "INPUT"). */
    targetTag?: string;
    targetEditable?: boolean;
}

export const SEEK_STEP_SECONDS = 5;

const KEY_ACTIONS: Record<string, ShortcutAction> = {
    ' ': 'toggle-play',
    ArrowLeft: 'seek-back',
    ArrowRight: 'seek-forward',
    n: 'next',
    p: 'previous',
    m: 'toggle-mute',
    '/': 'focus-search',
};

/** Maps a key press to an action, or null if the key must keep its normal behaviour. */
export function shortcutFor(info: KeyInfo): ShortcutAction | null {
    if (info.ctrlKey || info.metaKey || info.altKey) return null;
    const tag = info.targetTag ?? '';
    // Typing and native widgets (sliders, dropdowns) keep their own key handling.
    if (info.targetEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null;
    // Space activates a focused button or link; it must not also toggle playback.
    if (info.key === ' ' && (tag === 'BUTTON' || tag === 'A')) return null;
    const key = info.key.length === 1 ? info.key.toLowerCase() : info.key;
    return KEY_ACTIONS[key] ?? null;
}

export function attachShortcuts(handler: (action: ShortcutAction) => void): void {
    window.addEventListener('keydown', (event) => {
        if (event.defaultPrevented) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        const action = shortcutFor({
            key: event.key,
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            altKey: event.altKey,
            targetTag: target?.tagName,
            targetEditable: target?.isContentEditable,
        });
        if (!action) return;
        event.preventDefault();
        handler(action);
    });
}
