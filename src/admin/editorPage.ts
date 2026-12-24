import {
    autoSegmentKind,
    buildCatalogService,
    DEFAULT_SETTINGS,
    effectiveSegmentKind,
    isTimeableItem,
    itemTitle,
    sermonTitle,
    linkedSongIds,
    localDate,
    musicTeam,
    type CatalogSettings,
    type CtAgendaItemLike,
    type CtAgendaLike,
    type CtEventLike,
    type CtSongLike,
} from '../catalog/build';
import { getAgenda, getSongs, serviceIds, type CtApi } from '../catalog/ctSource';
import {
    MANUAL_KEY,
    SEGMENT_KIND_LABELS,
    SEGMENT_KINDS,
    type CatalogPerson,
    type ManualSegment,
    type RecordingEntry,
    type SegmentKind,
    type SegmentOverride,
} from '../catalog/types';
import { isCompleteDraft, timelineRange, type TimingDraft } from '../jukebox/editor/timings';
import { formatGainDb, MAX_GAIN_DB, MIN_GAIN_DB, normalizeGainDb } from '../jukebox/lib/gain';
import { YouTubeAdminPlayer } from '../jukebox/player/youtubeAdmin';
import { formatDate } from '../jukebox/ui/format';
import { icon } from '../jukebox/ui/icons';
import { initThemeToggle } from '../jukebox/ui/theme';
import { publishService, readRecordings, RecordingConflictError, saveRecordingChecked } from '../store/jukeboxData';
import { KvStore, ModuleNotFoundError, type KvClient, type StoredValue } from '../store/kv';
import { button, el, errorText } from './dom';
import { appName } from '../utils/appName';
import { serviceHref } from './serviceHref';
import { locale, t } from '../i18n/i18n';
export { serviceHref } from './serviceHref';
import { setPageTitle } from '../utils/pageTitle';
import {
    compareKeys,
    draftProblems,
    draftsFromEntry,
    editorShortcut,
    entryFromDrafts,
    formatClock,
    makeOverride,
    nextManualKey,
    orphanIds,
    parseTags,
    roundTenth,
} from './editorModel';
import { parseYouTubeId } from './youtubeId';
import {
    parseChapters,
    prefillMarks,
    type PrefillAnchor,
    type PrefillItem,
    type PrefillMark,
    type PrefillSource,
} from './prefill';
import { DEFAULT_JUKEBOX_SETTINGS, readSettings, serviceNames, timeZoneOf } from '../store/settings';
import { audioMarksFor, parseSegmentsFile, type AudioSuggestions } from './segmentsFile';
import { fetchVideo, type ChannelVideo } from '../youtube/dataApi';
import '../jukebox/styles/base.css';
import './admin.css';
import './editor.css';

export interface EditorOptions {
    api: CtApi;
    kv: KvClient;
    extensionKey: string;
    eventId: number;
    adminHref: string;
    jukeboxHref: string;
    /** ChurchTools' own address, for the link to the service planning. */
    ctBase: string;
}

interface Whoami {
    id: number;
    firstName?: string;
    lastName?: string;
}

type KindChoice = SegmentKind | 'none' | 'auto';

/**
 * Timing editor: for one service, the admin sets the recording, plays it and
 * marks start and end of each segment, sets kind and tags, and saves. Saving writes the
 * service's recording entry and republishes its catalog value, so listeners see it at once.
 */
export function mountEditor(app: HTMLElement, options: EditorOptions): void {
    const themeButton = el('button', { class: 'button button-header button-icon', type: 'button' });
    const backLink = el('a', { class: 'button button-header', href: options.adminHref }, t('Zur Verwaltung'));
    app.replaceChildren(
        el(
            'header',
            { class: 'site-header' },
            el(
                'div',
                { class: 'header-inner' },
                el('a', { class: 'brand', href: options.jukeboxHref, 'data-app-name': '' }, appName()),
                el('div', { class: 'header-actions' }, backLink, themeButton),
            ),
        ),
    );
    initThemeToggle(themeButton);
    const main = el('main', { class: 'admin editor' }, el('p', { class: 'admin-log' }, t('Lädt …')));
    app.append(main);

    void load(main, options).catch((error: unknown) => {
        main.replaceChildren(
            el(
                'p',
                { class: 'banner error-message' },
                error instanceof ModuleNotFoundError
                    ? error.message
                    : t('Der Editor konnte nicht geladen werden: {error}', { error: errorText(error) }),
            ),
        );
    });
}

async function load(main: HTMLElement, options: EditorOptions): Promise<void> {
    const { api, eventId } = options;
    const store = await KvStore.open(options.kv, options.extensionKey);
    const [recordings, event, agenda, me, settings] = await Promise.all([
        readRecordings(store),
        api.get<CtEventLike>(`/events/${eventId}`, { include: 'eventServices' }),
        getAgenda(api, eventId),
        api.get<Whoami>('/whoami'),
        readSettings(store),
    ]);
    const names = serviceNames(settings?.data ?? DEFAULT_JUKEBOX_SETTINGS);
    const [musicIds, sermonIds] = await serviceIds(api, [names.musicServiceNames, names.sermonServiceNames]);
    const catalogSettings: CatalogSettings = {
        ...DEFAULT_SETTINGS,
        ...names,
        musicServiceIds: musicIds,
        sermonServiceIds: sermonIds,
        timeZone: timeZoneOf(settings?.data),
    };
    if (!agenda) {
        main.replaceChildren(
            el(
                'p',
                { class: 'banner error-message' },
                t('Dieser Gottesdienst hat keinen Ablaufplan. Bitte zuerst in ChurchTools anlegen.'),
            ),
        );
        return;
    }
    const songsById = await getSongs(api, linkedSongIds(agenda, recordings.get(eventId)?.data));
    const by = {
        personId: me.id,
        name: [me.firstName, me.lastName].filter(Boolean).join(' ') || t('Person {id}', { id: me.id }),
    };
    new Editor(main, options, store, {
        event,
        agenda,
        songsById,
        loaded: recordings.get(eventId),
        by,
        settings: catalogSettings,
    });
}

interface EditorData {
    event: CtEventLike;
    agenda: CtAgendaLike;
    songsById: Map<number, CtSongLike>;
    loaded: StoredValue<RecordingEntry> | undefined;
    by: { personId: number; name: string };
    /** Dienst names and ids from the Einstellungen. */
    settings: CatalogSettings;
}

class Editor {
    private readonly options: EditorOptions;
    private readonly store: KvStore;
    private readonly data: EditorData;
    private items: CtAgendaItemLike[];
    private itemIds: Set<number>;

    private loaded: StoredValue<RecordingEntry> | undefined;
    private videoId: string | null;
    /** YouTube title of the service video (fallback title for sermons). */
    private videoTitle: string | undefined;
    /** Sermons whose title field was pre-filled from the video in this visit. */
    private readonly prefilledTitles = new Set<number>();
    /** By segment key: agenda item id ("123") or hand-added segment ("m1"). */
    private drafts: Map<string, TimingDraft>;
    private overrides: Map<number, SegmentOverride>;
    private manual: Map<string, ManualSegment>;
    private selectedKey: string | null = null;
    private dirty = false;
    private busy = false;
    private timelineMode: 'song' | 'full' = 'song';
    private scrubbing = false;
    private player: YouTubeAdminPlayer | null = null;
    private playerReady = false;
    private shownPlaying: boolean | null = null;
    /** Segments whose marks were pre-filled and not yet checked by the admin. */
    private suggested = new Set<string>();
    private videoInfo = new Map<string, ChannelVideo | null>();

    // Elements
    private readonly videoInput = el('input', {
        type: 'text',
        class: 'field-control',
        placeholder: 'https://youtu.be/… oder Video-ID',
        id: 'editor-video',
    });
    private readonly videoState = el('span', { class: 'admin-muted' });
    private readonly playerBox = el('div', { class: 'editor-player-box' });
    private readonly timeline = el('input', {
        type: 'range',
        min: '0',
        max: '1',
        step: '0.1',
        value: '0',
        class: 'editor-timeline',
        'aria-label': t('Position in der Aufnahme'),
    });
    private readonly timelineStart = el('span', {}, '00:00');
    private readonly timelineEnd = el('span', {}, '00:00');
    private readonly timelineLabel = el('span', {}, t('Aufnahme'));
    private readonly timelineModeButton = button(t('Ganze Aufnahme'), 'secondary', 'editor-small');
    private readonly currentTime = el('output', { class: 'editor-clock' }, '00:00,0');
    private readonly playButton = el('button', {
        type: 'button',
        class: 'button button-secondary button-icon button-play',
    });
    private readonly backButton = button('−5 s');
    private readonly forwardButton = button('+5 s');
    private readonly selectedTitle = el('h2', { class: 'editor-selected-title' });
    private readonly selectedMeta = el('p', { class: 'admin-muted editor-selected-meta' });
    private readonly kindSelect = el('select', { class: 'field-control', id: 'editor-kind' });
    private readonly tagsInput = el('input', {
        type: 'text',
        class: 'field-control',
        id: 'editor-tags',
        placeholder: t('z. B. ostern, taufe'),
    });
    private readonly titleInput = el('input', { type: 'text', class: 'field-control', id: 'editor-title' });
    private readonly titleField = el(
        'label',
        { for: 'editor-title', class: 'editor-wide' },
        t('Titel'),
        this.titleInput,
    );
    private readonly songSearch = el('input', {
        type: 'search',
        class: 'field-control',
        id: 'editor-song-search',
        placeholder: t('Lied aus der Datenbank suchen'),
        autocomplete: 'off',
    });
    private readonly songLinked = el('span', { class: 'admin-muted' });
    private readonly songUnlink = button(t('Verknüpfung lösen'), 'secondary', 'editor-small');
    private readonly songResults = el('ul', { class: 'editor-song-results' });
    private readonly songBlock = el(
        'div',
        { class: 'editor-song' },
        el('label', { for: 'editor-song-search' }, t('Lied verknüpfen (Name, CCLI)'), this.songSearch),
        el('div', { class: 'editor-song-linked' }, this.songLinked, this.songUnlink),
        this.songResults,
    );
    private searchTimer: number | undefined;
    private readonly splitButton = button(t('Teilen: weiteren Teil anlegen'), 'secondary', 'editor-small');
    private readonly deleteManualButton = button(t('Abschnitt entfernen'), 'secondary', 'editor-small');
    private readonly addButton = button(t('Abschnitt hinzufügen'));
    private team: CatalogPerson[] = [];
    private readonly hiddenBox = el('input', { type: 'checkbox', id: 'editor-hidden' });
    private readonly hiddenField = el(
        'label',
        { for: 'editor-hidden', class: 'editor-hidden-field' },
        this.hiddenBox,
        t('In der Jukebox ausblenden (z. B. Tonproblem). Zeitmarken und Angaben bleiben gespeichert.'),
    );
    private readonly teamBox = el('div', { class: 'editor-team-list' });
    private readonly teamLegend = el('legend', {}, t('Mitwirkende (Dienst „Musik“)'));
    private readonly teamBlock = el(
        'fieldset',
        { class: 'editor-team' },
        this.teamLegend,
        this.teamBox,
        el(
            'p',
            { class: 'admin-muted editor-hint' },
            t('Wer bei diesem Abschnitt nicht gespielt hat, abwählen. Die Jukebox filtert danach.'),
        ),
    );
    private readonly reloadAgendaButton = button(t('Ablauf neu laden'));
    private readonly prefillButton = button(t('Zeitmarken vorschlagen'));
    private readonly dropSuggestionsButton = button(t('Ungeprüfte Vorschläge verwerfen'), 'secondary', 'editor-small');
    private readonly acceptSuggestionButton = button(t('Vorschlag passt'), 'secondary', 'editor-small editor-accent');
    private readonly suggestionSource = el('span', {}, '');
    private readonly suggestionNote = el(
        'p',
        { class: 'editor-suggestion-note' },
        this.suggestionSource,
        t(' Anhören, mit S/E oder den Pfeil-Knöpfen korrigieren, oder bestätigen: '),
        this.acceptSuggestionButton,
    );
    /** Suggested keys that came from the audio analysis (the rest are planned-time guesses). */
    private readonly fromAudio = new Set<string>();
    /** Loaded segment finder file, if any. */
    private audio: AudioSuggestions | null = null;
    private readonly segmentsInput = el('input', { type: 'file', accept: 'application/json,.json', hidden: '' });
    private readonly segmentsButton = button(t('Vorschläge aus Datei laden'));
    /** The local script itself, served with the extension (scripts/bundle-segment-finder.mjs). */
    private readonly scriptLink = el(
        'a',
        { href: `${import.meta.env.BASE_URL}segment-finder.zip`, download: 'segment-finder.zip' },
        t('Skript herunterladen'),
    );
    private readonly startValue = el('strong', { class: 'editor-mark-value' }, '–');
    private readonly endValue = el('strong', { class: 'editor-mark-value' }, '–');
    private readonly markStart = button(t('Setzen (S)'), 'secondary', 'editor-accent');
    private readonly markEnd = button(t('Setzen (E)'), 'secondary', 'editor-accent');
    private readonly playFromStart = el(
        'button',
        {
            type: 'button',
            class: 'button button-secondary editor-listen',
            title: t('Ab Start'),
            'aria-label': t('Ab Start anhören'),
        },
        '▶',
    );
    private readonly playBeforeEnd = el(
        'button',
        {
            type: 'button',
            class: 'button button-secondary editor-listen',
            title: t('Vor dem Ende'),
            'aria-label': t('Vor dem Ende anhören'),
        },
        '▶',
    );
    private readonly previousButton = el(
        'button',
        {
            type: 'button',
            class: 'button button-secondary editor-step',
            title: t('Voriger Abschnitt (↑)'),
            'aria-label': t('Voriger Abschnitt'),
        },
        '‹',
    );
    private readonly nextButton = el(
        'button',
        {
            type: 'button',
            class: 'button button-secondary editor-step',
            title: t('Nächster Abschnitt (↓)'),
            'aria-label': t('Nächster Abschnitt'),
        },
        '›',
    );
    private readonly progressText = el('p', { class: 'editor-progress' });
    private readonly moreOptions = el('details', { class: 'editor-more' });
    private readonly nudgeButtons: HTMLButtonElement[] = [];
    private readonly durationText = el('p', { class: 'admin-muted' });
    private readonly gainSlider = el('input', {
        type: 'range',
        min: String(MIN_GAIN_DB),
        max: String(MAX_GAIN_DB),
        step: '0.5',
        value: '0',
        id: 'editor-gain',
    });
    private readonly gainValue = el('output', {}, '0 dB');
    private readonly gainReset = button('0 dB', 'secondary', 'editor-small');
    private readonly clearButton = button(t('Zeitmarke löschen'), 'secondary', 'editor-small');
    private readonly itemList = el('ol', { class: 'editor-items' });
    private readonly orphanCard = el('section', { class: 'card editor-orphans' });
    private readonly status = el('p', { class: 'admin-log', role: 'status' });
    private readonly saveButton = button(t('Speichern und veröffentlichen'), 'primary');
    private readonly forceButton = button(t('Trotzdem speichern'));
    private readonly discardButton = button(t('Änderungen verwerfen'));
    private readonly discardYes = button(t('Ja, verwerfen'), 'secondary', 'editor-danger');
    private readonly discardNo = button(t('Abbrechen'));
    /** Inline confirmation instead of a browser dialog (E6). */
    private readonly discardConfirm = el(
        'div',
        { class: 'editor-confirm', role: 'group', 'aria-label': t('Verwerfen bestätigen'), hidden: '' },
        el('span', {}, t('Wirklich verwerfen?')),
        this.discardYes,
        this.discardNo,
    );
    private readonly dirtyMark = el('span', { class: 'editor-dirty' });

    constructor(main: HTMLElement, options: EditorOptions, store: KvStore, data: EditorData) {
        this.options = options;
        this.store = store;
        this.data = data;
        this.teamLegend.textContent = t('Mitwirkende (Dienst „{names}“)', {
            names: data.settings.musicServiceNames.join('“, „'),
        });
        this.items = [...data.agenda.items].sort((a, b) => a.position - b.position);
        this.itemIds = new Set(this.items.map((item) => item.id));
        this.loaded = data.loaded;
        this.videoId = data.loaded?.data.youtubeVideoId ?? null;
        this.videoTitle = data.loaded?.data.videoTitle;
        this.drafts = draftsFromEntry(data.loaded?.data);
        this.overrides = this.overridesFrom(data.loaded?.data);
        this.manual = this.manualFrom(data.loaded?.data);
        this.selectedKey = this.firstSegmentKey();
        this.team = this.computeTeam();
        this.build(main);
        this.bind();
        this.renderAll();
        void this.loadVideoTitle();
        this.player = new YouTubeAdminPlayer(
            this.playerBox,
            () => {
                this.playerReady = true;
                this.loadSelectedVideo();
                this.renderControls();
            },
            (message) => this.setStatus(message, true),
        );
        this.loadSelectedVideo();
        window.setInterval(() => this.tick(), 250);
    }

    private audioConfidence(key: string): string {
        const confidence = this.audio?.items[key]?.confidence;
        return confidence === 'high' ? 'sicher' : confidence === 'medium' ? 'wahrscheinlich' : 'unsicher';
    }

    /** Reads a segment finder result file and fills its marks in as suggestions (see segmentsFile.ts). */
    private async loadSegmentsFile(file: File): Promise<void> {
        try {
            this.audio = parseSegmentsFile(JSON.parse(await file.text()), this.options.eventId, this.videoId);
        } catch (error) {
            this.setStatus(
                error instanceof SyntaxError ? t('Datei nicht verwendbar: kein gültiges JSON.') : errorText(error),
                true,
            );
            return;
        } finally {
            this.segmentsInput.value = '';
        }
        await this.prefill();
    }

    private overridesFrom(entry: RecordingEntry | undefined): Map<number, SegmentOverride> {
        return new Map(Object.entries(entry?.segments ?? {}).map(([key, value]) => [Number(key), { ...value }]));
    }

    private computeTeam(): CatalogPerson[] {
        return musicTeam(this.data.event, this.data.agenda, this.data.settings);
    }

    private isHidden(key: string | null): boolean {
        if (key === null) return false;
        return Boolean(this.manual.get(key)?.hidden ?? this.overrides.get(Number(key))?.hidden);
    }

    /** Person ids deselected for the selected segment. */
    private withoutOf(key: string | null): number[] {
        if (key === null) return [];
        return this.manual.get(key)?.without ?? this.overrides.get(Number(key))?.without ?? [];
    }

    private manualFrom(entry: RecordingEntry | undefined): Map<string, ManualSegment> {
        return new Map(Object.entries(entry?.manual ?? {}).map(([key, value]) => [key, { ...value }]));
    }

    private firstSegmentKey(): string | null {
        const keys = this.segmentKeys();
        return keys.find((key) => !this.drafts.has(key)) ?? keys[0] ?? null;
    }

    // ---------- Layout ----------

    private build(main: HTMLElement): void {
        const { event } = this.data;
        const date = event.startDate ? formatDate(localDate(event.startDate, this.data.settings.timeZone)) : '';
        setPageTitle(t('{date} bearbeiten', { date }));
        this.playButton.innerHTML = icon('play');
        this.playButton.setAttribute('aria-label', t('Abspielen'));
        this.playButton.addEventListener('click', () => this.togglePlay());
        for (const kind of ['auto', ...SEGMENT_KINDS, 'none'] as const) {
            this.kindSelect.append(
                el(
                    'option',
                    { value: kind },
                    kind === 'none'
                        ? t('Kein Abschnitt')
                        : kind === 'auto'
                          ? t('Automatisch')
                          : SEGMENT_KIND_LABELS[kind],
                ),
            );
        }
        const nudgeRow = (which: 'startSec' | 'endSec') =>
            el(
                'div',
                {
                    class: 'editor-nudges',
                    role: 'group',
                    'aria-label': which === 'startSec' ? t('Start verschieben') : t('Ende verschieben'),
                },
                ...[-5, -1, -0.5, 0.5, 1, 5].map((offset) => {
                    const label = `${offset > 0 ? '+' : '−'}${Math.abs(offset).toLocaleString(locale())}`;
                    const nudge = button(label, 'secondary', 'editor-small');
                    nudge.title =
                        which === 'startSec'
                            ? t('Start um {offset} s verschieben', { offset: label })
                            : t('Ende um {offset} s verschieben', { offset: label });
                    nudge.addEventListener('click', () => this.nudge(which, offset));
                    this.nudgeButtons.push(nudge);
                    return nudge;
                }),
            );

        const field = (id: string, label: string, control: HTMLElement) => el('label', { for: id }, label, control);
        const markColumn = (
            label: string,
            value: HTMLElement,
            set: HTMLButtonElement,
            listen: HTMLButtonElement,
            which: 'startSec' | 'endSec',
        ) =>
            el(
                'div',
                { class: 'editor-mark' },
                el('span', { class: 'editor-mark-label' }, label),
                value,
                el('div', { class: 'editor-mark-buttons' }, set, listen),
                nudgeRow(which),
            );
        const tool = (control: HTMLElement, ...text: Array<Node | string>) =>
            el('div', { class: 'editor-tool' }, control, el('p', { class: 'admin-hint' }, ...text));
        this.moreOptions.append(
            el('summary', {}, t('Weitere Optionen')),
            el(
                'div',
                { class: 'editor-more-body' },
                el(
                    'div',
                    { class: 'editor-gain' },
                    el('label', { for: 'editor-gain' }, t('Pegel-Ausgleich')),
                    this.gainSlider,
                    this.gainValue,
                    this.gainReset,
                ),
                el(
                    'p',
                    { class: 'admin-hint' },
                    t(
                        'Macht diesen Abschnitt leiser, damit Aufnahmen ähnlich laut klingen; der Player hier spielt mit diesem Pegel.',
                    ),
                ),
                this.hiddenField,
                el('div', { class: 'admin-actions' }, this.clearButton, this.splitButton, this.deleteManualButton),
            ),
        );
        const ctLink = el(
            'a',
            {
                href: serviceHref(
                    this.options.ctBase,
                    this.options.eventId,
                    event.startDate ? localDate(event.startDate, this.data.settings.timeZone) : '',
                ),
                target: '_blank',
                rel: 'noopener',
                class: 'editor-ct-link',
                title: t('Öffnet in einem neuen Tab. Nach Änderungen dort hier unter „Mehr“ „Ablauf neu laden“.'),
            },
            t('Ablaufplan in ChurchTools ↗'),
        );

        main.replaceChildren(
            el(
                'section',
                { class: 'card editor-head' },
                el('a', { class: 'editor-breadcrumb', href: this.options.adminHref }, t('‹ Verwaltung')),
                el('h1', {}, `${date} · ${event.name ?? t('Gottesdienst')}`),
                el(
                    'div',
                    { class: 'editor-head-row' },
                    el(
                        'label',
                        { for: 'editor-video', class: 'editor-video-label' },
                        t('YouTube-Aufnahme'),
                        this.videoInput,
                    ),
                    ctLink,
                ),
                this.videoState,
            ),
            el(
                'div',
                { class: 'editor-layout' },
                el(
                    'div',
                    { class: 'editor-main' },
                    el(
                        'section',
                        { class: 'card editor-player-card', 'aria-label': t('Aufnahme') },
                        el('div', { class: 'editor-player' }, this.playerBox),
                        el(
                            'div',
                            { class: 'editor-timeline-block' },
                            this.timeline,
                            el(
                                'div',
                                { class: 'editor-timeline-ends' },
                                this.timelineStart,
                                this.timelineLabel,
                                this.timelineEnd,
                            ),
                        ),
                        el(
                            'div',
                            { class: 'editor-transport' },
                            el(
                                'div',
                                { class: 'button-group', role: 'group', 'aria-label': t('Wiedergabe') },
                                this.backButton,
                                this.playButton,
                                this.forwardButton,
                            ),
                            this.currentTime,
                            this.timelineModeButton,
                        ),
                        el(
                            'p',
                            { class: 'admin-muted editor-keys' },
                            t('Leertaste ▶ · ←/→ 5 s (⇧ 1 s) · S Start · E Ende · ↑/↓ Abschnitt'),
                        ),
                    ),
                    el(
                        'section',
                        { class: 'card editor-marks', 'aria-label': t('Zeitmarke') },
                        el(
                            'div',
                            { class: 'editor-marks-head' },
                            this.previousButton,
                            el('div', { class: 'editor-marks-title' }, this.selectedTitle, this.selectedMeta),
                            this.nextButton,
                        ),
                        el(
                            'div',
                            { class: 'editor-mark-columns' },
                            markColumn(t('Start'), this.startValue, this.markStart, this.playFromStart, 'startSec'),
                            markColumn(t('Ende'), this.endValue, this.markEnd, this.playBeforeEnd, 'endSec'),
                        ),
                        this.durationText,
                        this.suggestionNote,
                    ),
                ),
                el(
                    'section',
                    { class: 'card editor-list' },
                    el('div', { class: 'editor-list-head' }, el('h2', {}, t('Ablaufplan')), this.progressText),
                    el('div', { class: 'admin-actions' }, this.prefillButton, this.dropSuggestionsButton),
                    el(
                        'details',
                        { class: 'editor-more editor-tools' },
                        el('summary', {}, t('Mehr')),
                        el(
                            'div',
                            { class: 'editor-more-body' },
                            el(
                                'p',
                                { class: 'admin-hint' },
                                t(
                                    '„Zeitmarken vorschlagen“ setzt Start und Ende aller Abschnitte ohne Zeitmarke nach Kapitelmarken oder geplanten Zeiten; am genauesten, wenn das erste Lied markiert ist.',
                                ),
                            ),
                            tool(
                                this.segmentsButton,
                                t('Nimmt die Audio-Analyse des Segment-Finders (…segments.json vom PC; '),
                                this.scriptLink,
                                t(', entpacken, setup.bat starten, Anleitung in README.md).'),
                            ),
                            this.segmentsInput,
                            tool(
                                this.reloadAgendaButton,
                                t('Nach Änderungen am Ablaufplan in ChurchTools; ungespeicherte Marken bleiben.'),
                            ),
                            tool(
                                this.addButton,
                                t(
                                    'Für Abschnitte, die nicht im Ablauf stehen. Einen Ablaufpunkt mit mehreren Liedern unter „Weitere Optionen“ teilen.',
                                ),
                            ),
                        ),
                    ),
                    this.itemList,
                ),
            ),
            this.orphanCard,
            el(
                'section',
                { class: 'card editor-details' },
                el('h2', {}, t('Angaben zum Abschnitt')),
                el(
                    'div',
                    { class: 'editor-fields' },
                    this.titleField,
                    field('editor-kind', t('Art'), this.kindSelect),
                    field('editor-tags', t('Tags (Komma-getrennt)'), this.tagsInput),
                ),
                this.songBlock,
                this.teamBlock,
                this.moreOptions,
            ),
            el(
                'section',
                { class: 'editor-savebar' },
                this.saveButton,
                this.forceButton,
                this.discardButton,
                this.discardConfirm,
                this.dirtyMark,
                this.status,
            ),
        );
        this.forceButton.hidden = true;
    }

    private bind(): void {
        this.videoInput.addEventListener('change', () => this.changeVideo());
        this.backButton.addEventListener('click', () => this.player?.seekBy(-5));
        this.forwardButton.addEventListener('click', () => this.player?.seekBy(5));
        this.markStart.addEventListener('click', () => this.mark('startSec'));
        this.markEnd.addEventListener('click', () => this.mark('endSec'));
        this.playFromStart.addEventListener('click', () => this.playFrom('startSec'));
        this.playBeforeEnd.addEventListener('click', () => this.playFrom('endSec'));
        this.kindSelect.addEventListener('change', () => this.updateOverride());
        this.tagsInput.addEventListener('change', () => this.updateOverride());
        this.hiddenBox.addEventListener('change', () => this.updateOverride());
        this.gainSlider.addEventListener('input', () => this.setGain(Number(this.gainSlider.value)));
        this.gainReset.addEventListener('click', () => this.setGain(0));
        this.clearButton.addEventListener('click', () => this.clearTiming());
        this.titleInput.addEventListener('input', () => this.updateTitle());

        this.songSearch.addEventListener('input', () => this.searchSongs());
        this.songUnlink.addEventListener('click', () => this.linkSong(null));
        this.splitButton.addEventListener('click', () => this.splitSelected());
        this.deleteManualButton.addEventListener('click', () => this.deleteManual());
        this.addButton.addEventListener('click', () => this.addManual());
        this.reloadAgendaButton.addEventListener('click', () => void this.reloadAgenda());
        this.prefillButton.addEventListener('click', () => void this.prefill());
        this.segmentsButton.addEventListener('click', () => this.segmentsInput.click());
        this.segmentsInput.addEventListener('change', () => {
            const file = this.segmentsInput.files?.[0];
            if (file) void this.loadSegmentsFile(file);
        });
        this.dropSuggestionsButton.addEventListener('click', () => this.dropSuggestions());
        this.acceptSuggestionButton.addEventListener('click', () => this.checkSuggestion(true));
        this.saveButton.addEventListener('click', () => void this.save(false));
        this.forceButton.addEventListener('click', () => void this.save(true));
        this.discardButton.addEventListener('click', () => {
            if (!this.dirty) {
                void this.reload();
                return;
            }
            this.showDiscardConfirm(true);
            this.discardNo.focus();
        });
        this.discardYes.addEventListener('click', () => {
            this.showDiscardConfirm(false);
            void this.reload();
        });
        this.discardNo.addEventListener('click', () => {
            this.showDiscardConfirm(false);
            this.discardButton.focus();
        });
        this.previousButton.addEventListener('click', () => this.step(-1));
        this.nextButton.addEventListener('click', () => this.step(1));
        this.timeline.addEventListener('input', () => {
            this.scrubbing = true;
            this.currentTime.textContent = formatClock(Number(this.timeline.value), true);
        });
        this.timeline.addEventListener('change', () => {
            this.player?.seekTo(Number(this.timeline.value));
            this.scrubbing = false;
        });
        this.timelineModeButton.addEventListener('click', () => {
            this.timelineMode = this.timelineMode === 'song' ? 'full' : 'song';
            this.renderTimeline();
        });
        window.addEventListener('keydown', (event) => {
            if (event.defaultPrevented) return;
            const target = event.target instanceof HTMLElement ? event.target : null;
            const shortcut = editorShortcut({
                key: event.key,
                shiftKey: event.shiftKey,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                altKey: event.altKey,
                // Items in the list are only selected by click; keys still drive the player there.
                targetTag: target?.classList.contains('editor-item-button') ? 'LI' : target?.tagName,
                targetEditable: target?.isContentEditable,
            });
            if (!shortcut) return;
            event.preventDefault();
            switch (shortcut.action) {
                case 'toggle-play':
                    this.togglePlay();
                    break;
                case 'seek':
                    this.player?.seekBy(shortcut.seconds ?? 0);
                    break;
                case 'mark-start':
                    this.mark('startSec');
                    break;
                case 'mark-end':
                    this.mark('endSec');
                    break;
                case 'next-item':
                case 'previous-item':
                    this.step(shortcut.action === 'next-item' ? 1 : -1);
                    break;
            }
        });
        window.addEventListener('beforeunload', (event) => {
            if (!this.dirty) return;
            event.preventDefault();
            event.returnValue = '';
        });
    }

    // ---------- State helpers ----------

    private item(key: string | null): CtAgendaItemLike | undefined {
        if (key === null || MANUAL_KEY.test(key)) return undefined;
        return this.items.find((item) => String(item.id) === key);
    }

    private isManual(key: string | null): key is string {
        return key !== null && this.manual.has(key);
    }

    private kindOf(key: string): SegmentKind | null {
        const manual = this.manual.get(key);
        if (manual) return manual.kind;
        const item = this.item(key);
        return item
            ? effectiveSegmentKind(item, this.overrides.get(item.id), this.data.settings.sermonServiceNames)
            : null;
    }

    private titleOf = (key: string): string => {
        const manual = this.manual.get(key);
        if (manual) {
            const song = manual.songId !== undefined ? this.data.songsById.get(manual.songId) : undefined;
            return manual.title.trim() || song?.name || t('(ohne Titel)');
        }
        const item = this.item(key);
        if (!item) return t('Ablaufpunkt {id}', { id: key });
        const override = this.overrides.get(item.id);
        const chosen = override?.songId !== undefined ? this.data.songsById.get(override.songId)?.name : undefined;
        return override?.title || chosen || this.automaticTitle(item) || t('(ohne Titel)');
    };

    /** The title an agenda item gets without the admin's title or song link. */
    private automaticTitle(item: CtAgendaItemLike): string {
        return this.kindOf(String(item.id)) === 'sermon'
            ? sermonTitle(item, this.data.settings.sermonServiceNames)
            : itemTitle(item, this.data.songsById);
    }

    /** Fetches the video's YouTube title once (needs the API key in Verwaltung); offered as sermon title. */
    private async loadVideoTitle(): Promise<void> {
        const videoId = this.videoId;
        if (!videoId || this.videoTitle) return;
        if (!this.segmentKeys().some((key) => this.kindOf(key) === 'sermon')) return;
        const { info } = await this.serviceVideoInfo();
        if (!info?.title || this.videoId !== videoId || this.videoTitle) return;
        this.videoTitle = info.title;
        this.renderAll();
    }

    private startOf(key: string): number {
        return this.drafts.get(key)?.startSec ?? Number.POSITIVE_INFINITY;
    }

    /** Further parts of an agenda item, by start time. */
    private partsOf(itemId: number): string[] {
        return [...this.manual]
            .filter(([, manual]) => manual.parentAgendaItemId === itemId)
            .map(([key]) => key)
            .sort((a, b) => this.startOf(a) - this.startOf(b) || compareKeys(a, b));
    }

    /** Hand-added segments that belong to no (existing) agenda item, by start time. */
    private freeManualKeys(): string[] {
        return [...this.manual]
            .filter(
                ([, manual]) => manual.parentAgendaItemId === undefined || !this.itemIds.has(manual.parentAgendaItemId),
            )
            .map(([key]) => key)
            .sort((a, b) => this.startOf(a) - this.startOf(b) || compareKeys(a, b));
    }

    /** All segments in list order, for ↑/↓. */
    private segmentKeys(): string[] {
        const keys: string[] = [];
        for (const item of this.items) {
            if (this.kindOf(String(item.id))) keys.push(String(item.id));
            keys.push(...this.partsOf(item.id));
        }
        return [...keys, ...this.freeManualKeys()];
    }

    /** The draft of the selected segment, created on first use with the service's video. */
    private draft(create = false): TimingDraft | null {
        if (this.selectedKey === null) return null;
        let draft = this.drafts.get(this.selectedKey);
        if (!draft && create) {
            draft = { youtubeVideoId: this.videoId ?? '', startSec: null, endSec: null, gainDb: 0 };
            this.drafts.set(this.selectedKey, draft);
        }
        return draft ?? null;
    }

    private selectedVideo(): string {
        return this.draft()?.youtubeVideoId || this.videoId || '';
    }

    private markDirty(): void {
        this.dirty = true;
        this.renderSaveBar();
    }

    /** The save bar's button row turns into "Wirklich verwerfen? Ja / Abbrechen" and back. */
    private showDiscardConfirm(show: boolean): void {
        this.discardConfirm.hidden = !show;
        this.discardConfirm.parentElement?.classList.toggle('is-confirming', show);
    }

    /** Gain or "hidden" set: the collapsed options must not hide that. */
    private needsMoreOptions(): boolean {
        return this.isHidden(this.selectedKey) || normalizeGainDb(this.draft()?.gainDb) !== 0;
    }

    private setStatus(text: string, isError = false): void {
        this.status.textContent = text;
        this.status.classList.toggle('is-error', isError);
    }

    // ---------- Actions ----------

    private changeVideo(): void {
        const text = this.videoInput.value.trim();
        const next = text ? parseYouTubeId(text) : null;
        if (text && !next) {
            this.videoInput.setAttribute('aria-invalid', 'true');
            this.videoState.textContent = t('Kein gültiger YouTube-Link.');
            return;
        }
        this.videoInput.removeAttribute('aria-invalid');
        if (next === this.videoId) return;
        const previous = this.videoId;
        let moved = 0;
        // Marks made in the old service video most likely were meant for this one (wrong link pasted).
        for (const draft of this.drafts.values()) {
            if (!draft.youtubeVideoId || draft.youtubeVideoId === previous) {
                draft.youtubeVideoId = next ?? '';
                moved += 1;
            }
        }
        this.videoId = next;
        this.videoTitle = undefined;
        void this.loadVideoTitle();
        this.markDirty();
        this.videoState.textContent = next
            ? moved
                ? t('{count} vorhandene Zeitmarken beziehen sich jetzt auf dieses Video.', { count: moved })
                : t('Video übernommen.')
            : t('Keine Aufnahme.');
        this.loadSelectedVideo();
        this.renderAll();
    }

    private loadSelectedVideo(): void {
        if (!this.player) return;
        this.player.setVideo(this.selectedVideo(), this.draft()?.startSec ?? 0);
        this.player.setGain(normalizeGainDb(this.draft()?.gainDb));
    }

    private select(key: string): void {
        if (key === this.selectedKey) return;
        const before = this.selectedVideo();
        this.selectedKey = key;
        this.timelineMode = 'song';
        this.songResults.replaceChildren();
        this.songSearch.value = '';
        const draft = this.draft();
        this.moreOptions.open = this.needsMoreOptions();
        if (this.selectedVideo() !== before) this.loadSelectedVideo();
        else {
            this.player?.setGain(normalizeGainDb(draft?.gainDb));
            if (draft?.startSec !== null && draft?.startSec !== undefined) this.player?.seekTo(draft.startSec);
        }
        this.setStatus('');
        this.renderAll();
    }

    private step(direction: 1 | -1): void {
        const keys = this.segmentKeys();
        const index = this.selectedKey === null ? -1 : keys.indexOf(this.selectedKey);
        const next = keys[index + direction] ?? (index === -1 ? keys[0] : undefined);
        if (next) this.select(next);
    }

    private togglePlay(): void {
        if (!this.player || !this.playerReady) return;
        if (this.player.isPlaying()) this.player.pause();
        else this.player.play();
    }

    private mark(which: 'startSec' | 'endSec'): void {
        const key = this.selectedKey;
        const time = this.player?.currentTime();
        if (key === null || !this.playerReady || time === null || time === undefined || !this.selectedVideo()) {
            this.setStatus(t('Player noch nicht bereit oder keine Aufnahme eingetragen.'), true);
            return;
        }
        const draft = this.draft(true)!;
        const value = roundTenth(time);
        if (which === 'endSec' && draft.startSec !== null && value <= draft.startSec) {
            this.setStatus(
                t('Das Ende muss nach dem Start ({start}) liegen.', { start: formatClock(draft.startSec, true) }),
                true,
            );
            return;
        }
        draft.youtubeVideoId ||= this.selectedVideo();
        draft[which] = value;
        this.checkSuggestion(false);
        if (which === 'startSec' && draft.endSec !== null && draft.endSec <= value) draft.endSec = null;
        // Marking an agenda item that the Ablaufplan doesn't suggest makes it a segment.
        const item = this.item(key);
        if (item && !this.kindOf(key)) {
            this.overrides.set(item.id, { ...this.overrides.get(item.id), kind: 'song' });
        }
        if (isCompleteDraft(draft)) this.timelineMode = 'song';
        this.markDirty();
        this.setStatus(
            which === 'startSec'
                ? t('Start bei {time} gesetzt.', { time: formatClock(value, true) })
                : t('Ende bei {time} gesetzt.', { time: formatClock(value, true) }),
        );
        this.renderAll();
    }

    private nudge(which: 'startSec' | 'endSec', offset: number): void {
        const draft = this.draft();
        if (!draft || draft[which] === null) return;
        const next = roundTenth(Math.max(0, draft[which]! + offset));
        const other = which === 'startSec' ? draft.endSec : draft.startSec;
        if (other !== null && (which === 'startSec' ? next >= other : next <= other)) {
            this.setStatus(t('Start muss vor dem Ende liegen.'), true);
            return;
        }
        draft[which] = next;
        this.checkSuggestion(false);
        this.markDirty();
        this.player?.seekTo(which === 'endSec' ? Math.max(0, next - 3) : next);
        this.setStatus(`${which === 'startSec' ? t('Start') : t('Ende')}: ${formatClock(next, true)}`);
        this.renderAll();
    }

    private playFrom(which: 'startSec' | 'endSec'): void {
        const value = this.draft()?.[which];
        if (value === null || value === undefined || !this.player) return;
        this.player.seekTo(which === 'endSec' ? Math.max(0, value - 5) : value);
        this.player.play();
    }

    private setGain(gainDb: number): void {
        const draft = this.draft();
        if (!draft || !isCompleteDraft(draft)) return;
        draft.gainDb = normalizeGainDb(gainDb);
        this.player?.setGain(draft.gainDb);
        this.markDirty();
        this.renderMarks();
        this.renderControls();
    }

    private clearTiming(): void {
        if (this.selectedKey === null || !this.drafts.has(this.selectedKey)) return;
        this.drafts.delete(this.selectedKey);
        this.suggested.delete(this.selectedKey);
        this.fromAudio.delete(this.selectedKey);
        this.markDirty();
        this.setStatus(t('Zeitmarke entfernt (wird beim Speichern gelöscht).'));
        this.renderAll();
    }

    private updateOverride(): void {
        const key = this.selectedKey;
        if (key === null) return;
        const tags = parseTags(this.tagsInput.value);
        const without = [...this.teamBox.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
            .filter((box) => !box.checked)
            .map((box) => Number(box.value));
        const hidden = this.hiddenBox.checked;
        const manual = this.manual.get(key);
        if (manual) {
            const kind = this.kindSelect.value;
            this.manual.set(key, {
                ...manual,
                kind: (SEGMENT_KINDS as readonly string[]).includes(kind) ? (kind as SegmentKind) : manual.kind,
                tags,
                without,
                hidden,
            });
        } else {
            const item = this.item(key);
            if (!item) return;
            const auto = autoSegmentKind(item, this.data.settings.sermonServiceNames);
            const chosen = this.kindSelect.value as KindChoice;
            const kind = chosen === 'auto' ? auto : chosen === 'none' ? null : chosen;
            const title = kind ? this.titleInput.value : '';
            const songId = kind ? this.overrides.get(item.id)?.songId : undefined;
            const override = makeOverride(auto, chosen, tags, without, hidden, title, songId);
            if (override) this.overrides.set(item.id, override);
            else this.overrides.delete(item.id);
        }
        this.markDirty();
        this.renderAll();
    }

    private updateTitle(): void {
        if (this.selectedKey !== null && !this.isManual(this.selectedKey) && this.item(this.selectedKey)) {
            this.updateOverride();
            return;
        }
        const manual = this.isManual(this.selectedKey) ? this.manual.get(this.selectedKey) : undefined;
        if (!manual || this.selectedKey === null) return;
        this.manual.set(this.selectedKey, { ...manual, title: this.titleInput.value });
        this.markDirty();
        this.renderItems();
        this.selectedTitle.textContent = this.titleOf(this.selectedKey);
    }

    private newManualKey(): string {
        return nextManualKey([...this.manual.keys(), ...this.drafts.keys()]);
    }

    /** A segment that isn't in the Ablaufplan (spontaneous song, extra prayer, …). */
    private addManual(): void {
        let key: string;
        try {
            key = this.newManualKey();
        } catch (error) {
            this.setStatus(errorText(error), true);
            return;
        }
        this.manual.set(key, { title: t('Neuer Abschnitt'), kind: 'song' });
        this.markDirty();
        this.select(key);
        this.setStatus(t('Abschnitt hinzugefügt. Titel eingeben oder ein Lied suchen, dann Start und Ende setzen.'));
        this.titleInput.focus();
        this.titleInput.select();
    }

    /** A further part of the selected agenda item (medley, song + prayer in one item). */
    private splitSelected(): void {
        const item = this.item(this.selectedKey);
        if (!item) return;
        let key: string;
        try {
            key = this.newManualKey();
        } catch (error) {
            this.setStatus(errorText(error), true);
            return;
        }
        const parentKey = String(item.id);
        const parts = this.partsOf(item.id);
        this.manual.set(key, {
            title: t('{title} (Teil {part})', { title: this.titleOf(parentKey), part: parts.length + 2 }),
            kind: this.kindOf(parentKey) ?? 'song',
            parentAgendaItemId: item.id,
        });
        // The new part usually starts where the previous one ends.
        const previous = this.drafts.get(parts.at(-1) ?? parentKey);
        if (previous?.endSec !== null && previous?.endSec !== undefined) {
            this.drafts.set(key, {
                youtubeVideoId: previous.youtubeVideoId || this.videoId || '',
                startSec: previous.endSec,
                endSec: null,
                gainDb: normalizeGainDb(previous.gainDb),
            });
        }
        if (!this.kindOf(parentKey)) {
            this.overrides.set(item.id, { ...this.overrides.get(item.id), kind: 'song' });
        }
        this.markDirty();
        this.select(key);
        this.setStatus(
            previous?.endSec !== null && previous?.endSec !== undefined
                ? t('Weiterer Teil angelegt, Start = Ende des vorigen Teils. Ende setzen und Titel oder Lied anpassen.')
                : t('Weiterer Teil angelegt. Start und Ende setzen und Titel oder Lied anpassen.'),
        );
    }

    private deleteManual(): void {
        const key = this.selectedKey;
        if (!this.isManual(key)) return;
        const keys = this.segmentKeys();
        const index = keys.indexOf(key);
        this.manual.delete(key);
        this.drafts.delete(key);
        this.markDirty();
        this.selectedKey = null;
        const next = keys[index + 1] ?? keys[index - 1];
        if (next && next !== key) this.select(next);
        else this.renderAll();
        this.setStatus(t('Abschnitt entfernt (wird beim Speichern gelöscht).'));
    }

    private searchSongs(): void {
        window.clearTimeout(this.searchTimer);
        const query = this.songSearch.value.trim();
        if (query.length < 2) {
            this.songResults.replaceChildren();
            return;
        }
        this.searchTimer = window.setTimeout(() => {
            void this.options.api
                .get<CtSongLike[]>('/songs', { query, limit: 15 })
                .then((songs) => {
                    if (this.songSearch.value.trim() !== query) return;
                    this.songResults.replaceChildren(
                        ...songs.map((song) => {
                            if (song.id !== undefined) this.data.songsById.set(song.id, song);
                            const pick = button(
                                song.name ?? t('Lied {id}', { id: song.id ?? '?' }),
                                'secondary',
                                'editor-small editor-song-pick',
                            );
                            pick.addEventListener('click', () => this.linkSong(song));
                            return el('li', {}, pick);
                        }),
                    );
                    if (songs.length === 0)
                        this.songResults.append(el('li', { class: 'admin-muted' }, t('Kein Lied gefunden.')));
                })
                .catch((error: unknown) =>
                    this.setStatus(t('Liedsuche fehlgeschlagen: {error}', { error: errorText(error) }), true),
                );
        }, 300);
    }

    private linkSong(song: CtSongLike | null): void {
        const key = this.selectedKey;
        const item = key !== null && !this.isManual(key) ? this.item(key) : undefined;
        if (item) {
            // Agenda item: the link lives in its override; the title field stays the admin's own.
            const { songId: _old, ...rest } = this.overrides.get(item.id) ?? {};
            const next = { ...rest, ...(song?.id !== undefined ? { songId: song.id } : {}) };
            if (Object.keys(next).length > 0) this.overrides.set(item.id, next);
            else this.overrides.delete(item.id);
            this.songResults.replaceChildren();
            this.songSearch.value = '';
            this.markDirty();
            this.renderAll();
            return;
        }
        const manual = this.isManual(key) ? this.manual.get(key) : undefined;
        if (!manual || key === null) return;
        const { songId: _old, ...rest } = manual;
        const previousName = manual.songId !== undefined ? this.data.songsById.get(manual.songId)?.name : undefined;
        const keepTitle = manual.title.trim() && manual.title !== previousName && manual.title !== t('Neuer Abschnitt');
        this.manual.set(key, {
            ...rest,
            ...(song?.id !== undefined ? { songId: song.id } : {}),
            title: keepTitle || !song ? manual.title : (song.name ?? manual.title),
        });
        this.songResults.replaceChildren();
        this.songSearch.value = '';
        this.markDirty();
        this.renderAll();
    }

    private reassignOrphan(orphanId: number, targetId: number): void {
        const draft = this.drafts.get(String(orphanId));
        const override = this.overrides.get(orphanId);
        if (draft) {
            this.drafts.delete(String(orphanId));
            this.drafts.set(String(targetId), draft);
        }
        if (override) {
            this.overrides.delete(orphanId);
            this.overrides.set(targetId, override);
        }
        this.markDirty();
        this.selectedKey = String(targetId);
        this.renderAll();
    }

    private removeOrphan(orphanId: number): void {
        this.drafts.delete(String(orphanId));
        this.overrides.delete(orphanId);
        this.markDirty();
        this.renderAll();
    }

    /** The admin touched or confirmed the selected segment's pre-filled marks. */
    private checkSuggestion(confirm: boolean): void {
        const key = this.selectedKey;
        if (key === null || !this.suggested.delete(key)) return;
        this.fromAudio.delete(key);
        if (confirm) {
            this.markDirty();
            const next = this.segmentKeys().find((other) => this.suggested.has(other));
            if (next) this.select(next);
            else this.renderAll();
            this.setStatus(
                t('Vorschlag für „{title}“ übernommen.', { title: this.titleOf(key) }) +
                    (this.suggested.size
                        ? t(' Noch {count} zu prüfen.', { count: this.suggested.size })
                        : t(' Alle Vorschläge geprüft.')),
            );
        }
    }

    private dropSuggestions(): void {
        for (const key of this.suggested) this.drafts.delete(key);
        const count = this.suggested.size;
        this.suggested.clear();
        this.fromAudio.clear();
        this.setStatus(t('{count} ungeprüfte Vorschläge verworfen.', { count }));
        this.renderAll();
    }

    /** Live start, chapters and length of the service video, if a YouTube key is set (1 quota unit). */
    private async serviceVideoInfo(): Promise<{ info: ChannelVideo | null; note: string }> {
        const videoId = this.videoId;
        if (!videoId) return { info: null, note: '' };
        if (this.videoInfo.has(videoId)) return { info: this.videoInfo.get(videoId) ?? null, note: '' };
        const settings = await readSettings(this.store);
        const apiKey = settings?.data.youtubeApiKey;
        if (!apiKey)
            return {
                info: null,
                note: t('Kein YouTube-API-Schlüssel in der Verwaltung, daher ohne Livestream-Start und Kapitel.'),
            };
        try {
            const info = await fetchVideo(apiKey, videoId);
            this.videoInfo.set(videoId, info);
            return { info, note: '' };
        } catch (error) {
            return { info: null, note: t('Videodaten nicht geladen ({error}).', { error: errorText(error) }) };
        }
    }

    /** Pre-fills rough marks for every segment without a complete timing (see prefill.ts). */
    private async prefill(): Promise<void> {
        if (this.busy || !this.videoId) return;
        this.busy = true;
        this.renderControls();
        this.setStatus(t('Sucht Vorschläge …'));
        try {
            const { info, note } = await this.serviceVideoInfo();
            const keys = this.segmentKeys().filter((key) => !this.isHidden(key));
            const items: PrefillItem[] = [];
            const anchors: PrefillAnchor[] = [];
            for (const key of keys) {
                const draft = this.drafts.get(key);
                const item = this.item(key);
                const marked = draft && isCompleteDraft(draft) && !this.suggested.has(key);
                if (marked) {
                    if (item?.start && (!draft.youtubeVideoId || draft.youtubeVideoId === this.videoId)) {
                        anchors.push({ plannedStart: item.start, videoSec: draft.startSec });
                    }
                    continue;
                }
                items.push({
                    key,
                    title: this.titleOf(key),
                    // The sermon may be named after the video by now; its chapter is often just "Predigt".
                    otherTitle: item && this.kindOf(key) === 'sermon' ? this.automaticTitle(item) : undefined,
                    plannedStart: item?.start ?? null,
                    plannedDuration: item?.duration ?? null,
                });
            }
            if (items.length === 0) {
                this.setStatus(t('Alle Abschnitte haben schon Zeitmarken.'));
                return;
            }
            // Best source: what the segment finder heard in this recording. Those marks then
            // also serve as anchors for the planned-time guesses of the rest.
            const audio = audioMarksFor(
                this.audio,
                items.map((entry) => entry.key),
            );
            for (const [key, mark] of audio) {
                this.drafts.set(key, {
                    youtubeVideoId: this.videoId,
                    startSec: mark.startSec,
                    endSec: mark.endSec,
                    gainDb: mark.gainDb,
                });
                this.suggested.add(key);
                this.fromAudio.add(key);
                const planned = this.item(key)?.start;
                if (planned) anchors.push({ plannedStart: planned, videoSec: mark.startSec });
            }
            const rest = items.filter((entry) => !audio.has(entry.key));
            const marks = rest.length
                ? prefillMarks({
                      items: rest,
                      anchors,
                      liveStart: info?.actualStartTime ?? null,
                      chapters: parseChapters(info?.description ?? ''),
                      videoDuration: info?.durationSec || this.player?.duration() || undefined,
                  })
                : new Map<string, PrefillMark>();
            const sources = new Map<PrefillSource, number>();
            for (const [key, mark] of marks) {
                this.drafts.set(key, {
                    youtubeVideoId: this.videoId,
                    startSec: mark.startSec,
                    endSec: mark.endSec,
                    gainDb: normalizeGainDb(this.drafts.get(key)?.gainDb),
                });
                this.suggested.add(key);
                sources.set(mark.source, (sources.get(mark.source) ?? 0) + 1);
            }
            const total = audio.size + marks.size;
            const missing = items.length - total;
            if (total === 0) {
                this.setStatus(
                    t(
                        'Kein Vorschlag möglich: zuerst das erste Lied von Hand markieren (oder in der Verwaltung den YouTube-Schlüssel eintragen, ',
                    ) +
                        t('dann zählt der Livestream-Start). ') +
                        note,
                    true,
                );
                return;
            }
            const how = [
                audio.size ? t('{count} aus der Audio-Analyse', { count: audio.size }) : '',
                sources.get('chapter') ? t('{count} aus Kapitelmarken', { count: sources.get('chapter')! }) : '',
                sources.get('anchor')
                    ? t('{count} nach den geplanten Zeiten ab den markierten Abschnitten', {
                          count: sources.get('anchor')!,
                      })
                    : '',
                sources.get('liveStart')
                    ? t('{count} nach den geplanten Zeiten ab Livestream-Start', { count: sources.get('liveStart')! })
                    : '',
            ].filter(Boolean);
            this.markDirty();
            const first = this.segmentKeys().find((key) => this.suggested.has(key));
            if (first) this.select(first);
            this.setStatus(
                t('{total} Vorschläge eingetragen ({how})', { total, how: how.join(', ') }) +
                    (missing
                        ? t(', {missing} ohne Vorschlag (eigene Abschnitte ohne geplante Zeit)', { missing })
                        : '') +
                    t('. Jeden kurz anhören und korrigieren oder „Vorschlag passt“. ') +
                    (sources.get('liveStart')
                        ? t(
                              'Tipp: erst das erste Lied genau markieren und erneut vorschlagen, dann passen die übrigen besser. ',
                          )
                        : '') +
                    note,
            );
        } catch (error) {
            this.setStatus(t('Vorschlagen fehlgeschlagen: {error}', { error: errorText(error) }), true);
        } finally {
            this.busy = false;
            this.renderAll();
        }
    }

    private async save(force: boolean): Promise<void> {
        if (this.busy) return;
        if (this.suggested.size > 0) {
            const titles = [...this.suggested].map((key) => `– ${this.titleOf(key)}`);
            this.setStatus(
                t('Nicht gespeichert: {count} grobe Vorschläge sind noch nicht geprüft:', {
                    count: this.suggested.size,
                }) +
                    `\n${titles.join('\n')}\n` +
                    t(
                        'Jeden anhören und korrigieren oder „Vorschlag passt“ klicken, oder „Ungeprüfte Vorschläge verwerfen“.',
                    ),
                true,
            );
            return;
        }
        const problems = draftProblems(this.drafts, this.titleOf);
        if (problems.length > 0) {
            this.setStatus(`${t('Nicht gespeichert:')}\n${problems.join('\n')}`, true);
            return;
        }
        this.busy = true;
        this.renderSaveBar();
        this.setStatus(t('Speichert …'));
        try {
            const entry = entryFromDrafts({
                eventId: this.options.eventId,
                youtubeVideoId: this.videoId,
                drafts: this.drafts,
                overrides: this.overrides,
                manual: this.manual,
                now: new Date(),
                by: this.data.by,
                videoTitle: this.videoTitle,
                hidden: this.loaded?.data.hidden,
            });
            this.loaded = await saveRecordingChecked(this.store, entry, this.loaded, force);
            const service = buildCatalogService({
                event: this.data.event,
                agenda: this.data.agenda,
                songsById: this.data.songsById,
                recording: entry,
                settings: this.data.settings,
            });
            // A service hidden in the Verwaltung stays out of the catalog.
            if (!entry.hidden) await publishService(this.store, service);
            this.dirty = false;
            this.forceButton.hidden = true;
            const timed = service.segments.filter((segment) => segment.timing).length;
            this.setStatus(
                entry.hidden
                    ? t('Gespeichert: {timed} von {count} Abschnitten mit Zeitmarke. ', {
                          timed,
                          count: service.segments.length,
                      }) + t('Der Gottesdienst ist in der Verwaltung ausgeblendet und wird nicht veröffentlicht. ')
                    : t('Gespeichert und veröffentlicht: {timed} von {count} Abschnitten mit Zeitmarke. ', {
                          timed,
                          count: service.segments.length,
                      }) + t('In der Jukebox sichtbar nach Neuladen der Seite. '),
            );
            this.status.append(el('a', { href: this.options.adminHref }, t('Zurück zur Verwaltung')));
        } catch (error) {
            if (error instanceof RecordingConflictError) {
                this.forceButton.hidden = false;
                this.setStatus(error.message, true);
            } else {
                this.setStatus(t('Speichern fehlgeschlagen: {error}', { error: errorText(error) }), true);
            }
        } finally {
            this.busy = false;
            this.renderSaveBar();
        }
    }

    /**
     * Re-reads the Ablaufplan (after editing it in ChurchTools) and its songs. Unsaved marks
     * stay; marks of items that are gone show up as orphans.
     */
    private async reloadAgenda(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.reloadAgendaButton.disabled = true;
        this.setStatus(t('Lädt den Ablaufplan neu …'));
        try {
            const agenda = await getAgenda(this.options.api, this.options.eventId);
            if (!agenda) throw new Error(t('Der Gottesdienst hat keinen Ablaufplan mehr.'));
            const songIds = linkedSongIds(agenda, {
                manual: Object.fromEntries(this.manual),
                segments: Object.fromEntries([...this.overrides].map(([id, override]) => [String(id), override])),
            });
            const missing = songIds.filter((id) => !this.data.songsById.has(id));
            for (const [id, song] of await getSongs(this.options.api, missing)) this.data.songsById.set(id, song);
            const before = this.itemIds;
            this.data.agenda = agenda;
            this.items = [...agenda.items].sort((a, b) => a.position - b.position);
            this.itemIds = new Set(this.items.map((item) => item.id));
            this.team = this.computeTeam();
            const added = [...this.itemIds].filter((id) => !before.has(id)).length;
            const removed = [...before].filter((id) => !this.itemIds.has(id)).length;
            if (this.selectedKey !== null && !this.item(this.selectedKey) && !this.manual.has(this.selectedKey)) {
                this.selectedKey = this.firstSegmentKey();
            }
            this.setStatus(
                t('Ablaufplan neu geladen: {added} Punkte neu, {removed} entfernt.', { added, removed }) +
                    (orphanIds(this.drafts, this.overrides, this.itemIds).length
                        ? t(' Zeitmarken ohne Ablaufpunkt bitte unten zuordnen.')
                        : ''),
            );
        } catch (error) {
            this.setStatus(t('Neu laden fehlgeschlagen: {error}', { error: errorText(error) }), true);
        } finally {
            this.busy = false;
            this.reloadAgendaButton.disabled = false;
            this.renderAll();
        }
    }

    private async reload(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            this.loaded = (await readRecordings(this.store)).get(this.options.eventId);
            this.videoId = this.loaded?.data.youtubeVideoId ?? null;
            this.videoTitle = this.loaded?.data.videoTitle;
            this.drafts = draftsFromEntry(this.loaded?.data);
            this.suggested.clear();
            this.fromAudio.clear();
            this.overrides = this.overridesFrom(this.loaded?.data);
            this.manual = this.manualFrom(this.loaded?.data);
            if (this.selectedKey !== null && !this.item(this.selectedKey) && !this.manual.has(this.selectedKey)) {
                this.selectedKey = this.firstSegmentKey();
            }
            this.dirty = false;
            this.forceButton.hidden = true;
            this.videoState.textContent = '';
            this.moreOptions.open = this.needsMoreOptions();
            this.loadSelectedVideo();
            this.setStatus(t('Gespeicherten Stand neu geladen.'));
        } catch (error) {
            this.setStatus(t('Laden fehlgeschlagen: {error}', { error: errorText(error) }), true);
        } finally {
            this.busy = false;
            this.renderAll();
        }
    }

    // ---------- Rendering ----------

    private renderAll(): void {
        if (document.activeElement !== this.videoInput) this.videoInput.value = this.videoId ?? '';
        this.renderMarks();
        this.renderItems();
        this.renderOrphans();
        this.renderControls();
        this.renderTimeline();
        this.renderSaveBar();
    }

    private renderSaveBar(): void {
        // Nothing to save: the button says so by being disabled (E5).
        this.saveButton.disabled = this.busy || !this.dirty;
        this.forceButton.disabled = this.busy;
        this.discardButton.disabled = this.busy;
        this.discardYes.disabled = this.busy;
        this.dirtyMark.textContent = this.dirty ? t('Ungespeicherte Änderungen') : t('Alles gespeichert');
        this.dirtyMark.classList.toggle('is-dirty', this.dirty);
    }

    /**
     * A selected sermon without its own title gets the YouTube video's title as a starting
     * point to shorten (once per sermon and visit, so a cleared field stays cleared). An empty
     * field means the Ablaufpunkt's title.
     */
    private prefillSermonTitle(): void {
        const key = this.selectedKey;
        const item = this.item(key);
        const videoTitle = this.videoTitle?.trim();
        if (!item || !videoTitle || key === null || this.isManual(key) || this.kindOf(key) !== 'sermon') return;
        if (this.prefilledTitles.has(item.id) || this.overrides.get(item.id)?.title) return;
        this.prefilledTitles.add(item.id);
        // Not via updateOverride: the form still shows the previously selected segment here.
        this.overrides.set(item.id, { ...this.overrides.get(item.id), title: videoTitle });
        this.markDirty();
        this.renderItems();
        this.setStatus(t('Titel aus dem YouTube-Video vorbelegt. Bitte kürzen; leer = Titel aus dem Ablauf.'));
    }

    private renderMarks(): void {
        this.prefillSermonTitle();
        const key = this.selectedKey;
        const item = this.item(key);
        const manual = key !== null ? this.manual.get(key) : undefined;
        const draft = this.draft();
        const segmentItem = !manual && key !== null && item !== undefined && this.kindOf(key) !== null;
        this.titleField.hidden = !manual && !segmentItem;
        this.titleInput.placeholder = segmentItem && item ? this.automaticTitle(item) : '';
        this.songBlock.hidden = !manual && !segmentItem;
        this.splitButton.hidden = !item;
        this.deleteManualButton.hidden = !manual;
        for (const option of this.kindSelect.options) {
            if (option.value === 'auto' || option.value === 'none') option.hidden = Boolean(manual);
        }
        if (key === null || (!item && !manual)) {
            this.selectedTitle.textContent = t('Nichts ausgewählt');
            this.selectedMeta.textContent = '';
        } else if (manual) {
            this.selectedTitle.textContent = this.titleOf(key);
            const parent =
                manual.parentAgendaItemId !== undefined ? this.item(String(manual.parentAgendaItemId)) : undefined;
            this.selectedMeta.textContent =
                (parent
                    ? t('Weiterer Teil von „{title}“', { title: this.titleOf(String(parent.id)) })
                    : t('Eigener Abschnitt (nicht im Ablauf)')) +
                (draft?.youtubeVideoId && draft.youtubeVideoId !== this.videoId
                    ? t(' · eigenes Video {id}', { id: draft.youtubeVideoId })
                    : '');
            this.kindSelect.value = manual.kind;
            if (document.activeElement !== this.titleInput) this.titleInput.value = manual.title;
            if (document.activeElement !== this.tagsInput) this.tagsInput.value = (manual.tags ?? []).join(', ');
            const song = manual.songId !== undefined ? this.data.songsById.get(manual.songId) : undefined;
            this.songLinked.textContent =
                manual.songId === undefined
                    ? t('Kein Lied verknüpft.')
                    : t('Verknüpft: {name}', { name: song?.name ?? t('Lied {id}', { id: manual.songId }) });
            this.songUnlink.hidden = manual.songId === undefined;
        } else if (item) {
            const kind = this.kindOf(key);
            this.selectedTitle.textContent = this.titleOf(key);
            const auto = autoSegmentKind(item, this.data.settings.sermonServiceNames);
            this.selectedMeta.textContent =
                t('Ablaufpunkt {id}', { id: item.position }) +
                ` · ${kind ? t(SEGMENT_KIND_LABELS[kind]) : t('kein Abschnitt')}` +
                (auto ? t(' (laut Ablauf: {kind})', { kind: t(SEGMENT_KIND_LABELS[auto]) }) : '') +
                (draft?.youtubeVideoId && draft.youtubeVideoId !== this.videoId
                    ? t(' · eigenes Video {id}', { id: draft.youtubeVideoId })
                    : '');
            const override = this.overrides.get(item.id);
            this.kindSelect.value = override?.kind ?? 'auto';
            if (document.activeElement !== this.titleInput) this.titleInput.value = override?.title ?? '';
            if (document.activeElement !== this.tagsInput) this.tagsInput.value = (override?.tags ?? []).join(', ');
            const chosen = override?.songId;
            const fromAgenda = item.type === 'song' ? item.song?.songId : undefined;
            const name = (id: number) => this.data.songsById.get(id)?.name ?? t('Lied {id}', { id });
            this.songLinked.textContent =
                chosen !== undefined
                    ? t('Verknüpft: {name}', { name: name(chosen) })
                    : fromAgenda !== undefined
                      ? t('Im Ablauf verknüpft: {name}', { name: name(fromAgenda) })
                      : t('Kein Lied verknüpft.');
            this.songUnlink.hidden = chosen === undefined;
        }
        const autoOption = this.kindSelect.querySelector<HTMLOptionElement>('option[value="auto"]');
        if (autoOption) {
            // E9: say what "Automatisch" resolves to for this agenda item.
            const auto = item ? autoSegmentKind(item, this.data.settings.sermonServiceNames) : null;
            autoOption.textContent = item
                ? t('Automatisch ({kind})', { kind: auto ? t(SEGMENT_KIND_LABELS[auto]) : t('kein Abschnitt') })
                : t('Automatisch');
        }
        if (this.needsMoreOptions()) this.moreOptions.open = true;
        this.renderTeam();
        this.hiddenField.hidden = key === null || !this.kindOf(key);
        this.hiddenBox.checked = this.isHidden(key);
        this.startValue.textContent = formatClock(draft?.startSec, true);
        this.endValue.textContent = formatClock(draft?.endSec, true);
        if (draft && isCompleteDraft(draft)) {
            this.durationText.textContent = t('Dauer {time}', { time: formatClock(draft.endSec - draft.startSec) });
        } else if (draft && (draft.startSec !== null || draft.endSec !== null)) {
            this.durationText.textContent = t('Start und Ende setzen, sonst kann nicht gespeichert werden.');
        } else {
            this.durationText.textContent = t('Noch keine Zeitmarke. Video abspielen und am Anfang „Start setzen“.');
        }
        this.suggestionNote.hidden = key === null || !this.suggested.has(key);
        this.suggestionSource.textContent =
            key !== null && this.fromAudio.has(key)
                ? t('Vorschlag aus der Audio-Analyse ({confidence}).', { confidence: this.audioConfidence(key) })
                : t('Grober Vorschlag aus dem Ablaufplan.');
        const gainDb = normalizeGainDb(draft?.gainDb);
        if (document.activeElement !== this.gainSlider) this.gainSlider.value = String(gainDb);
        this.gainValue.textContent = formatGainDb(gainDb);
    }

    private renderTeam(): void {
        const key = this.selectedKey;
        // A sermon's people are the preacher (Dienst Predigt), not the band: nothing to deselect.
        const kind = key !== null ? this.kindOf(key) : null;
        const show = key !== null && this.team.length > 0 && Boolean(kind) && kind !== 'sermon';
        this.teamBlock.hidden = !show;
        if (!show) return;
        const without = new Set(this.withoutOf(key));
        this.teamBox.replaceChildren(
            ...this.team.map((person) => {
                const box = el('input', { type: 'checkbox', value: String(person.personId) });
                box.checked = !without.has(person.personId);
                box.addEventListener('change', () => this.updateOverride());
                return el('label', { class: 'editor-team-person' }, box, person.firstName);
            }),
        );
    }

    private renderControls(): void {
        const selected =
            this.selectedKey !== null && (Boolean(this.item(this.selectedKey)) || this.manual.has(this.selectedKey));
        const draft = this.draft();
        const ready = this.playerReady && Boolean(this.selectedVideo());
        for (const control of [this.playButton, this.backButton, this.forwardButton]) control.disabled = !ready;
        const keys = this.segmentKeys();
        const index = this.selectedKey === null ? -1 : keys.indexOf(this.selectedKey);
        this.previousButton.disabled = index <= 0;
        this.nextButton.disabled = index === -1 ? keys.length === 0 : index >= keys.length - 1;
        this.markStart.disabled = !ready || !selected;
        this.markEnd.disabled = !ready || !selected;
        this.playFromStart.disabled = !ready || draft?.startSec === null || !draft;
        this.playBeforeEnd.disabled = !ready || draft?.endSec === null || !draft;
        const complete = isCompleteDraft(draft);
        for (const nudge of this.nudgeButtons) nudge.disabled = !draft;
        this.gainSlider.disabled = !complete;
        this.gainReset.disabled = !complete || normalizeGainDb(draft?.gainDb) === 0;
        this.clearButton.disabled = !draft;
        this.kindSelect.disabled = !selected;
        this.tagsInput.disabled = !selected;
        this.timeline.disabled = !ready || (this.player?.duration() ?? 0) <= 0;
        this.prefillButton.disabled = this.busy || !this.videoId;
        this.segmentsButton.disabled = this.busy || !this.videoId;
        this.dropSuggestionsButton.hidden = this.suggested.size === 0;
    }

    private itemRow(key: string, className: string): HTMLLIElement {
        const kind = this.kindOf(key);
        const draft = this.drafts.get(key);
        const isSuggested = this.suggested.has(key);
        const timing =
            draft && (draft.startSec !== null || draft.endSec !== null)
                ? `${isSuggested ? t('Vorschlag') + ' ' : ''}${formatClock(draft.startSec)}–${formatClock(draft.endSec)}`
                : kind
                  ? 'fehlt'
                  : '';
        const title = el('span', { class: 'editor-item-title' }, this.titleOf(key));
        // Compact rows (E1): the kind only as a chip when it is not a song; tags stay in the details.
        if (kind && kind !== 'song' && t(SEGMENT_KIND_LABELS[kind]) !== this.titleOf(key))
            title.append(' ', el('span', { class: 'editor-kind' }, t(SEGMENT_KIND_LABELS[kind])));
        if (this.isHidden(key)) title.append(' ', el('span', { class: 'editor-kind' }, t('ausgeblendet')));
        const entry = el(
            'button',
            {
                type: 'button',
                class: 'editor-item-button',
                ...(key === this.selectedKey ? { 'aria-current': 'true' } : {}),
            },
            title,
            el(
                'span',
                {
                    class: `editor-item-timing${isSuggested ? ' is-suggested' : draft && isCompleteDraft(draft) ? ' is-done' : kind ? ' is-missing' : ''}`,
                },
                timing,
            ),
        );
        entry.addEventListener('click', () => this.select(key));
        return el(
            'li',
            { class: `${className}${kind ? '' : ' is-other'}${this.isHidden(key) ? ' is-hidden' : ''}` },
            entry,
        );
    }

    private renderItems(): void {
        const rows: HTMLLIElement[] = [];
        for (const item of this.items) {
            if (!isTimeableItem(item)) {
                rows.push(el('li', { class: 'editor-item-header' }, item.title));
            } else {
                rows.push(this.itemRow(String(item.id), 'editor-item'));
            }
            for (const part of this.partsOf(item.id)) rows.push(this.itemRow(part, 'editor-item is-part'));
        }
        const free = this.freeManualKeys();
        if (free.length > 0) {
            rows.push(el('li', { class: 'editor-item-header' }, t('Eigene Abschnitte (nicht im Ablauf)')));
            for (const key of free) rows.push(this.itemRow(key, 'editor-item is-manual'));
        }
        this.itemList.replaceChildren(...rows);
        this.keepSelectedInView();
        const keys = this.segmentKeys().filter((key) => !this.isHidden(key));
        const done = keys.filter(
            (key) => isCompleteDraft(this.drafts.get(key) ?? null) && !this.suggested.has(key),
        ).length;
        this.progressText.textContent = t('{done} von {count} markiert', { done, count: keys.length });
        this.progressText.classList.toggle('is-done', keys.length > 0 && done === keys.length);
    }

    /** Scrolls only the list's own scroll area (desktop), never the page. */
    private keepSelectedInView(): void {
        const list = this.itemList;
        const current = list.querySelector<HTMLElement>('[aria-current="true"]')?.parentElement;
        if (!current || list.scrollHeight <= list.clientHeight) return;
        const top = current.offsetTop;
        const bottom = top + current.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = Math.max(0, top - 24);
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 24;
    }

    private renderOrphans(): void {
        const orphans = orphanIds(this.drafts, this.overrides, this.itemIds);
        this.orphanCard.hidden = orphans.length === 0;
        if (orphans.length === 0) {
            this.orphanCard.replaceChildren();
            return;
        }
        const targets = this.items.filter((item) => isTimeableItem(item) && !this.drafts.has(String(item.id)));
        this.orphanCard.replaceChildren(
            el('h2', {}, t('Zeitmarken ohne Ablaufpunkt')),
            el(
                'p',
                { class: 'admin-muted' },
                t(
                    'Diese Ablaufpunkte gibt es im Ablaufplan nicht mehr (wurde er nachträglich geändert?). Einem Ablaufpunkt zuordnen oder entfernen.',
                ),
            ),
            el(
                'ul',
                { class: 'editor-orphan-list' },
                ...orphans.map((id) => {
                    const draft = this.drafts.get(String(id));
                    const select = el('select', {
                        class: 'field-control',
                        'aria-label': t('Zeitmarke {id} zuordnen', { id }),
                    });
                    select.append(el('option', { value: '' }, t('Zuordnen zu …')));
                    for (const target of targets) {
                        select.append(el('option', { value: String(target.id) }, this.titleOf(String(target.id))));
                    }
                    select.addEventListener('change', () => {
                        if (select.value) this.reassignOrphan(id, Number(select.value));
                    });
                    const remove = button(t('Entfernen'), 'secondary', 'editor-small');
                    remove.addEventListener('click', () => this.removeOrphan(id));
                    return el(
                        'li',
                        {},
                        el(
                            'span',
                            {},
                            `${t('Ablaufpunkt {id}', { id })}: ${draft ? `${formatClock(draft.startSec)}–${formatClock(draft.endSec)}` : t('nur Art/Tags')}`,
                        ),
                        select,
                        remove,
                    );
                }),
            ),
        );
    }

    private renderTimeline(currentTime = this.player?.currentTime() ?? 0): void {
        const draft = this.draft();
        const duration = this.player?.duration() ?? 0;
        const range = timelineRange(draft, duration, this.timelineMode);
        const max = Math.max(range.min, range.max || 1);
        this.timeline.min = String(range.min);
        this.timeline.max = String(max);
        if (!this.scrubbing) this.timeline.value = String(Math.max(range.min, Math.min(max, currentTime)));
        this.timelineStart.textContent = formatClock(range.min);
        this.timelineEnd.textContent = formatClock(max);
        this.timelineLabel.textContent = range.isSongRange ? t('Abschnitt') : t('Ganze Aufnahme');
        const complete = isCompleteDraft(draft) ? draft : null;
        this.timelineModeButton.hidden = !complete;
        this.timelineModeButton.textContent = this.timelineMode === 'song' ? t('Ganze Aufnahme') : t('Nur Abschnitt');
        if (range.isSongRange) {
            this.timeline.style.background = 'var(--accent)';
        } else if (complete && duration > 0) {
            const start = Math.min(100, (complete.startSec / duration) * 100);
            const end = Math.min(100, (complete.endSec / duration) * 100);
            this.timeline.style.background = `linear-gradient(to right, var(--track) ${start}%, var(--accent) ${start}%, var(--accent) ${end}%, var(--track) ${end}%)`;
        } else {
            this.timeline.style.background = '';
        }
    }

    private tick(): void {
        if (!this.player || !this.playerReady) return;
        const time = this.player.currentTime() ?? 0;
        if (!this.scrubbing) this.currentTime.textContent = formatClock(time, true);
        const playing = this.player.isPlaying();
        if (playing !== this.shownPlaying) {
            this.shownPlaying = playing;
            const label = playing ? t('Pausieren') : t('Abspielen');
            this.playButton.innerHTML = icon(playing ? 'pause' : 'play');
            this.playButton.setAttribute('aria-label', label);
            this.playButton.title = t('{label} (Leertaste)', { label });
        }
        this.timeline.disabled = (this.player.duration() ?? 0) <= 0;
        this.renderTimeline(time);
    }
}
