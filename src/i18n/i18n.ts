import { EN } from './en';

/**
 * Translations. The German text is the key ("gettext style"): German needs no catalogue, a
 * missing English entry shows the German text instead of a blank, and the code stays
 * readable. Placeholders are `{name}`, filled from `params`.
 *
 * The language is chosen once at start (main.ts, chooseLanguage) before any page is drawn.
 */
export const LANGUAGES = ['de', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

const CATALOGUES: Record<Language, Readonly<Record<string, string>> | null> = { de: null, en: EN };

let current: Language = 'de';

export function language(): Language {
    return current;
}

export function setLanguage(next: Language): void {
    current = next;
    if (typeof document !== 'undefined') document.documentElement.lang = next;
}

export function t(text: string, params?: Readonly<Record<string, string | number>>): string {
    const template = CATALOGUES[current]?.[text.normalize('NFC')] ?? text;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in params ? String(params[key]) : match));
}

/** BCP 47 locale for dates and numbers. */
export function locale(): string {
    return current === 'en' ? 'en-GB' : 'de-DE';
}

/** "Lieder und Predigten" / "Songs and Sermons" */
export function joinList(items: readonly string[]): string {
    return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(items);
}

/**
 * Picks the language from the signals in order of trust (ChurchTools' user setting, the
 * ChurchTools page's language, the browser). The first supported one wins. If there are
 * signals but none is supported, English; with no signal at all, German (the default of
 * most ChurchTools installations).
 */
export function chooseLanguage(signals: ReadonlyArray<string | null | undefined>): Language {
    const present = signals
        .map((signal) => signal?.trim().toLowerCase())
        .filter((signal): signal is string => !!signal);
    for (const signal of present) {
        const base = signal.split(/[-_]/)[0];
        if ((LANGUAGES as readonly string[]).includes(base)) return base as Language;
    }
    return present.length > 0 ? 'en' : 'de';
}
