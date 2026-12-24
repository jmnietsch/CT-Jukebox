import { icon, type IconName } from './icons';
import { t } from '../../i18n/i18n';

export type ThemeChoice = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'theme';
/** Used until the visitor picks something. Keep in sync with the inline script in the HTML heads. */
export const DEFAULT_THEME: ThemeChoice = 'dark';
const ORDER: ThemeChoice[] = ['system', 'light', 'dark'];
const LABELS: Record<ThemeChoice, string> = {
    system: 'Darstellung: System',
    light: 'Darstellung: Hell',
    dark: 'Darstellung: Dunkel',
    // Translated when shown (t below), so the language chosen at start applies.
};
const ICONS: Record<ThemeChoice, IconName> = { system: 'auto', light: 'sun', dark: 'moon' };

export function isThemeChoice(value: unknown): value is ThemeChoice {
    return value === 'system' || value === 'light' || value === 'dark';
}

export function nextTheme(current: ThemeChoice): ThemeChoice {
    return ORDER[(ORDER.indexOf(current) + 1) % ORDER.length];
}

function readStoredTheme(): ThemeChoice {
    try {
        const value = localStorage.getItem(STORAGE_KEY);
        return isThemeChoice(value) ? value : DEFAULT_THEME;
    } catch {
        return DEFAULT_THEME;
    }
}

function applyTheme(choice: ThemeChoice): void {
    if (choice === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
}

/** Applies the stored theme and wires a cycling button (System -> Hell -> Dunkel). */
export function initThemeToggle(button: HTMLButtonElement): void {
    let choice = readStoredTheme();

    const render = (): void => {
        applyTheme(choice);
        button.innerHTML = icon(ICONS[choice]);
        button.setAttribute('aria-label', t(LABELS[choice]));
        button.title = t(LABELS[choice]);
    };

    button.addEventListener('click', () => {
        choice = nextTheme(choice);
        try {
            localStorage.setItem(STORAGE_KEY, choice);
        } catch {
            // Storage unavailable: the choice still applies for this session.
        }
        render();
    });
    render();
}
