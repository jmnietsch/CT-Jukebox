// Must stay the first import: registers the CSP violation listeners before anything else loads.
import './spike/earlyCsp';
import './spike/spike.css';
import { churchtoolsClient } from '@churchtools/churchtools-client';
import { contextPanel } from './panels/contextPanel';
import { kvPanel } from './panels/kvPanel';
import { navPanel } from './panels/navPanel';
import { sessionPanel } from './panels/sessionPanel';
import { youtubePanel } from './panels/youtubePanel';
import { h } from './spike/dom';
import { report, reportMarkdown } from './spike/report';

/*
 * Phase-0 spike page. Based on src/main.ts from churchtools/extension-boilerplate (aaddfe6):
 * base URL from window.settings, VITE_KEY. Dev login is done by the Vite proxy instead
 * (login token header added server-side, see vite.config.ts), so no credentials reach the bundle.
 */

// Only in development: simulate ChurchTools' reset styles, as the boilerplate does.
if (import.meta.env.DEV) {
    import('./utils/reset.css');
}

declare const window: Window &
    typeof globalThis & {
        settings?: { base_url?: string };
    };

const KEY: string = import.meta.env.VITE_KEY;
export { KEY };

// In production the extension is served by ChurchTools itself, so same origin is the fallback.
// In dev, /api is proxied by Vite unless VITE_DEV_API=direct.
const apiBase: string =
    window.settings?.base_url ??
    (import.meta.env.DEV && import.meta.env.VITE_DEV_API === 'direct' && import.meta.env.VITE_BASE_URL
        ? import.meta.env.VITE_BASE_URL
        : window.location.origin);
churchtoolsClient.setBaseUrl(apiBase);

report.meta = {
    Zeit: new Date().toISOString(),
    Extension: `${KEY} (Build ${import.meta.env.MODE})`,
    'API-Basis': apiBase,
    'base_url aus window.settings': window.settings?.base_url ?? '(nicht gesetzt)',
};

const app = document.querySelector<HTMLDivElement>('#app')!;
const copyStatus = h('span', { class: 'muted' });
const reportBox = h('textarea', { class: 'report', readonly: true, rows: '12', hidden: true });
const copyBtn = h('button', { type: 'button', class: 'primary' }, 'Bericht kopieren');
copyBtn.addEventListener('click', async () => {
    const text = reportMarkdown(report);
    reportBox.value = text;
    reportBox.hidden = false;
    try {
        await navigator.clipboard.writeText(text);
        copyStatus.textContent = 'In die Zwischenablage kopiert.';
    } catch {
        reportBox.select();
        copyStatus.textContent = 'Kopieren blockiert: Text unten markieren und mit Strg+C kopieren.';
    }
});

const header = h(
    'header',
    { class: 'spike-header' },
    h('h1', {}, 'Lobpreis-Jukebox: Machbarkeitstest (Phase 0)'),
    h(
        'p',
        {},
        'Diese Seite prüft, ob YouTube-Einbettung, Sitzung und Datenspeicher innerhalb von ChurchTools funktionieren. ',
        'Am Ende „Bericht kopieren“ und den Text weitergeben.',
    ),
    h('div', { class: 'row' }, copyBtn, copyStatus),
    reportBox,
);

const root = h('main', { class: 'spike' }, header);
app.replaceChildren(root);
root.append(youtubePanel(), contextPanel());

const { el: sessionEl, session } = await sessionPanel(apiBase);
root.append(sessionEl, kvPanel(KEY, session.label), navPanel());
