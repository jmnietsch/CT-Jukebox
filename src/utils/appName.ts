/**
 * The extension's display name. The build sets a default (extension.config.json, VITE_APP_NAME);
 * in ChurchTools the name the admin gave the extension (the one in the top menu) wins, as soon
 * as the key-value store has been opened and the module is known.
 *
 * Elements with `data-app-name` show the name and follow it when it changes.
 */
const FALLBACK = 'Jukebox';
let current: string = (import.meta.env.VITE_APP_NAME || FALLBACK).trim() || FALLBACK;
const listeners = new Set<(name: string) => void>();

export function appName(): string {
    return current;
}

/** Takes over the name from ChurchTools; empty names keep the current one. */
export function setAppName(name: string | null | undefined): void {
    const next = name?.trim();
    if (!next || next === current) return;
    current = next;
    if (typeof document !== 'undefined') {
        for (const element of document.querySelectorAll<HTMLElement>('[data-app-name]')) element.textContent = next;
        for (const element of document.querySelectorAll<HTMLElement>('[data-app-name-label]')) {
            element.setAttribute('aria-label', `${next} ${element.dataset.appNameLabel}`);
        }
    }
    for (const listener of listeners) listener(next);
}

export function onAppNameChange(listener: (name: string) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
