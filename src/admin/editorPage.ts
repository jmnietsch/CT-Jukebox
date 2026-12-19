import {
    autoSegmentKind,
    buildCatalogService,
    DEFAULT_SETTINGS,
    effectiveSegmentKind,
    isTimeableItem,
    itemTitle,
    linkedSongIds,
    type CtAgendaItemLike,
    type CtAgendaLike,
    type CtEventLike,
    type CtSongLike,
} from '../catalog/build';
import { getAgenda, getSongs, musicServiceIds, type CtApi } from '../catalog/ctSource';
import {
    SEGMENT_KIND_LABELS,
    SEGMENT_KINDS,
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
import {
    publishService,
    readRecordings,
    RecordingConflictError,
    saveRecordingChecked,
} from '../store/jukeboxData';
import { KvStore, ModuleNotFoundError, type KvClient, type StoredValue } from '../store/kv';
import { button, el, errorText } from './dom';
import {
    draftProblems,
    draftsFromEntry,
    editorShortcut,
    entryFromDrafts,
    formatClock,
    makeOverride,
    orphanIds,
    parseTags,
    roundTenth,
} from './editorModel';
import { parseYouTubeId } from './youtubeId';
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
}

interface Whoami {
    id: number;
    firstName?: string;
    lastName?: string;
}

type KindChoice = SegmentKind | 'none' | 'auto';

/**
 * Timing editor (Phase 2, D6): for one service, the admin sets the recording, plays it and
 * marks start and end of each segment, sets kind and tags, and saves. Saving writes the
 * service's recording entry and republishes its catalog value, so listeners see it at once.
 */
export function mountEditor(app: HTMLElement, options: EditorOptions): void {
    const themeButton = el('button', { class: 'button button-header button-icon', type: 'button' });
    const backLink = el('a', { class: 'button button-header', href: options.adminHref }, 'Zur Verwaltung');
    app.replaceChildren(
        el(
            'header',
            { class: 'site-header' },
            el(
                'div',
                { class: 'header-inner' },
                el('a', { class: 'brand', href: options.jukeboxHref }, 'Lobpreis-Jukebox'),
                el('div', { class: 'header-actions' }, backLink, themeButton),
            ),
        ),
    );
    initThemeToggle(themeButton);
    const main = el('main', { class: 'admin editor' }, el('p', { class: 'admin-log' }, 'Lädt …'));
    app.append(main);

    void load(main, options).catch((error: unknown) => {
        main.replaceChildren(
            el(
                'p',
                { class: 'banner error-message' },
                error instanceof ModuleNotFoundError
                    ? error.message
                    : `Der Editor konnte nicht geladen werden: ${errorText(error)}`,
            ),
        );
    });
}

async function load(main: HTMLElement, options: EditorOptions): Promise<void> {
    const { api, eventId } = options;
    const store = await KvStore.open(options.kv, options.extensionKey);
    const [recordings, event, agenda, me, musicIds] = await Promise.all([
        readRecordings(store),
        api.get<CtEventLike>(`/events/${eventId}`, { include: 'eventServices' }),
        getAgenda(api, eventId),
        api.get<Whoami>('/whoami'),
        musicServiceIds(api, DEFAULT_SETTINGS.musicServiceNames),
    ]);
    if (!agenda) {
        main.replaceChildren(
            el('p', { class: 'banner error-message' }, 'Dieser Gottesdienst hat keinen Ablaufplan. Bitte zuerst in ChurchTools anlegen.'),
        );
        return;
    }
    const songsById = await getSongs(api, linkedSongIds(agenda));
    const by = { personId: me.id, name: [me.firstName, me.lastName].filter(Boolean).join(' ') || `Person ${me.id}` };
    new Editor(main, options, store, {
        event,
        agenda,
        songsById,
        loaded: recordings.get(eventId),
        by,
        musicIds,
    });
}

interface EditorData {
    event: CtEventLike;
    agenda: CtAgendaLike;
    songsById: Map<number, CtSongLike>;
    loaded: StoredValue<RecordingEntry> | undefined;
    by: { personId: number; name: string };
    musicIds: number[];
}

class Editor {
    private readonly options: EditorOptions;
    private readonly store: KvStore;
    private readonly data: EditorData;
    private readonly items: CtAgendaItemLike[];
    private readonly itemIds: Set<number>;

    private loaded: StoredValue<RecordingEntry> | undefined;
    private videoId: string | null;
    private drafts: Map<number, TimingDraft>;
    private overrides: Map<number, SegmentOverride>;
    private selectedId: number | null = null;
    private dirty = false;
    private busy = false;
    private timelineMode: 'song' | 'full' = 'song';
    private scrubbing = false;
    private player: YouTubeAdminPlayer | null = null;
    private playerReady = false;
    private shownPlaying: boolean | null = null;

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
        'aria-label': 'Position in der Aufnahme',
    });
    private readonly timelineStart = el('span', {}, '00:00');
    private readonly timelineEnd = el('span', {}, '00:00');
    private readonly timelineLabel = el('span', {}, 'Aufnahme');
    private readonly timelineModeButton = button('Ganze Aufnahme', 'secondary', 'editor-small');
    private readonly currentTime = el('output', { class: 'editor-clock' }, '00:00,0');
    private readonly playButton = el('button', {
        type: 'button',
        class: 'button button-primary button-icon button-play',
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
        placeholder: 'z. B. ostern, taufe',
    });
    private readonly startValue = el('strong', { class: 'editor-mark-value' }, '–');
    private readonly endValue = el('strong', { class: 'editor-mark-value' }, '–');
    private readonly markStart = button('Start setzen (S)', 'primary');
    private readonly markEnd = button('Ende setzen (E)', 'primary');
    private readonly playFromStart = button('Ab Start');
    private readonly playBeforeEnd = button('Vor dem Ende');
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
    private readonly clearButton = button('Zeitmarke löschen', 'secondary', 'editor-small');
    private readonly itemList = el('ol', { class: 'editor-items' });
    private readonly orphanCard = el('section', { class: 'card editor-orphans' });
    private readonly status = el('p', { class: 'admin-log', role: 'status' });
    private readonly saveButton = button('Speichern und veröffentlichen', 'primary');
    private readonly forceButton = button('Trotzdem speichern');
    private readonly discardButton = button('Änderungen verwerfen');
    private readonly dirtyMark = el('span', { class: 'editor-dirty' });

    constructor(main: HTMLElement, options: EditorOptions, store: KvStore, data: EditorData) {
        this.options = options;
        this.store = store;
        this.data = data;
        this.items = [...data.agenda.items].sort((a, b) => a.position - b.position);
        this.itemIds = new Set(this.items.map((item) => item.id));
        this.loaded = data.loaded;
        this.videoId = data.loaded?.data.youtubeVideoId ?? null;
        this.drafts = draftsFromEntry(data.loaded?.data);
        this.overrides = this.overridesFrom(data.loaded?.data);
        this.selectedId = this.firstSegmentId();
        this.build(main);
        this.bind();
        this.renderAll();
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

    private overridesFrom(entry: RecordingEntry | undefined): Map<number, SegmentOverride> {
        return new Map(Object.entries(entry?.segments ?? {}).map(([key, value]) => [Number(key), { ...value }]));
    }

    private firstSegmentId(): number | null {
        const segments = this.items.filter((item) => this.kindOf(item));
        const untimed = segments.find((item) => !this.drafts.has(item.id));
        return (untimed ?? segments[0] ?? this.items.find(isTimeableItem))?.id ?? null;
    }

    // ---------- Layout ----------

    private build(main: HTMLElement): void {
        const { event } = this.data;
        const date = event.startDate ? formatDate(event.startDate.slice(0, 10)) : '';
        this.playButton.innerHTML = icon('play');
        this.playButton.setAttribute('aria-label', 'Abspielen');
        this.playButton.addEventListener('click', () => this.togglePlay());
        for (const kind of ['auto', ...SEGMENT_KINDS, 'none'] as const) {
            this.kindSelect.append(el('option', { value: kind }, kind === 'none' ? 'Kein Abschnitt' : kind === 'auto' ? 'Automatisch' : SEGMENT_KIND_LABELS[kind]));
        }
        const nudgeRow = (which: 'startSec' | 'endSec') =>
            el(
                'div',
                { class: 'editor-nudges', role: 'group', 'aria-label': which === 'startSec' ? 'Start verschieben' : 'Ende verschieben' },
                ...[-5, -1, -0.5, 0.5, 1, 5].map((offset) => {
                    const label = `${offset > 0 ? '+' : '−'}${Math.abs(offset).toLocaleString('de-DE')}`;
                    const nudge = button(label, 'secondary', 'editor-small');
                    nudge.title = `${which === 'startSec' ? 'Start' : 'Ende'} um ${label} s verschieben`;
                    nudge.addEventListener('click', () => this.nudge(which, offset));
                    this.nudgeButtons.push(nudge);
                    return nudge;
                }),
            );

        main.replaceChildren(
            el(
                'section',
                { class: 'card' },
                el('p', { class: 'eyebrow' }, 'Zeitmarken bearbeiten'),
                el('h1', {}, `${date} · ${event.name ?? 'Gottesdienst'}`),
                el(
                    'div',
                    { class: 'admin-settings' },
                    el('label', { for: 'editor-video', class: 'editor-video-label' }, 'YouTube-Aufnahme des Gottesdienstes', this.videoInput),
                    this.videoState,
                ),
            ),
            el(
                'div',
                { class: 'editor-layout' },
                el(
                    'section',
                    { class: 'card editor-player-card' },
                    el('div', { class: 'editor-player' }, this.playerBox),
                    el(
                        'div',
                        { class: 'editor-timeline-block' },
                        this.timeline,
                        el('div', { class: 'editor-timeline-ends' }, this.timelineStart, this.timelineLabel, this.timelineEnd),
                    ),
                    el(
                        'div',
                        { class: 'editor-transport' },
                        el('div', { class: 'button-group', role: 'group', 'aria-label': 'Wiedergabe' }, this.backButton, this.playButton, this.forwardButton),
                        this.currentTime,
                        this.timelineModeButton,
                    ),
                    el(
                        'p',
                        { class: 'admin-muted editor-hint' },
                        'Tasten: Leertaste Wiedergabe, ←/→ 5 s (mit Umschalt 1 s), S Start, E Ende, ↑/↓ voriger/nächster Abschnitt.',
                    ),
                ),
                el(
                    'section',
                    { class: 'card editor-marks' },
                    this.selectedTitle,
                    this.selectedMeta,
                    el(
                        'div',
                        { class: 'editor-fields' },
                        el('label', { for: 'editor-kind' }, 'Art', this.kindSelect),
                        el('label', { for: 'editor-tags' }, 'Tags (Komma-getrennt)', this.tagsInput),
                    ),
                    el(
                        'div',
                        { class: 'editor-mark' },
                        el('div', { class: 'editor-mark-head' }, el('span', {}, 'Start'), this.startValue, this.markStart, this.playFromStart),
                        nudgeRow('startSec'),
                    ),
                    el(
                        'div',
                        { class: 'editor-mark' },
                        el('div', { class: 'editor-mark-head' }, el('span', {}, 'Ende'), this.endValue, this.markEnd, this.playBeforeEnd),
                        nudgeRow('endSec'),
                    ),
                    this.durationText,
                    el(
                        'div',
                        { class: 'editor-gain' },
                        el('label', { for: 'editor-gain' }, 'Pegel-Ausgleich'),
                        this.gainSlider,
                        this.gainValue,
                        this.gainReset,
                    ),
                    el(
                        'p',
                        { class: 'admin-muted editor-hint' },
                        'Macht diesen Abschnitt leiser, damit Aufnahmen ähnlich laut klingen. Der Player hier spielt zur Kontrolle mit diesem Pegel.',
                    ),
                    this.clearButton,
                ),
            ),
            el('section', { class: 'card' }, el('h2', {}, 'Ablaufplan'), this.itemList),
            this.orphanCard,
            el(
                'section',
                { class: 'card editor-savebar' },
                el('div', { class: 'admin-actions' }, this.saveButton, this.forceButton, this.discardButton, this.dirtyMark),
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
        this.gainSlider.addEventListener('input', () => this.setGain(Number(this.gainSlider.value)));
        this.gainReset.addEventListener('click', () => this.setGain(0));
        this.clearButton.addEventListener('click', () => this.clearTiming());
        this.saveButton.addEventListener('click', () => void this.save(false));
        this.forceButton.addEventListener('click', () => void this.save(true));
        this.discardButton.addEventListener('click', () => void this.reload());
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

    private item(id: number | null): CtAgendaItemLike | undefined {
        return id === null ? undefined : this.items.find((item) => item.id === id);
    }

    private kindOf(item: CtAgendaItemLike): SegmentKind | null {
        return effectiveSegmentKind(item, this.overrides.get(item.id));
    }

    private titleOf = (id: number): string => {
        const item = this.item(id);
        return item ? itemTitle(item, this.data.songsById) || '(ohne Titel)' : `Ablaufpunkt ${id}`;
    };

    /** The draft of the selected item, created on first use with the service's video. */
    private draft(create = false): TimingDraft | null {
        if (this.selectedId === null) return null;
        let draft = this.drafts.get(this.selectedId);
        if (!draft && create) {
            draft = { youtubeVideoId: this.videoId ?? '', startSec: null, endSec: null, gainDb: 0 };
            this.drafts.set(this.selectedId, draft);
        }
        return draft ?? null;
    }

    private selectedVideo(): string {
        return this.draft()?.youtubeVideoId || this.videoId || '';
    }

    private markDirty(): void {
        this.dirty = true;
        this.dirtyMark.textContent = 'Ungespeicherte Änderungen';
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
            this.videoState.textContent = 'Kein gültiger YouTube-Link.';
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
        this.markDirty();
        this.videoState.textContent = next
            ? moved
                ? `${moved} vorhandene Zeitmarken beziehen sich jetzt auf dieses Video.`
                : 'Video übernommen.'
            : 'Keine Aufnahme.';
        this.loadSelectedVideo();
        this.renderAll();
    }

    private loadSelectedVideo(): void {
        if (!this.player) return;
        this.player.setVideo(this.selectedVideo(), this.draft()?.startSec ?? 0);
        this.player.setGain(normalizeGainDb(this.draft()?.gainDb));
    }

    private select(id: number): void {
        if (id === this.selectedId) return;
        const before = this.selectedVideo();
        this.selectedId = id;
        this.timelineMode = 'song';
        const draft = this.draft();
        if (this.selectedVideo() !== before) this.loadSelectedVideo();
        else {
            this.player?.setGain(normalizeGainDb(draft?.gainDb));
            if (draft?.startSec !== null && draft?.startSec !== undefined) this.player?.seekTo(draft.startSec);
        }
        this.setStatus('');
        this.renderAll();
    }

    private step(direction: 1 | -1): void {
        const segments = this.items.filter((item) => this.kindOf(item));
        const index = segments.findIndex((item) => item.id === this.selectedId);
        const next = segments[index + direction] ?? (index === -1 ? segments[0] : undefined);
        if (next) this.select(next.id);
    }

    private togglePlay(): void {
        if (!this.player || !this.playerReady) return;
        if (this.player.isPlaying()) this.player.pause();
        else this.player.play();
    }

    private mark(which: 'startSec' | 'endSec'): void {
        const item = this.item(this.selectedId);
        const time = this.player?.currentTime();
        if (!item || !this.playerReady || time === null || time === undefined || !this.selectedVideo()) {
            this.setStatus('Player noch nicht bereit oder keine Aufnahme eingetragen.', true);
            return;
        }
        const draft = this.draft(true)!;
        const value = roundTenth(time);
        if (which === 'endSec' && draft.startSec !== null && value <= draft.startSec) {
            this.setStatus(`Das Ende muss nach dem Start (${formatClock(draft.startSec, true)}) liegen.`, true);
            return;
        }
        draft.youtubeVideoId ||= this.selectedVideo();
        draft[which] = value;
        if (which === 'startSec' && draft.endSec !== null && draft.endSec <= value) draft.endSec = null;
        // Marking an item that the Ablaufplan doesn't suggest makes it a segment.
        if (!this.kindOf(item)) {
            this.overrides.set(item.id, { ...this.overrides.get(item.id), kind: 'song' });
        }
        if (isCompleteDraft(draft)) this.timelineMode = 'song';
        this.markDirty();
        this.setStatus(`${which === 'startSec' ? 'Start' : 'Ende'} bei ${formatClock(value, true)} gesetzt.`);
        this.renderAll();
    }

    private nudge(which: 'startSec' | 'endSec', offset: number): void {
        const draft = this.draft();
        if (!draft || draft[which] === null) return;
        const next = roundTenth(Math.max(0, draft[which]! + offset));
        const other = which === 'startSec' ? draft.endSec : draft.startSec;
        if (other !== null && (which === 'startSec' ? next >= other : next <= other)) {
            this.setStatus('Start muss vor dem Ende liegen.', true);
            return;
        }
        draft[which] = next;
        this.markDirty();
        this.player?.seekTo(which === 'endSec' ? Math.max(0, next - 3) : next);
        this.setStatus(`${which === 'startSec' ? 'Start' : 'Ende'}: ${formatClock(next, true)}`);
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
    }

    private clearTiming(): void {
        if (this.selectedId === null || !this.drafts.has(this.selectedId)) return;
        this.drafts.delete(this.selectedId);
        this.markDirty();
        this.setStatus('Zeitmarke entfernt (wird beim Speichern gelöscht).');
        this.renderAll();
    }

    private updateOverride(): void {
        const item = this.item(this.selectedId);
        if (!item) return;
        const override = makeOverride(
            autoSegmentKind(item),
            this.kindSelect.value as KindChoice,
            parseTags(this.tagsInput.value),
        );
        if (override) this.overrides.set(item.id, override);
        else this.overrides.delete(item.id);
        this.markDirty();
        this.renderAll();
    }

    private reassignOrphan(orphanId: number, targetId: number): void {
        const draft = this.drafts.get(orphanId);
        const override = this.overrides.get(orphanId);
        if (draft) {
            this.drafts.delete(orphanId);
            this.drafts.set(targetId, draft);
        }
        if (override) {
            this.overrides.delete(orphanId);
            this.overrides.set(targetId, override);
        }
        this.markDirty();
        this.selectedId = targetId;
        this.renderAll();
    }

    private removeOrphan(orphanId: number): void {
        this.drafts.delete(orphanId);
        this.overrides.delete(orphanId);
        this.markDirty();
        this.renderAll();
    }

    private async save(force: boolean): Promise<void> {
        if (this.busy) return;
        const problems = draftProblems(this.drafts, this.titleOf);
        if (problems.length > 0) {
            this.setStatus(`Nicht gespeichert:\n${problems.join('\n')}`, true);
            return;
        }
        this.busy = true;
        this.renderSaveBar();
        this.setStatus('Speichert …');
        try {
            const entry = entryFromDrafts({
                eventId: this.options.eventId,
                youtubeVideoId: this.videoId,
                drafts: this.drafts,
                overrides: this.overrides,
                now: new Date(),
                by: this.data.by,
            });
            this.loaded = await saveRecordingChecked(this.store, entry, this.loaded, force);
            const service = buildCatalogService({
                event: this.data.event,
                agenda: this.data.agenda,
                songsById: this.data.songsById,
                recording: entry,
                settings: { ...DEFAULT_SETTINGS, musicServiceIds: this.data.musicIds },
            });
            await publishService(this.store, service);
            this.dirty = false;
            this.dirtyMark.textContent = '';
            this.forceButton.hidden = true;
            const timed = service.segments.filter((segment) => segment.timing).length;
            this.setStatus(
                `Gespeichert und veröffentlicht: ${timed} von ${service.segments.length} Abschnitten mit Zeitmarke. ` +
                    'In der Jukebox sichtbar nach Neuladen der Seite.',
            );
        } catch (error) {
            if (error instanceof RecordingConflictError) {
                this.forceButton.hidden = false;
                this.setStatus(error.message, true);
            } else {
                this.setStatus(`Speichern fehlgeschlagen: ${errorText(error)}`, true);
            }
        } finally {
            this.busy = false;
            this.renderSaveBar();
        }
    }

    private async reload(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            this.loaded = (await readRecordings(this.store)).get(this.options.eventId);
            this.videoId = this.loaded?.data.youtubeVideoId ?? null;
            this.drafts = draftsFromEntry(this.loaded?.data);
            this.overrides = this.overridesFrom(this.loaded?.data);
            this.dirty = false;
            this.dirtyMark.textContent = '';
            this.forceButton.hidden = true;
            this.videoState.textContent = '';
            this.loadSelectedVideo();
            this.setStatus('Gespeicherten Stand neu geladen.');
        } catch (error) {
            this.setStatus(`Laden fehlgeschlagen: ${errorText(error)}`, true);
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
        this.saveButton.disabled = this.busy;
        this.forceButton.disabled = this.busy;
        this.discardButton.disabled = this.busy;
    }

    private renderMarks(): void {
        const item = this.item(this.selectedId);
        const draft = this.draft();
        if (!item) {
            this.selectedTitle.textContent = 'Kein Ablaufpunkt ausgewählt';
            this.selectedMeta.textContent = '';
        } else {
            const kind = this.kindOf(item);
            this.selectedTitle.textContent = this.titleOf(item.id);
            const auto = autoSegmentKind(item);
            this.selectedMeta.textContent =
                `Ablaufpunkt ${item.position}` +
                ` · ${kind ? SEGMENT_KIND_LABELS[kind] : 'kein Abschnitt'}` +
                (auto ? ` (laut Ablauf: ${SEGMENT_KIND_LABELS[auto]})` : '') +
                (draft?.youtubeVideoId && draft.youtubeVideoId !== this.videoId ? ` · eigenes Video ${draft.youtubeVideoId}` : '');
            const override = this.overrides.get(item.id);
            this.kindSelect.value = override?.kind ?? 'auto';
            if (document.activeElement !== this.tagsInput) this.tagsInput.value = (override?.tags ?? []).join(', ');
        }
        this.startValue.textContent = formatClock(draft?.startSec, true);
        this.endValue.textContent = formatClock(draft?.endSec, true);
        if (draft && isCompleteDraft(draft)) {
            this.durationText.textContent = `Dauer ${formatClock(draft.endSec - draft.startSec)}`;
        } else if (draft && (draft.startSec !== null || draft.endSec !== null)) {
            this.durationText.textContent = 'Start und Ende setzen, sonst kann nicht gespeichert werden.';
        } else {
            this.durationText.textContent = 'Noch keine Zeitmarke. Video abspielen und am Anfang „Start setzen“.';
        }
        const gainDb = normalizeGainDb(draft?.gainDb);
        if (document.activeElement !== this.gainSlider) this.gainSlider.value = String(gainDb);
        this.gainValue.textContent = formatGainDb(gainDb);
    }

    private renderControls(): void {
        const item = this.item(this.selectedId);
        const draft = this.draft();
        const ready = this.playerReady && Boolean(this.selectedVideo());
        for (const control of [this.playButton, this.backButton, this.forwardButton]) control.disabled = !ready;
        this.markStart.disabled = !ready || !item;
        this.markEnd.disabled = !ready || !item;
        this.playFromStart.disabled = !ready || draft?.startSec === null || !draft;
        this.playBeforeEnd.disabled = !ready || draft?.endSec === null || !draft;
        const complete = isCompleteDraft(draft);
        for (const nudge of this.nudgeButtons) nudge.disabled = !draft;
        this.gainSlider.disabled = !complete;
        this.gainReset.disabled = !complete || normalizeGainDb(draft?.gainDb) === 0;
        this.clearButton.disabled = !draft;
        this.kindSelect.disabled = !item;
        this.tagsInput.disabled = !item;
        this.timeline.disabled = !ready || (this.player?.duration() ?? 0) <= 0;
    }

    private renderItems(): void {
        this.itemList.replaceChildren(
            ...this.items.map((item) => {
                if (!isTimeableItem(item)) {
                    return el('li', { class: 'editor-item-header' }, item.title);
                }
                const kind = this.kindOf(item);
                const draft = this.drafts.get(item.id);
                const tags = this.overrides.get(item.id)?.tags ?? [];
                const timing =
                    draft && (draft.startSec !== null || draft.endSec !== null)
                        ? `${formatClock(draft.startSec)}–${formatClock(draft.endSec)}`
                        : kind
                          ? 'fehlt'
                          : '';
                const entry = el(
                    'button',
                    {
                        type: 'button',
                        class: 'editor-item-button',
                        ...(item.id === this.selectedId ? { 'aria-current': 'true' } : {}),
                    },
                    el('span', { class: 'editor-item-title' }, this.titleOf(item.id)),
                    el('span', { class: `editor-kind${kind ? '' : ' is-none'}` }, kind ? SEGMENT_KIND_LABELS[kind] : '–'),
                    el('span', { class: 'editor-item-tags' }, tags.join(', ')),
                    el(
                        'span',
                        { class: `editor-item-timing${draft && isCompleteDraft(draft) ? ' is-done' : kind ? ' is-missing' : ''}` },
                        timing,
                    ),
                );
                entry.addEventListener('click', () => this.select(item.id));
                return el('li', { class: kind ? 'editor-item' : 'editor-item is-other' }, entry);
            }),
        );
    }

    private renderOrphans(): void {
        const orphans = orphanIds(this.drafts, this.overrides, this.itemIds);
        this.orphanCard.hidden = orphans.length === 0;
        if (orphans.length === 0) {
            this.orphanCard.replaceChildren();
            return;
        }
        const targets = this.items.filter((item) => isTimeableItem(item) && !this.drafts.has(item.id));
        this.orphanCard.replaceChildren(
            el('h2', {}, 'Zeitmarken ohne Ablaufpunkt'),
            el(
                'p',
                { class: 'admin-muted' },
                'Diese Ablaufpunkte gibt es im Ablaufplan nicht mehr (wurde er nachträglich geändert?). Einem Ablaufpunkt zuordnen oder entfernen.',
            ),
            el(
                'ul',
                { class: 'editor-orphan-list' },
                ...orphans.map((id) => {
                    const draft = this.drafts.get(id);
                    const select = el('select', { class: 'field-control', 'aria-label': `Zeitmarke ${id} zuordnen` });
                    select.append(el('option', { value: '' }, 'Zuordnen zu …'));
                    for (const target of targets) select.append(el('option', { value: String(target.id) }, this.titleOf(target.id)));
                    select.addEventListener('change', () => {
                        if (select.value) this.reassignOrphan(id, Number(select.value));
                    });
                    const remove = button('Entfernen', 'secondary', 'editor-small');
                    remove.addEventListener('click', () => this.removeOrphan(id));
                    return el(
                        'li',
                        {},
                        el('span', {}, `Ablaufpunkt ${id}: ${draft ? `${formatClock(draft.startSec)}–${formatClock(draft.endSec)}` : 'nur Art/Tags'}`),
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
        this.timelineLabel.textContent = range.isSongRange ? 'Abschnitt' : 'Ganze Aufnahme';
        const complete = isCompleteDraft(draft) ? draft : null;
        this.timelineModeButton.hidden = !complete;
        this.timelineModeButton.textContent = this.timelineMode === 'song' ? 'Ganze Aufnahme' : 'Nur Abschnitt';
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
            const label = playing ? 'Pausieren' : 'Abspielen';
            this.playButton.innerHTML = icon(playing ? 'pause' : 'play');
            this.playButton.setAttribute('aria-label', label);
            this.playButton.title = `${label} (Leertaste)`;
        }
        this.timeline.disabled = (this.player.duration() ?? 0) <= 0;
        this.renderTimeline(time);
    }
}
