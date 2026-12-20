/**
 * Sets the browser tab title. ChurchTools' page title is "<Gemeinde> - <Seite>" and stays
 * "Meine Gemeinde - " (empty page part) for extensions, so we fill in the part after the dash.
 * The extension may run inside ChurchTools' page or in a frame of it (same origin), so the
 * top window's title is set too where allowed.
 */
import { appName, onAppNameChange } from './appName';

const SEPARATOR = ' - ';
let prefix: string | null = null;

function documents(): Document[] {
    const list = [document];
    try {
        if (window.top && window.top !== window && window.top.document) list.push(window.top.document);
    } catch {
        // Another origin: only our own document.
    }
    return list;
}

/** "Gemeinde - Jukebox · Verwaltung" */
export function composeTitle(currentTitle: string, page: string): string {
    const index = currentTitle.indexOf(SEPARATOR);
    const head = index >= 0 ? currentTitle.slice(0, index + SEPARATOR.length) : '';
    return `${head}${page}`;
}

let lastParts: string[] | null = null;

export function setPageTitle(...parts: string[]): void {
    lastParts = parts;
    const page = [appName(), ...parts.filter(Boolean)].join(' · ');
    for (const doc of documents()) {
        // Remember ChurchTools' prefix once, before we change the title.
        prefix ??= composeTitle(doc.title, '');
        doc.title = `${prefix}${page}`;
    }
}

// The name from ChurchTools arrives after the first title was set.
onAppNameChange(() => {
    if (lastParts) setPageTitle(...lastParts);
});
