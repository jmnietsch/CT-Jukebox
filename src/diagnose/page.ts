// Registers the CSP violation listeners. This page is loaded on demand (?view=diagnose), so
// violations from before it loads are not seen.
import './earlyCsp';
import './diagnose.css';
import { churchtoolsClient } from '@churchtools/churchtools-client';
import { readCatalog } from '../store/jukeboxData';
import { KvStore, type KvClient } from '../store/kv';
import { contextPanel } from './contextPanel';
import { kvPanel } from './kvPanel';
import { sessionPanel } from './sessionPanel';
import { youtubePanel } from './youtubePanel';
import { h } from './dom';
import { testSegment, type TestSegment } from './youtubeStates';
import { report, reportMarkdown } from './report';

const kv: KvClient = churchtoolsClient;

/** What the playback test plays. Null also when the store can't be read: panel 4 shows why. */
async function publishedSegment(key: string): Promise<TestSegment | null> {
    try {
        return testSegment(await readCatalog(await KvStore.open(kv, key)));
    } catch {
        return null;
    }
}

/**
 * Diagnostics page (?view=diagnose): checks the YouTube embed, response headers, session and
 * key-value store inside ChurchTools. Opened from the Verwaltung; results can be copied as a report.
 */
export async function mountDiagnose(app: HTMLElement, KEY: string, apiBase: string): Promise<void> {
    report.meta = {
        Zeit: new Date().toISOString(),
        Extension: `${KEY} (Build ${import.meta.env.MODE})`,
        'API-Basis': apiBase,
        'base_url aus window.settings':
            (window as { settings?: { base_url?: string } }).settings?.base_url ?? '(nicht gesetzt)',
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
        { class: 'diagnose-header' },
        h('p', {}, h('a', { href: `${window.location.pathname}?view=admin` }, '‹ Zur Verwaltung')),
        h('h1', {}, 'Diagnose'),
        h(
            'p',
            {},
            'Diese Seite prüft, ob YouTube-Einbettung, Sitzung und Datenspeicher innerhalb von ChurchTools funktionieren. ',
            'Am Ende „Bericht kopieren“ und den Text weitergeben.',
        ),
        h('div', { class: 'row' }, copyBtn, copyStatus),
        reportBox,
    );

    const root = h('main', { class: 'diagnose' }, header);
    app.replaceChildren(root);
    root.append(youtubePanel(await publishedSegment(KEY)), contextPanel());

    const { el: sessionEl, session } = await sessionPanel(apiBase);
    root.append(sessionEl, kvPanel(KEY, session.label));
}
