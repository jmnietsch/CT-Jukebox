import {
    addDays,
    assembleCatalog,
    findCalendarIds,
    readSource,
    withServiceNames,
    type CatalogSource,
    type CtApi,
    type SourceSnapshot,
} from '../catalog/ctSource';
import { DEFAULT_MUSIC_SERVICES, DEFAULT_SERMON_SERVICES, DEFAULT_SETTINGS, isTimeZone } from '../catalog/build';
import type { CatalogService, RecordingEntry } from '../catalog/types';
import {
    diffCatalog,
    publishCatalog,
    publishSiteInfo,
    readPublished,
    readRecordings,
    saveRecording,
    setServiceHidden,
    unpublishedEventIds,
    withoutHidden,
} from '../store/jukeboxData';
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
import {
    DEFAULT_JUKEBOX_SETTINGS,
    offerOf,
    readSettings,
    saveSettings,
    serviceNames,
    timeZoneOf,
    type JukeboxSettings,
} from '../store/settings';
import { isModeId, jukeboxMode, MODE_IDS, storedOffer, type JukeboxMode, type ModeId, type ModeOffer } from '../modes';
import { formatDate } from '../jukebox/ui/format';
import { initThemeToggle } from '../jukebox/ui/theme';
import { icon } from '../jukebox/ui/icons';
import { parseYouTubeId } from './youtubeId';
import { fetchChannelVideos, parseChannel } from '../youtube/dataApi';
import { CONFIDENCE_LABELS, MATCHED_BY_LABELS, suggestRecordings, type RecordingSuggestion } from '../youtube/match';
import '../jukebox/styles/base.css';
import './admin.css';
import { el, errorText } from './dom';
import { serviceHref } from './serviceHref';
import {
    cacheMatches,
    dropLegacyPreviewCache,
    previewCacheScope,
    readPreviewCache,
    writePreviewCache,
} from './previewCache';
import { appName } from '../utils/appName';
import { joinList, locale, t } from '../i18n/i18n';
import { setPageTitle } from '../utils/pageTitle';

export interface AdminOptions {
    api: CtApi;
    kv: KvClient;
    extensionKey: string;
    jukeboxHref: string;
    diagnoseHref: string;
    editorHref: (eventId: number) => string;
    /** ChurchTools' address, for links to the service there. */
    ctBase?: string;
    /** Who is logged in; the list kept in the browser is theirs alone. */
    personId?: number;
}

/** Ablaufpläne of services this recent are read again on every visit; older ones on "Neu laden" and on publishing. */
const RECENT_DAYS = 30;

function today(timeZone: string): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

/**
 * Admin view: reads services, Ablaufpläne and the Dienst "Musik" with the admin's own
 * session, lets them enter the recording per service, and publishes the catalog that
 * listeners read.
 */
export function mountAdmin(app: HTMLElement, options: AdminOptions): void {
    const themeButton = el('button', { class: 'button button-header button-icon', type: 'button' });
    const header = el(
        'header',
        { class: 'site-header' },
        el(
            'div',
            { class: 'header-inner' },
            el('a', { class: 'brand', href: options.jukeboxHref, 'data-app-name': '' }, appName()),
            el(
                'div',
                { class: 'header-actions' },
                el('a', { class: 'button button-header', href: options.jukeboxHref }, t('Zur Jukebox')),
                themeButton,
            ),
        ),
    );
    initThemeToggle(themeButton);
    setPageTitle(t('Verwaltung'));

    const status = el('p', { class: 'admin-log', role: 'status' });
    const publishState = el('span', { class: 'admin-pill', hidden: '' });
    const fromInput = el('input', { type: 'date', class: 'field-control', id: 'from-date' });
    const calendarsInput = el('input', { type: 'text', class: 'field-control', id: 'calendars' });
    const modeBoxes = MODE_IDS.map((id) => el('input', { type: 'checkbox', id: `mode-${id}`, value: id }));
    const startSelect = el('select', { class: 'field-control', id: 'start-mode' });
    const startField = el('label', { for: 'start-mode' }, t('Startet mit'), startSelect);
    const markStep = el('span', {}, jukeboxMode('songs').markStep);
    const musicInput = el('input', {
        type: 'text',
        class: 'field-control',
        id: 'music-services',
        placeholder: 'Musik',
    });
    const sermonInput = el('input', {
        type: 'text',
        class: 'field-control',
        id: 'sermon-services',
        placeholder: 'Predigt',
    });
    const timeZoneInput = el('input', {
        type: 'text',
        class: 'field-control',
        id: 'time-zone',
        placeholder: 'Europe/Berlin',
        autocomplete: 'off',
        spellcheck: 'false',
    });
    const saveSettingsButton = el(
        'button',
        { type: 'button', class: 'button button-secondary' },
        t('Einstellungen speichern'),
    );
    const settingsStatus = el('p', { class: 'admin-log', role: 'status' });
    const reloadButton = el(
        'button',
        {
            type: 'button',
            class: 'button button-secondary',
            title: t(
                'Liest alle Abläufe neu aus ChurchTools. Sonst werden nur die der letzten {days} Tage neu gelesen.',
                { days: RECENT_DAYS },
            ),
        },
        t('Neu laden'),
    );
    const publishButton = el(
        'button',
        { type: 'button', class: 'button button-secondary' },
        t('Katalog veröffentlichen'),
    );
    const exportButton = el(
        'button',
        { type: 'button', class: 'button button-secondary' },
        t('Sicherung herunterladen'),
    );
    const importFile = el('input', {
        type: 'file',
        accept: 'application/json,.json',
        class: 'field-control',
        id: 'backup-file',
    });
    const importMode = el(
        'select',
        { class: 'field-control', id: 'backup-mode' },
        el('option', { value: 'keep' }, t('Nur fehlende Gottesdienste ergänzen')),
        el('option', { value: 'replace' }, t('Gottesdienste aus der Datei überschreiben')),
    );
    const importApply = el('button', { type: 'button', class: 'button button-secondary' }, t('Import ausführen'));
    importApply.hidden = true;
    const backupStatus = el('p', { class: 'admin-log', role: 'status' });
    const channelInput = el('input', {
        type: 'text',
        class: 'field-control',
        id: 'yt-channel',
        placeholder: '@kanalname',
    });
    const apiKeyInput = el('input', {
        // Text, masked by CSS: a password field invites the browser to fill in the ChurchTools login.
        type: 'text',
        class: 'field-control admin-secret',
        id: 'yt-key',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'AIza…',
    });
    const saveYouTubeButton = el('button', { type: 'button', class: 'button button-secondary' }, t('Speichern'));
    const youtubeSetupStatus = el('p', { class: 'admin-log', role: 'status' });
    const searchButton = el('button', { type: 'button', class: 'button button-secondary' }, t('Aufnahmen suchen'));
    const acceptAllButton = el(
        'button',
        { type: 'button', class: 'button button-secondary' },
        t('Alle sicheren Vorschläge übernehmen'),
    );
    acceptAllButton.hidden = true;
    const youtubeStatus = el('p', { class: 'admin-log', role: 'status' });
    const tableBody = el('tbody');
    const table = el(
        'table',
        { class: 'admin-table' },
        el(
            'thead',
            {},
            el(
                'tr',
                {},
                el('th', {}, t('Datum')),
                el('th', {}, t('Gottesdienst')),
                el('th', {}, t('Status')),
                el('th', {}, t('YouTube-Aufnahme (Link oder ID)')),
                el('th', {}, el('span', { class: 'sr-only' }, t('Aktion'))),
            ),
        ),
        tableBody,
    );
    const filterBar = el('div', { class: 'admin-filters', role: 'group', 'aria-label': t('Gottesdienste filtern') });
    const summary = el('p', { class: 'admin-muted admin-small' });

    /** A collapsed section (P2); the summary is styled as a heading. */
    function section(title: string, ...children: Array<Node | string>): HTMLDetailsElement {
        return el('details', { class: 'card admin-section' }, el('summary', {}, el('h2', {}, title)), ...children);
    }
    /** One short line of help next to the controls it explains (P3). */
    const hint = (...text: string[]) => el('p', { class: 'admin-hint' }, ...text);

    const youtubeSection = section(
        t('YouTube-Kanal'),
        hint(
            t(
                'Damit werden die Aufnahmen der Gottesdienste im Kanal gesucht (Livestream am selben Tag, sonst Datum im Titel). ',
            ),
            t('Der Schlüssel ist nur für Jukebox-Admins lesbar und kommt nicht in die Sicherung.'),
        ),
        el(
            'div',
            { class: 'admin-settings' },
            el('label', { for: 'yt-channel' }, t('YouTube-Kanal'), channelInput),
            el('label', { for: 'yt-key' }, t('YouTube-API-Schlüssel'), apiKeyInput),
            saveYouTubeButton,
            searchButton,
        ),
        youtubeSetupStatus,
    );

    app.replaceChildren(
        header,
        el(
            'main',
            { class: 'admin' },
            el(
                'section',
                { class: 'card admin-intro' },
                el(
                    'div',
                    { class: 'admin-intro-text' },
                    el('h1', {}, t('Jukebox verwalten')),
                    el(
                        'ol',
                        { class: 'admin-steps' },
                        el('li', {}, el('span', { class: 'admin-step' }, '1'), t('Aufnahme eintragen')),
                        el('li', {}, el('span', { class: 'admin-step' }, '2'), markStep),
                        el('li', {}, el('span', { class: 'admin-step' }, '3'), t('Veröffentlichen')),
                    ),
                    hint(t('Hörer sehen nur, was veröffentlicht ist, und nur Vornamen.')),
                ),
                el(
                    'div',
                    { class: 'admin-publish' },
                    publishState,
                    el('div', { class: 'admin-actions' }, publishButton, reloadButton),
                ),
                status,
            ),
            section(
                t('Einstellungen'),
                hint(t('Welche Gottesdienste in den Katalog kommen, und was Hörer darin finden.')),
                el(
                    'div',
                    { class: 'admin-settings' },
                    el('label', { for: 'from-date' }, t('Gottesdienste ab'), fromInput),
                    el('label', { for: 'calendars' }, t('Kalender (Komma-getrennt)'), calendarsInput),
                    el(
                        'fieldset',
                        { class: 'admin-modes' },
                        el('legend', {}, t('Hörer finden')),
                        ...modeBoxes.map((box, index) =>
                            el('label', { class: 'admin-check', for: box.id }, box, jukeboxMode(MODE_IDS[index]).many),
                        ),
                    ),
                    startField,
                    el('label', { for: 'music-services' }, t('Dienst Musik (wer spielt)'), musicInput),
                    el('label', { for: 'sermon-services' }, t('Dienst Predigt (wer predigt)'), sermonInput),
                    el('label', { for: 'time-zone' }, t('Zeitzone der Gemeinde'), timeZoneInput),
                    saveSettingsButton,
                ),
                settingsStatus,
                el(
                    'div',
                    { class: 'admin-tool' },
                    el('a', { href: options.diagnoseHref }, t('Diagnose')),
                    hint(t('Prüft YouTube-Einbettung, Sitzung und Datenspeicher in ChurchTools.')),
                ),
            ),
            el(
                'section',
                { class: 'card' },
                el('div', { class: 'admin-table-head' }, el('h2', {}, t('Gottesdienste')), summary),
                filterBar,
                el('div', { class: 'admin-suggestions' }, youtubeStatus, acceptAllButton),
                table,
            ),
            youtubeSection,
            section(
                t('Sicherung'),
                hint(
                    t(
                        'Alles, was nur die Jukebox kennt (Aufnahmen, Zeitmarken, Arten, Tags, Einstellungen), als eine JSON-Datei. ',
                    ),
                    t('Nach einer Neuinstallation hier importieren und dann „Katalog veröffentlichen“.'),
                ),
                el(
                    'div',
                    { class: 'admin-settings' },
                    exportButton,
                    el('label', { for: 'backup-file' }, t('Sicherung importieren'), importFile),
                    el('label', { for: 'backup-mode' }, t('Vorhandene Daten'), importMode),
                    importApply,
                ),
                backupStatus,
            ),
        ),
    );

    let store: KvStore | null = null;
    let settings: StoredValue<JukeboxSettings> | null = null;
    let recordings = new Map<number, StoredValue<RecordingEntry>>();
    let preview: CatalogService[] = [];
    const buttons = [
        saveSettingsButton,
        reloadButton,
        publishButton,
        exportButton,
        importApply,
        saveYouTubeButton,
        searchButton,
        acceptAllButton,
    ];
    let suggestions = new Map<number, RecordingSuggestion>();
    /** False until the recordings are read from the store; until then the cached list is read-only. */
    let recordingsLoaded = false;
    /** The list of the last visit, shown until this visit's own build is done. */
    const cacheScope = previewCacheScope(options.extensionKey, options.personId);
    dropLegacyPreviewCache(options.extensionKey);
    let cached = readPreviewCache(cacheScope);
    /** Ablaufpläne and songs of the last build, so older services are not asked for every time. */
    let snapshot: SourceSnapshot | null = cached?.snapshot ?? null;
    let pendingBackup: JukeboxBackup | null = null;

    function requireStore(): KvStore {
        if (!store) throw new Error(t('Datenspeicher nicht geladen, bitte „Neu laden“.'));
        return store;
    }

    function setBusy(busy: boolean): void {
        for (const button of buttons) button.disabled = busy;
    }

    function currentSettings(): JukeboxSettings {
        return settings?.data ?? DEFAULT_JUKEBOX_SETTINGS;
    }

    /** The church's time zone: from the Einstellungen, else this browser's. */
    function timeZone(): string {
        return timeZoneOf(settings?.data);
    }

    function currentOffer(): ModeOffer {
        return offerOf(currentSettings());
    }

    function checkedModes(): ModeId[] {
        return MODE_IDS.filter((_, index) => modeBoxes[index].checked);
    }

    /** "Startet mit" offers the ticked modes, and only shows when there is a choice. */
    function updateStartField(start = startSelect.value): void {
        const modes = checkedModes();
        startSelect.replaceChildren(...modes.map((id) => el('option', { value: id }, jukeboxMode(id).many)));
        startSelect.value = isModeId(start) && modes.includes(start) ? start : (modes[0] ?? '');
        startField.hidden = modes.length < 2;
    }
    for (const box of modeBoxes) box.addEventListener('change', () => updateStartField());

    /**
     * Asks ChurchTools for the services and Ablaufpläne. On an ordinary visit only the
     * Ablaufpläne of the last RECENT_DAYS days and unknown ones are read; `full` reads all.
     */
    function startSource(
        config: Pick<JukeboxSettings, 'fromDate' | 'calendarNames'>,
        full: boolean,
    ): Promise<CatalogSource> {
        const calendarIds = findCalendarIds(options.api, config.calendarNames).then((ids) => {
            if (ids.length === 0)
                throw new Error(t('Kalender nicht gefunden: {names}', { names: config.calendarNames.join(', ') }));
            return ids;
        });
        return readSource(options.api, {
            settings: { ...DEFAULT_SETTINGS, ...serviceNames(currentSettings()), timeZone: timeZone() },
            from: config.fromDate,
            until: today(timeZone()),
            calendarIds,
            reuse: full || !snapshot ? undefined : { snapshot, refreshFrom: addDays(today(timeZone()), -RECENT_DAYS) },
        });
    }

    async function build(full: boolean, started?: Promise<CatalogSource>): Promise<CatalogService[]> {
        const config = currentSettings();
        const source = await withServiceNames(options.api, await (started ?? startSource(config, full)), {
            ...serviceNames(config),
            timeZone: timeZone(),
        });
        const result = await assembleCatalog(options.api, source, (eventId) => recordings.get(eventId)?.data ?? null);
        snapshot = result.snapshot;
        const missing = result.withoutAgenda.length;
        summary.textContent =
            t('Mit Ablaufplan seit {date}', { date: formatDate(config.fromDate) }) +
            (missing ? t('; {count} ohne Ablaufplan fehlen im Katalog.', { count: missing }) : '.');
        const services = result.services.sort((a, b) => b.startDate.localeCompare(a.startDate));
        writePreviewCache(cacheScope, {
            savedAt: new Date().toISOString(),
            fromDate: config.fromDate,
            calendarNames: config.calendarNames,
            summary: summary.textContent ?? '',
            services,
            hiddenIds: services.filter(isHidden).map((service) => service.eventId),
            snapshot: result.snapshot,
        });
        return services;
    }

    type ServiceState = 'none' | 'open' | 'done';
    type StatusPart = { state: ServiceState; text: string };
    type Filter = 'all' | ServiceState | 'hidden';
    let filter: Filter = 'all';
    /** Services whose published state differs from the preview (A3). */
    let unpublished = new Set<number>();
    /** Recordings saved here since the last build; the preview does not show them yet. */
    const changedHere = new Set<number>();

    /** Hidden by the admin: not published, not counted, listed only under "Ausgeblendet". */
    function isHidden(service: CatalogService): boolean {
        // Before the store is read, the cached list is shown with what was hidden then.
        if (!recordingsLoaded) return cached?.hiddenIds?.includes(service.eventId) ?? false;
        return recordings.get(service.eventId)?.data.hidden === true;
    }

    /** The services that are not hidden: what is published, counted and searched for. */
    function listed(): CatalogService[] {
        return preview.filter((service) => !isHidden(service));
    }

    function videoIdOf(service: CatalogService): string | null {
        // Before the store is read, the cached list is shown with the video it was built with.
        if (!recordingsLoaded) return service.youtubeVideoId;
        return recordings.get(service.eventId)?.data.youtubeVideoId ?? null;
    }

    /** How far one mode's segments of a service are marked. */
    function modeState(service: CatalogService, mode: JukeboxMode): { done: boolean; text: string } {
        const segments = service.segments.filter((segment) => mode.kinds.includes(segment.kind));
        const timed = segments.filter((segment) => segment.timing).length;
        if (segments.length === 0 && mode.noneInPlan) return { done: false, text: mode.noneInPlan };
        if (timed === segments.length) return { done: true, text: t('{many} fertig', { many: mode.many }) };
        if (segments.length === 1 && mode.openOne) return { done: false, text: mode.openOne };
        return { done: false, text: t(mode.openCount, { timed, count: segments.length }) };
    }

    /** The state of a service, and what its status cell shows: one part per enabled mode while something is open. */
    function serviceState(service: CatalogService): { state: ServiceState; parts: StatusPart[]; notes: string[] } {
        if (!videoIdOf(service))
            return { state: 'none', parts: [{ state: 'none', text: t('Keine Aufnahme') }], notes: [] };
        const { modes } = currentOffer();
        const states = modes.map((id) => modeState(service, jukeboxMode(id)));
        // Counted is what listeners see (the enabled modes); another mode is only worth a note.
        const notes = MODE_IDS.filter((id) => !modes.includes(id))
            .map(jukeboxMode)
            .filter(
                (mode) =>
                    mode.noteWhenOff &&
                    !modeState(service, mode).done &&
                    service.segments.some((segment) => mode.kinds.includes(segment.kind)),
            )
            .map((mode) => mode.noteWhenOff!);
        if (states.every((entry) => entry.done))
            return { state: 'done', parts: [{ state: 'done', text: t('Fertig') }], notes };
        return {
            state: 'open',
            parts: states.map(({ done, text }) => ({ state: done ? 'done' : 'open', text })),
            notes,
        };
    }

    const PILL_TONE: Record<ServiceState, string> = { none: 'neutral', open: 'warning', done: 'success' };

    function pill(text: string, tone: string): HTMLElement {
        return el('span', { class: `admin-pill admin-pill-${tone}` }, text);
    }

    function isUnpublished(eventId: number): boolean {
        return unpublished.has(eventId) || changedHere.has(eventId);
    }

    function updatePublishState(): void {
        const count = new Set([...unpublished, ...changedHere]).size;
        publishState.hidden = false;
        publishState.className = `admin-pill admin-pill-${count ? 'warning' : 'success'}`;
        publishState.textContent = count
            ? count === 1
                ? t('1 Gottesdienst mit unveröffentlichten Änderungen')
                : t('{count} Gottesdienste mit unveröffentlichten Änderungen', { count })
            : t('Alles veröffentlicht');
        // P1: the publish button is the primary action only while there is something to publish.
        publishButton.className = `button ${count ? 'button-primary' : 'button-secondary'}`;
    }

    async function refreshPublishState(published?: ReturnType<typeof readPublished>): Promise<void> {
        unpublished = unpublishedEventIds(
            diffCatalog(await (published ?? readPublished(requireStore())), withoutHidden(preview, recordings)),
        );
        changedHere.clear();
        updatePublishState();
    }

    function renderFilters(): void {
        const shown = listed();
        const counts: Record<Filter, number> = {
            all: shown.length,
            none: 0,
            open: 0,
            done: 0,
            hidden: preview.length - shown.length,
        };
        for (const service of shown) counts[serviceState(service).state] += 1;
        // Nothing hidden (any more): the chip goes, and with it its selection.
        if (counts.hidden === 0 && filter === 'hidden') filter = 'all';
        const labels: Record<Filter, string> = {
            all: t('Alle'),
            none: t('Ohne Aufnahme'),
            open: t('Zeitmarken offen'),
            done: t('Fertig'),
            hidden: t('Ausgeblendet'),
        };
        filterBar.replaceChildren(
            ...(Object.keys(labels) as Filter[])
                .filter((key) => key !== 'hidden' || counts.hidden > 0)
                .map((key) => {
                    const chip = el(
                        'button',
                        { type: 'button', class: 'admin-chip', 'aria-pressed': String(filter === key) },
                        `${labels[key]} `,
                        el('span', { class: 'admin-chip-count' }, String(counts[key])),
                    );
                    chip.addEventListener('click', () => {
                        filter = key;
                        renderRows();
                    });
                    return chip;
                }),
        );
    }

    function messageRow(text: string): HTMLTableRowElement {
        return el('tr', { class: 'admin-message-row' }, el('td', { colspan: '5' }, text));
    }

    /** Re-renders the table; a recording field that is being typed in keeps its text and focus. */
    function renderRows(): void {
        const active = document.activeElement;
        const typing =
            active instanceof HTMLInputElement && tableBody.contains(active)
                ? { eventId: active.closest('tr')?.dataset.event, value: active.value }
                : null;
        renderAllRows();
        if (!typing?.eventId) return;
        const input = tableBody.querySelector<HTMLInputElement>(`tr[data-event="${typing.eventId}"] input`);
        if (!input) return;
        input.value = typing.value;
        input.focus({ preventScroll: true });
    }

    function renderAllRows(): void {
        renderFilters();
        const visible =
            filter === 'hidden'
                ? preview.filter(isHidden)
                : listed().filter((service) => filter === 'all' || serviceState(service).state === filter);
        if (visible.length === 0) {
            tableBody.replaceChildren(
                messageRow(
                    preview.length
                        ? t('Keine Gottesdienste in dieser Auswahl.')
                        : t('Keine Gottesdienste mit Ablaufplan im Zeitraum.'),
                ),
            );
            return;
        }
        tableBody.replaceChildren(...visible.map(serviceRow));
    }

    function serviceRow(service: CatalogService): HTMLTableRowElement {
        const input = el('input', {
            type: 'text',
            class: 'field-control',
            placeholder: 'https://youtu.be/…',
            'aria-label': t('Aufnahme {date}', { date: formatDate(service.date) }),
        });
        input.value = videoIdOf(service) ?? '';
        const state = el('span', { class: 'state' });
        const videoLink = el(
            'a',
            {
                class: 'admin-video-link',
                target: '_blank',
                rel: 'noopener noreferrer',
                title: t('Video auf YouTube öffnen'),
                'aria-label': t('Video vom {date} auf YouTube öffnen', { date: formatDate(service.date) }),
            },
            '↗',
        );
        const statusCell = el('td', { class: 'admin-status' });
        const edit = el('a', { href: options.editorHref(service.eventId) }, t('Bearbeiten'));
        const hidden = isHidden(service);
        const label = hidden
            ? t('Gottesdienst vom {date} wieder einblenden', { date: formatDate(service.date) })
            : t('Gottesdienst vom {date} ausblenden (z. B. ohne Aufnahme): nicht im Katalog, nicht gezählt', {
                  date: formatDate(service.date),
              });
        const hideButton = el('button', {
            type: 'button',
            class: 'button button-secondary button-icon admin-hide',
            'aria-label': label,
            title: label,
        });
        hideButton.innerHTML = icon(hidden ? 'eyeOff' : 'eye');
        hideButton.addEventListener('click', () => void toggleHidden(service, !hidden, hideButton));
        const row = el('tr', { 'data-event': String(service.eventId), class: hidden ? 'is-hidden' : '' });

        /** Updates status, link and button after a change, without rebuilding the row (keeps focus). */
        function refresh(): void {
            const current = serviceState(service);
            const pills = hidden
                ? [pill(t('Ausgeblendet'), 'neutral')]
                : current.parts.map((part) => pill(part.text, PILL_TONE[part.state]));
            statusCell.replaceChildren(...pills);
            if (!hidden) for (const note of current.notes) statusCell.append(el('span', { class: 'admin-note' }, note));
            if (isUnpublished(service.eventId)) {
                statusCell.append(
                    el('span', { class: 'admin-note admin-note-unpublished' }, t('Nicht veröffentlicht')),
                );
            }
            row.classList.toggle('is-unpublished', isUnpublished(service.eventId));
            const videoId = videoIdOf(service);
            videoLink.hidden = !videoId;
            if (videoId) videoLink.setAttribute('href', `https://www.youtube.com/watch?v=${videoId}`);
            const look = current.state === 'none' ? ' is-muted' : current.state === 'open' ? ' is-todo' : '';
            edit.className = `button button-secondary admin-edit${look}`;
        }

        input.addEventListener(
            'change',
            () =>
                void saveVideo(service, input, state).then(() => {
                    refresh();
                    renderFilters();
                }),
        );
        const suggestion = videoIdOf(service) ? undefined : suggestions.get(service.eventId);
        const suggestionBox = suggestion ? suggestionHint(service, suggestion, input, state) : null;
        refresh();
        row.append(
            el('td', { class: 'admin-date' }, formatDate(service.date)),
            el(
                'td',
                { class: 'admin-name' },
                options.ctBase
                    ? el(
                          'a',
                          {
                              href: serviceHref(options.ctBase, service.eventId, service.date),
                              target: '_blank',
                              rel: 'noopener',
                              title: t('Im Dienstplan von ChurchTools öffnen (neuer Tab)'),
                          },
                          service.name || t('Gottesdienst'),
                      )
                    : service.name,
            ),
            statusCell,
            el(
                'td',
                { class: 'admin-video' },
                el('div', { class: 'admin-video-row' }, input, videoLink),
                state,
                suggestionBox ?? '',
            ),
            el('td', { class: 'admin-action' }, el('div', { class: 'admin-action-row' }, edit, hideButton)),
        );
        return row;
    }

    async function toggleHidden(service: CatalogService, hide: boolean, button: HTMLButtonElement): Promise<void> {
        button.disabled = true;
        const name = `„${service.name || t('Gottesdienst')}“ ${formatDate(service.date)}`;
        try {
            const stored = await setServiceHidden(requireStore(), service.eventId, hide);
            if (stored) recordings.set(service.eventId, stored);
            else recordings.delete(service.eventId);
            changedHere.add(service.eventId);
            suggestions.delete(service.eventId);
            updatePublishState();
            renderRows();
            status.textContent = hide
                ? t(
                      '{name} ausgeblendet. Wieder einblenden unter „Ausgeblendet“; für Hörer weg nach „Katalog veröffentlichen“.',
                      { name },
                  )
                : t('{name} wieder eingeblendet. Für Hörer da nach „Katalog veröffentlichen“.', { name });
        } catch (error) {
            button.disabled = false;
            status.textContent = t('Fehler: {error}', { error: errorText(error) });
        }
    }

    function suggestionHint(
        service: CatalogService,
        suggestion: RecordingSuggestion,
        input: HTMLInputElement,
        state: HTMLElement,
    ): HTMLElement {
        const accept = el('button', { type: 'button', class: 'button button-secondary admin-accept' }, t('Übernehmen'));
        accept.addEventListener('click', () => {
            input.value = suggestion.videoId;
            void saveVideo(service, input, state, suggestion.title).then(() => {
                if (recordings.get(service.eventId)?.data.youtubeVideoId === suggestion.videoId) renderRows();
            });
        });
        const time = new Date(suggestion.videoTime).toLocaleString(locale(), {
            timeZone: timeZone(),
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
        return el(
            'div',
            { class: `admin-suggestion admin-suggestion-${suggestion.confidence}` },
            el('span', {}, t('Vorschlag: ')),
            el(
                'a',
                {
                    href: `https://www.youtube.com/watch?v=${suggestion.videoId}`,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                },
                suggestion.title || suggestion.videoId,
            ),
            el(
                'span',
                { class: 'admin-muted' },
                ` (${t(MATCHED_BY_LABELS[suggestion.matchedBy])}, ${time}, ${t(CONFIDENCE_LABELS[suggestion.confidence])}) `,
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
        return listed().filter((service) => !recordings.get(service.eventId)?.data.youtubeVideoId);
    }

    async function searchRecordings(): Promise<string> {
        const config = currentSettings();
        if (!youtubeReady()) throw new Error(t('Bitte zuerst Kanal und API-Schlüssel eintragen und speichern.'));
        const open = servicesWithoutRecording();
        if (open.length === 0) {
            suggestions = new Map();
            renderRows();
            acceptAllButton.hidden = true;
            return t('Alle Gottesdienste haben schon eine Aufnahme.');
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
        suggestions = suggestRecordings(open, videos, taken, { timeZone: timeZone() });
        renderRows();
        const sure = [...suggestions.values()].filter((suggestion) => suggestion.confidence === 'high').length;
        acceptAllButton.hidden = sure === 0;
        const missing = open.length - suggestions.size;
        return (
            t(
                '{videos} Videos im Kanal gelesen. {found} von {open} Gottesdiensten ohne Aufnahme haben einen Vorschlag',
                {
                    videos: videos.length,
                    found: suggestions.size,
                    open: open.length,
                },
            ) +
            (sure ? t(' ({sure} sicher)', { sure }) : '') +
            (missing ? t(', {missing} ohne Treffer (Link dort von Hand eintragen).', { missing }) : '.')
        );
    }

    async function runYouTube(label: string, task: () => Promise<string>, target = youtubeStatus): Promise<void> {
        setBusy(true);
        target.textContent = `${label} …`;
        try {
            target.textContent = await task();
        } catch (error) {
            target.textContent = t('{label} fehlgeschlagen: {error}', { label, error: errorText(error) });
        } finally {
            setBusy(false);
        }
    }

    async function saveVideo(
        service: CatalogService,
        input: HTMLInputElement,
        state: HTMLElement,
        videoTitle?: string,
    ): Promise<void> {
        const text = input.value.trim();
        const videoId = text ? parseYouTubeId(text) : null;
        if (text && !videoId) {
            input.setAttribute('aria-invalid', 'true');
            state.textContent = t('Kein YouTube-Link');
            return;
        }
        input.removeAttribute('aria-invalid');
        if ((recordings.get(service.eventId)?.data.youtubeVideoId ?? null) === videoId) return;
        state.textContent = t('Speichert …');
        try {
            // Time marks may have been saved in the editor (another tab, another admin) since
            // this page loaded: change the video on the entry as it is stored now.
            recordings = await readRecordings(requireStore());
            const existing = recordings.get(service.eventId);
            const entry: RecordingEntry = {
                version: 1,
                eventId: service.eventId,
                timings: {},
                ...existing?.data,
                youtubeVideoId: videoId,
                updatedAt: new Date().toISOString(),
            };
            // The title belongs to the old video; the editor fetches the new one when it needs it.
            delete entry.videoTitle;
            if (videoId && videoTitle?.trim()) entry.videoTitle = videoTitle.trim();
            recordings.set(service.eventId, await saveRecording(requireStore(), entry, existing));
            if (videoId) input.value = videoId;
            state.textContent = t('Gespeichert');
            changedHere.add(service.eventId);
            updatePublishState();
        } catch (error) {
            state.textContent = t('Fehler: {error}', { error: errorText(error) });
        }
    }

    async function run(label: string, task: () => Promise<string>, target = status): Promise<void> {
        setBusy(true);
        target.textContent = `${label} …`;
        try {
            target.textContent = await task();
        } catch (error) {
            target.textContent =
                error instanceof ModuleNotFoundError
                    ? `${error.message} ${t('Die Erweiterung muss mit diesem Schlüssel installiert sein (Entwicklung: VITE_KEY).')}`
                    : t('{label} fehlgeschlagen: {error}', { label, error: errorText(error) });
        } finally {
            setBusy(false);
        }
    }

    async function load(full = false): Promise<string> {
        // With the last visit's settings ChurchTools can be asked at once, next to the store.
        const guess = cached && !full ? cached : null;
        const early = guess ? startSource(guess, false) : null;
        early?.catch(() => undefined);
        store ??= await KvStore.open(options.kv, options.extensionKey);
        const published = readPublished(store);
        published.catch(() => undefined);
        [settings, recordings] = await Promise.all([readSettings(store), readRecordings(store)]);
        fromInput.value = currentSettings().fromDate;
        calendarsInput.value = currentSettings().calendarNames.join(', ');
        const offer = currentOffer();
        modeBoxes.forEach((box, index) => (box.checked = offer.modes.includes(MODE_IDS[index])));
        updateStartField(offer.start);
        musicInput.value = serviceNames(currentSettings()).musicServiceNames.join(', ');
        sermonInput.value = serviceNames(currentSettings()).sermonServiceNames.join(', ');
        timeZoneInput.value = timeZone();
        markStep.textContent = offer.modes.length === 1 ? jukeboxMode(offer.start).markStep : t('Zeitmarken setzen');
        channelInput.value = currentSettings().youtubeChannel ?? '';
        apiKeyInput.value = currentSettings().youtubeApiKey ?? '';
        youtubeSection.open = !youtubeReady();
        const started =
            early && guess && cacheMatches(guess, currentSettings().fromDate, currentSettings().calendarNames)
                ? early
                : undefined;
        recordingsLoaded = true;
        tableBody.removeAttribute('inert');
        if (cached && !cacheMatches(cached, currentSettings().fromDate, currentSettings().calendarNames)) {
            // Built with other settings (changed on another device): not this list.
            preview = [];
            summary.textContent = '';
        }
        cached = null;
        if (preview.length === 0) tableBody.replaceChildren(messageRow(t('Lädt Gottesdienste …')));
        // The last list with the current recordings, usable while ChurchTools is asked again.
        else renderRows();
        table.setAttribute('aria-busy', 'true');
        try {
            preview = await build(full, started);
        } catch (error) {
            if (preview.length === 0)
                tableBody.replaceChildren(messageRow(t('Gottesdienste konnten nicht geladen werden.')));
            throw error;
        } finally {
            table.removeAttribute('aria-busy');
        }
        renderRows();
        // Rendered again with the unpublished marks once the published catalog is read.
        await refreshPublishState(published);
        renderRows();
        if (youtubeReady() && servicesWithoutRecording().length > 0) {
            // Not awaited: the page is usable while YouTube answers; the buttons stay free.
            void searchRecordings()
                .then((text) => (youtubeStatus.textContent = text))
                .catch(
                    (error: unknown) =>
                        (youtubeStatus.textContent = t('{label} fehlgeschlagen: {error}', {
                            label: t('Aufnahmen suchen'),
                            error: errorText(error),
                        })),
                );
        }
        return '';
    }

    saveSettingsButton.addEventListener(
        'click',
        () =>
            void run(
                t('Einstellungen speichern'),
                async () => {
                    const names = calendarsInput.value
                        .split(',')
                        .map((name) => name.trim())
                        .filter(Boolean);
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromInput.value) || names.length === 0) {
                        throw new Error(t('Bitte ein Datum und mindestens einen Kalender angeben.'));
                    }
                    const zone = timeZoneInput.value.trim();
                    if (!isTimeZone(zone)) {
                        throw new Error(
                            t(
                                'Zeitzone nicht erkannt. Erwartet wird ein Name wie „Europe/Berlin“ oder „America/Chicago“.',
                            ),
                        );
                    }
                    const modes = checkedModes();
                    if (modes.length === 0) throw new Error(t('Bitte mindestens eines wählen, das Hörer finden.'));
                    const offer = offerOf({ focus: startSelect.value, modes });
                    const list = (input: HTMLInputElement) =>
                        input.value
                            .split(',')
                            .map((name) => name.trim())
                            .filter(Boolean);
                    // Stored from the first save on, so the dates don't depend on where an admin's browser is.
                    const { modes: _previous, ...kept } = currentSettings();
                    const next: JukeboxSettings = {
                        ...kept,
                        ...storedOffer(offer),
                        fromDate: fromInput.value,
                        calendarNames: names,
                        timeZone: zone,
                    };
                    const music = list(musicInput);
                    const sermon = list(sermonInput);
                    // Empty or the default: not stored, so the default applies.
                    if (music.length && music.join() !== DEFAULT_MUSIC_SERVICES.join()) next.musicServices = music;
                    else delete next.musicServices;
                    if (sermon.length && sermon.join() !== DEFAULT_SERMON_SERVICES.join()) next.sermonServices = sermon;
                    else delete next.sermonServices;
                    settings = await saveSettings(requireStore(), next, settings);
                    // Listeners can't read the settings: the modes take effect for them at once.
                    const offerChanged = await publishSiteInfo(requireStore(), offer);
                    await load();
                    return offerChanged
                        ? t('Einstellungen gespeichert. Hörer sehen jetzt {what}.', {
                              what: joinList(offer.modes.map((id) => jukeboxMode(id).many)),
                          })
                        : t('Einstellungen gespeichert.');
                },
                settingsStatus,
            ),
    );

    // The button reads every Ablaufplan again, also the older ones an ordinary visit takes over.
    reloadButton.addEventListener('click', () => void run(t('Laden'), () => load(true)));

    saveYouTubeButton.addEventListener(
        'click',
        () =>
            void runYouTube(
                t('Speichern'),
                async () => {
                    const channel = channelInput.value.trim();
                    const apiKey = apiKeyInput.value.trim();
                    if (channel && !parseChannel(channel)) {
                        throw new Error(
                            t('Kanal nicht erkannt. Erwartet @name, eine Kanal-ID (UC…) oder einen Kanal-Link.'),
                        );
                    }
                    const next: JukeboxSettings = { ...currentSettings() };
                    if (channel) next.youtubeChannel = channel;
                    else delete next.youtubeChannel;
                    if (apiKey) next.youtubeApiKey = apiKey;
                    else delete next.youtubeApiKey;
                    settings = await saveSettings(requireStore(), next, settings);
                    if (!youtubeReady()) return t('Gespeichert. Für die Suche fehlen noch Kanal oder Schlüssel.');
                    try {
                        return `${t('Gespeichert.')} ${await searchRecordings()}`;
                    } catch (error) {
                        return t('Gespeichert, aber die Suche ging nicht: {error}', { error: errorText(error) });
                    }
                },
                youtubeSetupStatus,
            ),
    );

    searchButton.addEventListener(
        'click',
        () => void runYouTube(t('Aufnahmen suchen'), searchRecordings, youtubeSetupStatus),
    );

    acceptAllButton.addEventListener(
        'click',
        () =>
            void runYouTube(t('Übernehmen'), async () => {
                let saved = 0;
                // As in saveVideo: work on what is stored now, not on the copy from page load.
                recordings = await readRecordings(requireStore());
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
                    if (suggestion.title.trim()) entry.videoTitle = suggestion.title.trim();
                    recordings.set(suggestion.eventId, await saveRecording(requireStore(), entry, existing));
                    changedHere.add(suggestion.eventId);
                    saved += 1;
                }
                updatePublishState();
                renderRows();
                acceptAllButton.hidden = true;
                return t(
                    '{saved} Aufnahmen übernommen. Für Hörer sichtbar nach „Katalog veröffentlichen“ oder beim Speichern der Zeitmarken.',
                    { saved },
                );
            }),
    );

    publishButton.addEventListener(
        'click',
        () =>
            void run(t('Veröffentlichen'), async () => {
                // Time marks may have been saved in the editor (another tab, another admin) since
                // this page loaded: publish what is stored now, not the copy from page load.
                recordings = await readRecordings(requireStore());
                // Publishing always works on every Ablaufplan as it is in ChurchTools now.
                preview = await build(true);
                renderRows();
                // Hidden services are left out; published ones that are hidden now are removed.
                const result = await publishCatalog(requireStore(), withoutHidden(preview, recordings));
                // Also after an import, the settings' modes reach listeners with the catalog.
                await publishSiteInfo(requireStore(), currentOffer());
                await refreshPublishState();
                renderRows();
                return t(
                    'Katalog veröffentlicht: {created} neu, {updated} geändert, {unchanged} unverändert, {removed} entfernt.',
                    {
                        created: result.created,
                        updated: result.updated,
                        unchanged: result.unchanged,
                        removed: result.removed,
                    },
                );
            }),
    );

    function describePlan(plan: BackupImportPlan): string {
        const created = plan.writes.filter((write) => !write.replaces).length;
        const replaced = plan.writes.length - created;
        return (
            t('{created} Gottesdienste neu, {replaced} überschrieben, {kept} behalten, {unchanged} gleich', {
                created,
                replaced,
                kept: plan.kept,
                unchanged: plan.unchanged,
            }) + (plan.settings ? t(', Einstellungen werden übernommen') : '')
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
            t('Sicherung vom {date}', {
                date: pendingBackup.exportedAt ? new Date(pendingBackup.exportedAt).toLocaleString(locale()) : '?',
            }) +
            (source.host ? ` (${source.host}, ${source.extensionKey})` : '') +
            t(', {count} Gottesdienste. Import würde: {plan}.', {
                count: pendingBackup.recordings.length,
                plan: describePlan(plan),
            }) +
            (importApply.hidden ? t(' Nichts zu tun.') : '');
    }

    exportButton.addEventListener(
        'click',
        () =>
            void run(
                t('Sicherung'),
                async () => {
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
                    return t('Sicherung heruntergeladen: {count} Gottesdienste.', { count: backup.recordings.length });
                },
                backupStatus,
            ),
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
                    error instanceof SyntaxError ? t('Die Datei ist kein gültiges JSON.') : errorText(error);
            });
    });

    importMode.addEventListener('change', showPlan);

    importApply.addEventListener(
        'click',
        () =>
            void run(
                t('Import'),
                async () => {
                    const target = requireStore();
                    recordings = await readRecordings(target);
                    const plan = currentPlan();
                    if (!plan) throw new Error(t('Bitte zuerst eine Sicherungsdatei wählen.'));
                    for (const { entry } of plan.writes) {
                        recordings.set(
                            entry.eventId,
                            await saveRecording(target, entry, recordings.get(entry.eventId)),
                        );
                    }
                    if (plan.settings) settings = await saveSettings(target, plan.settings, settings);
                    pendingBackup = null;
                    importFile.value = '';
                    importApply.hidden = true;
                    await load();
                    return t('Import fertig: {plan}. Jetzt „Katalog veröffentlichen“, damit Hörer es sehen.', {
                        plan: describePlan(plan),
                    });
                },
                backupStatus,
            ),
    );

    void run(t('Laden'), () => load());
    if (cached) {
        // Last visit's list at once; nothing in it can be changed until the store is read.
        preview = cached.services;
        summary.textContent = cached.summary;
        tableBody.setAttribute('inert', '');
        renderRows();
        const time = new Date(cached.savedAt).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
        status.textContent = t('Stand vom {time}, wird aktualisiert …', { time });
    }
}
