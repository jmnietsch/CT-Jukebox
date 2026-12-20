// Registers the CSP violation listeners. Since Phase 1 this page is loaded on demand
// (?view=diagnose), so violations from before it loads are not seen.
import './earlyCsp';
import './spike.css';
import { contextPanel } from '../panels/contextPanel';
import { kvPanel } from '../panels/kvPanel';
import { navPanel } from '../panels/navPanel';
import { sessionPanel } from '../panels/sessionPanel';
import { youtubePanel } from '../panels/youtubePanel';
import { h } from './dom';
import { report, reportMarkdown } from './report';

/*
 * Phase-0 spike page. Based on src/main.ts from churchtools/extension-boilerplate (aaddfe6):
 * base URL from window.settings, VITE_KEY. Dev login is done by the Vite proxy instead
 * (login token header added server-side, see vite.config.ts), so no credentials reach the bundle.
 */

export async function mountSpike(app: HTMLElement, KEY: string, apiBase: string): Promise<void> {

    report.meta = {
        Zeit: new Date().toISOString(),
        Extension: `${KEY} (Build ${import.meta.env.MODE})`,
        'API-Basis': apiBase,
        'base_url aus window.settings': (window as { settings?: { base_url?: string } }).settings?.base_url ?? '(nicht gesetzt)',
    };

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
        h('p', {}, h('a', { href: `${window.location.pathname}?view=admin` }, '‹ Zur Verwaltung')),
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
}
