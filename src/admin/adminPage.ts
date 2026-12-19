import { buildCatalog, findCalendarIds, type CtApi } from '../catalog/ctSource';
import type { CatalogService, RecordingEntry } from '../catalog/types';
import { publishCatalog, readRecordings, saveRecording } from '../store/jukeboxData';
import { KvStore, ModuleNotFoundError, type KvClient, type StoredValue } from '../store/kv';
import { DEFAULT_JUKEBOX_SETTINGS, readSettings, saveSettings, type JukeboxSettings } from '../store/settings';
import { formatDate } from '../jukebox/ui/format';
import { parseTimings } from '../jukebox/data/timings';
import { initThemeToggle } from '../jukebox/ui/theme';
import { planPrototypeImport, type SeedMap } from './importPrototype';
import { parseYouTubeId } from './youtubeId';
import '../jukebox/styles/base.css';
import './admin.css';

export interface AdminOptions {
    api: CtApi;
    kv: KvClient;
    extensionKey: string;
    jukeboxHref: string;
    diagnoseHref: string;
}

function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<Record<string, string>> = {},
    ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) if (value !== undefined) element.setAttribute(key, value);
    element.append(...children);
    return element;
}

function errorText(error: unknown): string {
    const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
    if (response?.status) return `HTTP ${response.status}${response.data?.message ? `: ${response.data.message}` : ''}`;
    return error instanceof Error ? error.message : String(error);
}

function today(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
}

/**
 * Admin view (D1): reads services, Ablaufpläne and the Dienst "Musik" with the admin's own
 * session, lets them enter the recording per service (D5), imports the prototype's timings
 * once, and publishes the catalog that listeners read.
 */
export function mountAdmin(app: HTMLElement, options: AdminOptions): void {
    const themeButton = el('button', { class: 'button button-header button-icon', type: 'button' });
    const header = el(
        'header',
        { class: 'site-header' },
        el(
            'div',
            { class: 'header-inner' },
            el('a', { class: 'brand', href: options.jukeboxHref }, 'Lobpreis-Jukebox'),
            el(
                'div',
                { class: 'header-actions' },
                el('a', { class: 'button button-header', href: options.jukeboxHref }, 'Zur Jukebox'),
                themeButton,
            ),
        ),
    );
    initThemeToggle(themeButton);

    const status = el('p', { class: 'admin-log', role: 'status' }, 'Lädt …');
    const fromInput = el('input', { type: 'date', class: 'field-control' });
    const calendarsInput = el('input', { type: 'text', class: 'field-control' });
    const saveSettingsButton = el('button', { type: 'button', class: 'button button-secondary' }, 'Einstellungen speichern');
    const reloadButton = el('button', { type: 'button', class: 'button button-secondary' }, 'Neu laden');
    const importButton = el(
        'button',
        { type: 'button', class: 'button button-secondary' },
        'Zeitmarken aus dem Prototyp importieren',
    );
    const publishButton = el('button', { type: 'button', class: 'button button-primary' }, 'Katalog veröffentlichen');
    const tableBody = el('tbody');
    const summary = el('p', { class: 'admin-muted' });

    app.replaceChildren(
        header,
        el(
            'main',
            { class: 'admin' },
            el(
                'section',
                { class: 'card' },
                el('h1', {}, 'Jukebox verwalten'),
                el(
                    'p',
                    {},
                    'Hier wird aus den Gottesdiensten, Abläufen und dem Dienst „Musik“ der Katalog gebaut, den alle Hörer sehen. ',
                    'Pro Gottesdienst die YouTube-Aufnahme eintragen, dann „Katalog veröffentlichen“. ',
                    'Hörer sehen nur Vornamen und nur, was veröffentlicht ist.',
                ),
                el(
                    'div',
                    { class: 'admin-settings' },
                    el('label', {}, 'Gottesdienste ab', fromInput),
                    el('label', {}, 'Kalender (Komma-getrennt)', calendarsInput),
                    saveSettingsButton,
                ),
            ),
            el(
                'section',
                { class: 'card' },
                el('div', { class: 'admin-actions' }, publishButton, reloadButton, importButton),
                status,
            ),
            el(
                'section',
                { class: 'card' },
                el('h2', {}, 'Gottesdienste'),
                summary,
                el(
                    'table',
                    { class: 'admin-table' },
                    el(
                        'thead',
                        {},
                        el(
                            'tr',
                            {},
                            el('th', {}, 'Datum'),
                            el('th', {}, 'Gottesdienst'),
                            el('th', { class: 'num' }, 'Lieder (getimt)'),
                            el('th', { class: 'num' }, 'Predigt'),
                            el('th', {}, 'YouTube-Aufnahme (Link oder ID)'),
                            el('th', {}, ''),
                        ),
                    ),
                    tableBody,
                ),
            ),
            el('p', { class: 'admin-muted' }, el('a', { href: options.diagnoseHref }, 'Diagnoseseite (Phase 0)')),
        ),
    );

    let store: KvStore | null = null;
    let settings: StoredValue<JukeboxSettings> | null = null;
    let recordings = new Map<number, StoredValue<RecordingEntry>>();
    let preview: CatalogService[] = [];
    const buttons = [saveSettingsButton, reloadButton, importButton, publishButton];

    function requireStore(): KvStore {
        if (!store) throw new Error('Datenspeicher nicht geladen, bitte „Neu laden“.');
        return store;
    }

    function setBusy(busy: boolean): void {
        for (const button of buttons) button.disabled = busy;
    }

    function currentSettings(): JukeboxSettings {
        return settings?.data ?? DEFAULT_JUKEBOX_SETTINGS;
    }

    async function build(): Promise<CatalogService[]> {
        const config = currentSettings();
        const calendarIds = await findCalendarIds(options.api, config.calendarNames);
        if (calendarIds.length === 0) {
            throw new Error(`Kalender nicht gefunden: ${config.calendarNames.join(', ')}`);
        }
        const result = await buildCatalog(
            options.api,
            { from: config.fromDate, until: today(), calendarIds },
            (eventId) => recordings.get(eventId)?.data ?? null,
        );
        const missing = result.withoutAgenda.length;
        summary.textContent =
            `${result.services.length} Gottesdienste mit Ablaufplan seit ${formatDate(config.fromDate)}` +
            (missing ? `, ${missing} ohne Ablaufplan (fehlen im Katalog).` : '.');
        return result.services.sort((a, b) => b.startDate.localeCompare(a.startDate));
    }

    function renderRows(): void {
        tableBody.replaceChildren(
            ...preview.map((service) => {
                const songs = service.segments.filter((segment) => segment.kind === 'song');
                const timed = songs.filter((segment) => segment.timing).length;
                const sermon = service.segments.some((segment) => segment.kind === 'sermon');
                const input = el('input', {
                    type: 'text',
                    class: 'field-control',
                    placeholder: 'https://youtu.be/…',
                    'aria-label': `Aufnahme ${formatDate(service.date)}`,
                });
                input.value = recordings.get(service.eventId)?.data.youtubeVideoId ?? '';
                const state = el('span', { class: 'state' });
                input.addEventListener('change', () => void saveVideo(service, input, state));
                return el(
                    'tr',
                    {},
                    el('td', {}, formatDate(service.date)),
                    el('td', {}, service.name),
                    el('td', { class: 'num' }, `${songs.length} (${timed})`),
                    el('td', { class: 'num' }, sermon ? 'ja' : '–'),
                    el('td', {}, input),
                    el('td', {}, state),
                );
            }),
        );
    }

    async function saveVideo(service: CatalogService, input: HTMLInputElement, state: HTMLElement): Promise<void> {
        const text = input.value.trim();
        const videoId = text ? parseYouTubeId(text) : null;
        if (text && !videoId) {
            input.setAttribute('aria-invalid', 'true');
            state.textContent = 'Kein YouTube-Link';
            return;
        }
        input.removeAttribute('aria-invalid');
        const existing = recordings.get(service.eventId);
        if ((existing?.data.youtubeVideoId ?? null) === videoId) return;
        state.textContent = 'Speichert …';
        try {
            const entry: RecordingEntry = {
                version: 1,
                eventId: service.eventId,
                timings: {},
                ...existing?.data,
                youtubeVideoId: videoId,
                updatedAt: new Date().toISOString(),
            };
            recordings.set(service.eventId, await saveRecording(requireStore(), entry, existing));
            if (videoId) input.value = videoId;
            state.textContent = 'Gespeichert';
        } catch (error) {
            state.textContent = `Fehler: ${errorText(error)}`;
        }
    }

    async function run(label: string, task: () => Promise<string>): Promise<void> {
        setBusy(true);
        status.textContent = `${label} …`;
        try {
            status.textContent = await task();
        } catch (error) {
            status.textContent =
                error instanceof ModuleNotFoundError
                    ? `${error.message} Die Erweiterung muss mit diesem Schlüssel installiert sein (Entwicklung: VITE_KEY).`
                    : `${label} fehlgeschlagen: ${errorText(error)}`;
        } finally {
            setBusy(false);
        }
    }

    async function load(): Promise<string> {
        store ??= await KvStore.open(options.kv, options.extensionKey);
        settings = await readSettings(store);
        fromInput.value = currentSettings().fromDate;
        calendarsInput.value = currentSettings().calendarNames.join(', ');
        recordings = await readRecordings(store);
        preview = await build();
        renderRows();
        return 'Geladen. Änderungen an Aufnahmen werden sofort gespeichert, für Hörer sichtbar erst nach „Katalog veröffentlichen“.';
    }

    saveSettingsButton.addEventListener('click', () =>
        void run('Einstellungen speichern', async () => {
            const names = calendarsInput.value
                .split(',')
                .map((name) => name.trim())
                .filter(Boolean);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(fromInput.value) || names.length === 0) {
                throw new Error('Bitte ein Datum und mindestens einen Kalender angeben.');
            }
            settings = await saveSettings(
                requireStore(),
                { ...currentSettings(), fromDate: fromInput.value, calendarNames: names },
                settings,
            );
            await load();
            return 'Einstellungen gespeichert.';
        }),
    );

    reloadButton.addEventListener('click', () => void run('Laden', load));

    importButton.addEventListener('click', () =>
        void run('Import', async () => {
            const [{ default: timingsJson }, { default: seedMap }] = await Promise.all([
                import('../../data/import/timings.prototype.json'),
                import('../../data/import/seed-map.json'),
            ]);
            const plan = planPrototypeImport(
                parseTimings(timingsJson),
                seedMap as SeedMap,
                preview,
                new Map([...recordings].map(([eventId, value]) => [eventId, value.data])),
            );
            for (const entry of plan.entries.values()) {
                recordings.set(entry.eventId, await saveRecording(requireStore(), entry, recordings.get(entry.eventId)));
            }
            preview = await build();
            renderRows();
            return (
                `${plan.imported} Zeitmarken importiert in ${plan.entries.size} Gottesdienste` +
                (plan.kept ? `, ${plan.kept} vorhandene behalten` : '') +
                (plan.notFound.length ? `, ${plan.notFound.length} nicht gefunden (anderer Zeitraum oder Ablauf geändert)` : '') +
                '. Noch nicht veröffentlicht.'
            );
        }),
    );

    publishButton.addEventListener('click', () =>
        void run('Veröffentlichen', async () => {
            preview = await build();
            renderRows();
            const result = await publishCatalog(requireStore(), preview);
            return (
                `Katalog veröffentlicht: ${result.created} neu, ${result.updated} geändert, ` +
                `${result.unchanged} unverändert, ${result.removed} entfernt.`
            );
        }),
    );

    void run('Laden', load);
}
