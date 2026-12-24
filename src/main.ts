import { churchtoolsClient } from '@churchtools/churchtools-client';
import type { CtApi } from './catalog/ctSource';
import { catalogToSongs } from './catalog/toJukebox';
import type { KvClient } from './store/kv';
import { KvStore, ModuleNotFoundError } from './store/kv';
import { readListenerCatalog } from './store/jukeboxData';
import { jukeboxMode } from './modes';
import { isPlayable } from './jukebox/lib/songs';
import { appName } from './utils/appName';
import { DEFAULT_THEME, isThemeChoice } from './jukebox/ui/theme';
import { chooseLanguage, joinList, setLanguage, t } from './i18n/i18n';

/*
 * Entry point. Based on src/main.ts of churchtools/extension-boilerplate (aaddfe6): base URL
 * from window.settings, VITE_KEY. Dev login is done by the Vite proxy (login token header added
 * server-side, see vite.config.ts), so no credentials reach the bundle.
 *
 * Views, chosen by the query string so the jukebox keeps the hash for its own state:
 * - (default) the jukebox for listeners, reading only the published catalog;
 * - ?view=admin the admin view that builds and publishes the catalog, with backup export/import;
 * - ?view=editor&event=<id> the timing editor for one service;
 * - ?view=diagnose the diagnostics page.
 */

if (import.meta.env.DEV) {
    // Only in development: simulate ChurchTools' reset styles, as the boilerplate does.
    import('./utils/reset.css');
}

declare const window: Window &
    typeof globalThis & {
        settings?: { base_url?: string };
    };

const KEY: string = import.meta.env.VITE_KEY;

/**
 * Language before anything is drawn: ChurchTools' own page (when the extension runs in a frame
 * of it, its <html lang> follows the user's ChurchTools language), a language ChurchTools may
 * pass in window.settings, then the browser. German when nothing is known. VITE_LANGUAGE
 * forces one for a build or for tests.
 */
function ctPageLanguage(): string | null {
    try {
        if (window.top && window.top !== window) return window.top.document.documentElement.lang || null;
    } catch {
        // Other origin: no signal.
    }
    return null;
}
const ctSettings = window.settings as { language?: string; locale?: string } | undefined;
setLanguage(
    chooseLanguage([
        import.meta.env.VITE_LANGUAGE,
        ctPageLanguage(),
        ctSettings?.language,
        ctSettings?.locale,
        ...(navigator.languages ?? [navigator.language]),
    ]),
);

// Theme before the first paint (an inline script in index.html might be blocked by CSP).
try {
    const stored = localStorage.getItem('theme');
    const theme = isThemeChoice(stored) ? stored : DEFAULT_THEME;
    if (theme !== 'system') document.documentElement.dataset.theme = theme;
} catch {
    document.documentElement.dataset.theme = DEFAULT_THEME;
}

// In production the extension is served by ChurchTools itself, so same origin is the fallback.
// In dev, /api is proxied by Vite unless VITE_DEV_API=direct.
const apiBase: string =
    window.settings?.base_url ??
    (import.meta.env.DEV && import.meta.env.VITE_DEV_API === 'direct' && import.meta.env.VITE_BASE_URL
        ? import.meta.env.VITE_BASE_URL
        : window.location.origin);
churchtoolsClient.setBaseUrl(apiBase);

const api: CtApi = churchtoolsClient;
const kv: KvClient = churchtoolsClient;
const app = document.querySelector<HTMLDivElement>('#app')!;

/** Link to a view; parameters of the current view (e.g. `event`) are dropped. */
function viewHref(view: string | null, params: Record<string, string> = {}): string {
    const url = new URL(window.location.href);
    url.hash = '';
    url.search = '';
    if (view) url.searchParams.set('view', view);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return `${url.pathname}${url.search}`;
}

function message(text: string): void {
    const paragraph = document.createElement('p');
    paragraph.className = 'banner error-message';
    paragraph.style.margin = '24px';
    paragraph.textContent = text;
    app.replaceChildren(paragraph);
}

interface Whoami {
    id: number;
}

/** May this person build the catalog? Needs to read Ablaufpläne (churchservice "view agenda"). */
async function canBuildCatalog(): Promise<boolean> {
    try {
        const permissions = await api.get<{ churchservice?: { 'view agenda'?: number[] } }>('/permissions/global');
        return (permissions.churchservice?.['view agenda'] ?? []).length > 0;
    } catch {
        return false;
    }
}

async function startJukebox(): Promise<void> {
    const [catalog, isAdmin] = await Promise.all([KvStore.open(kv, KEY).then(readListenerCatalog), canBuildCatalog()]);
    const modes = catalog.offer.modes.map(jukeboxMode);
    const songs = catalogToSongs(
        catalog.services,
        modes.flatMap((mode) => mode.kinds),
    );
    const many = joinList(modes.map((mode) => mode.many));
    const { mountJukebox } = await import('./jukebox/app');
    mountJukebox(app, {
        // Listeners only see what they can play; the admin view shows what's still missing.
        songs: songs.filter(isPlayable),
        homeHref: viewHref(null),
        adminHref: isAdmin ? viewHref('admin') : null,
        modes,
        startMode: catalog.offer.start,
        emptyMessage: isAdmin
            ? t(
                  'Sobald Aufnahmen eingetragen und die {many} markiert sind, in der Verwaltung den Katalog veröffentlichen.',
                  { many },
              )
            : t('Hier erscheinen die {many}, sobald die ersten Aufnahmen veröffentlicht sind.', { many }),
    });
}

async function start(): Promise<void> {
    const view = new URLSearchParams(window.location.search).get('view');
    if (view === 'diagnose') {
        const { mountDiagnose } = await import('./diagnose/page');
        await mountDiagnose(app, KEY, apiBase);
        return;
    }

    const me = await api.get<Whoami>('/whoami');
    if (!me || me.id === -1) {
        message(t('Bitte in ChurchTools anmelden, um „{name}“ zu nutzen.', { name: appName() }));
        return;
    }

    if (view === 'admin') {
        const { mountAdmin } = await import('./admin/adminPage');
        mountAdmin(app, {
            api,
            kv,
            extensionKey: KEY,
            jukeboxHref: viewHref(null),
            diagnoseHref: viewHref('diagnose'),
            editorHref: (eventId) => viewHref('editor', { event: String(eventId) }),
            ctBase: apiBase,
            personId: me.id,
        });
        return;
    }
    if (view === 'editor') {
        const eventId = Number(new URLSearchParams(window.location.search).get('event'));
        if (!Number.isSafeInteger(eventId) || eventId <= 0) {
            message(t('Kein Gottesdienst gewählt. Bitte aus der Verwaltung heraus öffnen.'));
            return;
        }
        const { mountEditor } = await import('./admin/editorPage');
        mountEditor(app, {
            api,
            kv,
            extensionKey: KEY,
            eventId,
            adminHref: viewHref('admin'),
            jukeboxHref: viewHref(null),
            ctBase: apiBase,
        });
        return;
    }
    await startJukebox();
}

start().catch((error: unknown) => {
    console.error(error);
    if (error instanceof ModuleNotFoundError) {
        message(
            `${error.message} ${t('Bitte die Erweiterung in ChurchTools installieren oder den Schlüssel prüfen.')}`,
        );
        return;
    }
    const status = (error as { response?: { status?: number } })?.response?.status;
    message(
        status === 403
            ? t('Keine Berechtigung für die Daten der Erweiterung. Bitte die Rechte der Erweiterung prüfen.')
            : t('Die Seite konnte nicht geladen werden: {error}', {
                  error: error instanceof Error ? error.message : String(error),
              }),
    );
});
