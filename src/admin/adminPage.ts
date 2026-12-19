import { buildCatalog, findCalendarIds, type CtApi } from '../catalog/ctSource';
import type { CatalogService, RecordingEntry } from '../catalog/types';
import { publishCatalog, readRecordings, saveRecording } from '../store/jukeboxData';
import {
    backupFileName,
    buildBackup,
    parseBackup,
    planBackupImport,
    type BackupImportPlan,
    type ImportMode,
    type JukeboxBackup,
} from '../store/backup';
import { KvStore, ModuleNotFoundError, type KvClient, type StoredValue } from '../store/kv';
import { DEFAULT_JUKEBOX_SETTINGS, readSettings, saveSettings, type JukeboxSettings } from '../store/settings';
import { formatDate } from '../jukebox/ui/format';
import { parseTimings } from '../jukebox/data/timings';
import { initThemeToggle } from '../jukebox/ui/theme';
import { planPrototypeImport, type SeedMap } from './importPrototype';
import { parseYouTubeId } from './youtubeId';
import { fetchChannelVideos, parseChannel } from '../youtube/dataApi';
import {
    CONFIDENCE_LABELS,
    MATCHED_BY_LABELS,
    suggestRecordings,
    type RecordingSuggestion,
} from '../youtube/match';
import '../jukebox/styles/base.css';
import './admin.css';
import { el, errorText } from './dom';
import { setPageTitle } from '../utils/pageTitle';

export interface AdminOptions {
    api: CtApi;
    kv: KvClient;
    extensionKey: string;
    jukeboxHref: string;
    diagnoseHref: string;
    editorHref: (eventId: number) => string;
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
    setPageTitle('Verwaltung');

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
    const exportButton = el('button', { type: 'button', class: 'button button-secondary' }, 'Sicherung herunterladen');
    const importFile = el('input', { type: 'file', accept: 'application/json,.json', class: 'field-control', id: 'backup-file' });
    const importMode = el(
        'select',
        { class: 'field-control', id: 'backup-mode' },
        el('option', { value: 'keep' }, 'Nur fehlende Gottesdienste ergänzen'),
        el('option', { value: 'replace' }, 'Gottesdienste aus der Datei überschreiben'),
    );
    const importApply = el('button', { type: 'button', class: 'button button-primary' }, 'Import ausführen');
    importApply.hidden = true;
    const backupStatus = el('p', { class: 'admin-log', role: 'status' });
    const channelInput = el('input', { type: 'text', class: 'field-control', id: 'yt-channel', placeholder: '@kanalname' });
    const apiKeyInput = el('input', {
        // Text, masked by CSS: a password field invites the browser to fill in the ChurchTools login.
        type: 'text',
        class: 'field-control admin-secret',
        id: 'yt-key',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'AIza…',
    });
    const saveYouTubeButton = el('button', { type: 'button', class: 'button button-secondary' }, 'Speichern');
    const searchButton = el('button', { type: 'button', class: 'button button-secondary' }, 'Aufnahmen suchen');
    const acceptAllButton = el('button', { type: 'button', class: 'button button-primary' }, 'Alle sicheren Vorschläge übernehmen');
    acceptAllButton.hidden = true;
    const youtubeStatus = el('p', { class: 'admin-log', role: 'status' });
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
                    'Pro Gottesdienst die YouTube-Aufnahme eintragen und unter „Details bearbeiten“ die Lieder im Video markieren; dort gespeichert ist es sofort veröffentlicht. ',
                    '„Katalog veröffentlichen“ übernimmt Änderungen aus ChurchTools (Abläufe, Lieder, Dienste) für alle Gottesdienste. ',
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
                el('h2', {}, 'Aufnahmen finden'),
                el(
                    'p',
                    {},
                    'Sucht im YouTube-Kanal der Gemeinde nach den Aufnahmen der Gottesdienste, die noch keine haben ',
                    '(Livestream am selben Tag, sonst Datum im Titel). Vorschläge erscheinen in der Tabelle und werden erst mit „Übernehmen“ gespeichert. ',
                    'Der API-Schlüssel ist nur für Jukebox-Admins lesbar und kommt nicht in die Sicherung.',
                ),
                el(
                    'div',
                    { class: 'admin-settings' },
                    el('label', { for: 'yt-channel' }, 'YouTube-Kanal', channelInput),
                    el('label', { for: 'yt-key' }, 'YouTube-API-Schlüssel', apiKeyInput),
                    saveYouTubeButton,
                    searchButton,
                    acceptAllButton,
                ),
                youtubeStatus,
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
                            el('th', {}, ''),
                        ),
                    ),
                    tableBody,
                ),
            ),
            el(
                'section',
                { class: 'card' },
                el('h2', {}, 'Sicherung'),
                el(
                    'p',
                    {},
                    'Alles, was nur die Jukebox kennt (Aufnahmen, Zeitmarken, Arten, Tags, Einstellungen), als eine JSON-Datei. ',
                    'Nach einer Neuinstallation der Erweiterung die Datei hier importieren und dann „Katalog veröffentlichen“.',
                ),
                el(
                    'div',
                    { class: 'admin-settings' },
                    exportButton,
                    el('label', { for: 'backup-file' }, 'Sicherung importieren', importFile),
                    el('label', { for: 'backup-mode' }, 'Vorhandene Daten', importMode),
                    importApply,
                ),
                backupStatus,
            ),
            el('p', { class: 'admin-muted' }, el('a', { href: options.diagnoseHref }, 'Diagnoseseite (Phase 0)')),
        ),
    );

    let store: KvStore | null = null;
    let settings: StoredValue<JukeboxSettings> | null = null;
    let recordings = new Map<number, StoredValue<RecordingEntry>>();
    let preview: CatalogService[] = [];
    const buttons = [
        saveSettingsButton,
        reloadButton,
        importButton,
        publishButton,
        exportButton,
        importApply,
        saveYouTubeButton,
        searchButton,
        acceptAllButton,
    ];
    let suggestions = new Map<number, RecordingSuggestion>();
    let pendingBackup: JukeboxBackup | null = null;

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
                const suggestion = recordings.get(service.eventId)?.data.youtubeVideoId ? undefined : suggestions.get(service.eventId);
                const hint = suggestion ? suggestionHint(service, suggestion, input, state) : null;
                return el(
                    'tr',
                    {},
                    el('td', {}, formatDate(service.date)),
                    el('td', {}, service.name),
                    el('td', { class: 'num' }, `${songs.length} (${timed})`),
                    el('td', { class: 'num' }, sermon ? 'ja' : '–'),
                    el('td', {}, input, hint ?? ''),
                    el('td', {}, state),
                    el(
                        'td',
                        {},
                        el('a', { class: 'button button-secondary admin-edit', href: options.editorHref(service.eventId) }, 'Details bearbeiten'),
                    ),
                );
            }),
        );
    }

    function suggestionHint(
        service: CatalogService,
        suggestion: RecordingSuggestion,
        input: HTMLInputElement,
        state: HTMLElement,
    ): HTMLElement {
        const accept = el('button', { type: 'button', class: 'button button-secondary admin-accept' }, 'Übernehmen');
        accept.addEventListener('click', () => {
            input.value = suggestion.videoId;
            void saveVideo(service, input, state).then(() => {
                if (recordings.get(service.eventId)?.data.youtubeVideoId === suggestion.videoId) renderRows();
            });
        });
        const time = new Date(suggestion.videoTime).toLocaleString('de-DE', {
            timeZone: 'Europe/Berlin',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
        return el(
            'div',
            { class: `admin-suggestion admin-suggestion-${suggestion.confidence}` },
            el('span', {}, 'Vorschlag: '),
            el(
                'a',
                { href: `https://www.youtube.com/watch?v=${suggestion.videoId}`, target: '_blank', rel: 'noopener noreferrer' },
                suggestion.title || suggestion.videoId,
            ),
            el(
                'span',
                { class: 'admin-muted' },
                ` (${MATCHED_BY_LABELS[suggestion.matchedBy]}, ${time}, ${CONFIDENCE_LABELS[suggestion.confidence]}) `,
            ),
            accept,
        );
    }

    function youtubeReady(): boolean {
        const config = currentSettings();
        return !!config.youtubeApiKey && !!config.youtubeChannel;
    }

    /** Services in the table without a recording. */
    function servicesWithoutRecording(): CatalogService[] {
        return preview.filter((service) => !recordings.get(service.eventId)?.data.youtubeVideoId);
    }

    async function searchRecordings(): Promise<string> {
        const config = currentSettings();
        if (!youtubeReady()) throw new Error('Bitte zuerst Kanal und API-Schlüssel eintragen und speichern.');
        const open = servicesWithoutRecording();
        if (open.length === 0) {
            suggestions = new Map();
            renderRows();
            acceptAllButton.hidden = true;
            return 'Alle Gottesdienste haben schon eine Aufnahme.';
        }
        const oldest = open.reduce((min, service) => (service.date < min ? service.date : min), open[0].date);
        const videos = await fetchChannelVideos({
            apiKey: config.youtubeApiKey ?? '',
            channel: config.youtubeChannel ?? '',
            since: oldest,
        });
        const taken = new Set(
            [...recordings.values()].map((value) => value.data.youtubeVideoId).filter((id): id is string => !!id),
        );
        suggestions = suggestRecordings(open, videos, taken);
        renderRows();
        const sure = [...suggestions.values()].filter((suggestion) => suggestion.confidence === 'high').length;
        acceptAllButton.hidden = sure === 0;
        const missing = open.length - suggestions.size;
        return (
            `${videos.length} Videos im Kanal gelesen. ${suggestions.size} von ${open.length} Gottesdiensten ohne Aufnahme haben einen Vorschlag` +
            (sure ? ` (${sure} sicher)` : '') +
            (missing ? `, ${missing} ohne Treffer (Link dort von Hand eintragen).` : '.')
        );
    }

    async function runYouTube(label: string, task: () => Promise<string>): Promise<void> {
        setBusy(true);
        youtubeStatus.textContent = `${label} …`;
        try {
            youtubeStatus.textContent = await task();
        } catch (error) {
            youtubeStatus.textContent = `${label} fehlgeschlagen: ${errorText(error)}`;
        } finally {
            setBusy(false);
        }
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
        channelInput.value = currentSettings().youtubeChannel ?? '';
        apiKeyInput.value = currentSettings().youtubeApiKey ?? '';
        recordings = await readRecordings(store);
        preview = await build();
        renderRows();
        if (youtubeReady() && servicesWithoutRecording().length > 0) {
            // Not awaited: the page is usable while YouTube answers; the buttons stay free.
            void searchRecordings()
                .then((text) => (youtubeStatus.textContent = text))
                .catch((error: unknown) => (youtubeStatus.textContent = `Aufnahmen suchen fehlgeschlagen: ${errorText(error)}`));
        }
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

    saveYouTubeButton.addEventListener('click', () =>
        void runYouTube('Speichern', async () => {
            const channel = channelInput.value.trim();
            const apiKey = apiKeyInput.value.trim();
            if (channel && !parseChannel(channel)) {
                throw new Error('Kanal nicht erkannt. Erwartet @name, eine Kanal-ID (UC…) oder einen Kanal-Link.');
            }
            const next: JukeboxSettings = { ...currentSettings() };
            if (channel) next.youtubeChannel = channel;
            else delete next.youtubeChannel;
            if (apiKey) next.youtubeApiKey = apiKey;
            else delete next.youtubeApiKey;
            settings = await saveSettings(requireStore(), next, settings);
            if (!youtubeReady()) return 'Gespeichert. Für die Suche fehlen noch Kanal oder Schlüssel.';
            try {
                return `Gespeichert. ${await searchRecordings()}`;
            } catch (error) {
                return `Gespeichert, aber die Suche ging nicht: ${errorText(error)}`;
            }
        }),
    );

    searchButton.addEventListener('click', () => void runYouTube('Aufnahmen suchen', searchRecordings));

    acceptAllButton.addEventListener('click', () =>
        void runYouTube('Übernehmen', async () => {
            let saved = 0;
            for (const suggestion of suggestions.values()) {
                if (suggestion.confidence !== 'high') continue;
                const existing = recordings.get(suggestion.eventId);
                if (existing?.data.youtubeVideoId) continue;
                const entry: RecordingEntry = {
                    version: 1,
                    eventId: suggestion.eventId,
                    timings: {},
                    ...existing?.data,
                    youtubeVideoId: suggestion.videoId,
                    updatedAt: new Date().toISOString(),
                };
                recordings.set(suggestion.eventId, await saveRecording(requireStore(), entry, existing));
                saved += 1;
            }
            renderRows();
            acceptAllButton.hidden = true;
            return `${saved} Aufnahmen übernommen. Für Hörer sichtbar nach „Katalog veröffentlichen“ oder beim Speichern der Zeitmarken.`;
        }),
    );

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

    function describePlan(plan: BackupImportPlan): string {
        const created = plan.writes.filter((write) => !write.replaces).length;
        const replaced = plan.writes.length - created;
        return (
            `${created} Gottesdienste neu, ${replaced} überschrieben, ${plan.kept} behalten, ${plan.unchanged} gleich` +
            (plan.settings ? ', Einstellungen werden übernommen' : '')
        );
    }

    function currentPlan(): BackupImportPlan | null {
        if (!pendingBackup) return null;
        return planBackupImport(
            pendingBackup,
            new Map([...recordings].map(([eventId, value]) => [eventId, value.data])),
            settings?.data ?? null,
            importMode.value as ImportMode,
        );
    }

    function showPlan(): void {
        const plan = currentPlan();
        importApply.hidden = !plan || (plan.writes.length === 0 && !plan.settings);
        if (!plan || !pendingBackup) return;
        const source = pendingBackup.source;
        backupStatus.textContent =
            `Sicherung vom ${pendingBackup.exportedAt ? new Date(pendingBackup.exportedAt).toLocaleString('de-DE') : '?'}` +
            (source.host ? ` (${source.host}, ${source.extensionKey})` : '') +
            `, ${pendingBackup.recordings.length} Gottesdienste. Import würde: ${describePlan(plan)}.` +
            (importApply.hidden ? ' Nichts zu tun.' : '');
    }

    exportButton.addEventListener('click', () =>
        void run('Sicherung', async () => {
            const current = await readRecordings(requireStore());
            recordings = current;
            const backup = buildBackup(
                settings?.data ?? null,
                [...current.values()].map((value) => value.data),
                { host: window.location.host, extensionKey: options.extensionKey },
            );
            const blob = new Blob([`${JSON.stringify(backup, null, 2)}\n`], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = el('a', { href: url, download: backupFileName(backup) });
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            return `Sicherung heruntergeladen: ${backup.recordings.length} Gottesdienste.`;
        }),
    );

    importFile.addEventListener('change', () => {
        pendingBackup = null;
        importApply.hidden = true;
        const file = importFile.files?.[0];
        if (!file) {
            backupStatus.textContent = '';
            return;
        }
        void file
            .text()
            .then((text) => {
                pendingBackup = parseBackup(JSON.parse(text));
                showPlan();
            })
            .catch((error: unknown) => {
                backupStatus.textContent =
                    error instanceof SyntaxError ? 'Die Datei ist kein gültiges JSON.' : errorText(error);
            });
    });

    importMode.addEventListener('change', showPlan);

    importApply.addEventListener('click', () =>
        void run('Import', async () => {
            const target = requireStore();
            recordings = await readRecordings(target);
            const plan = currentPlan();
            if (!plan) throw new Error('Bitte zuerst eine Sicherungsdatei wählen.');
            for (const { entry } of plan.writes) {
                recordings.set(entry.eventId, await saveRecording(target, entry, recordings.get(entry.eventId)));
            }
            if (plan.settings) settings = await saveSettings(target, plan.settings, settings);
            pendingBackup = null;
            importFile.value = '';
            importApply.hidden = true;
            backupStatus.textContent = '';
            await load();
            return `Import fertig: ${describePlan(plan)}. Jetzt „Katalog veröffentlichen“, damit Hörer es sehen.`;
        }),
    );

    void run('Laden', load);
}
