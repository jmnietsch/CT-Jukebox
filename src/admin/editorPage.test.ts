// @vitest-environment jsdom
/*
 * Page-level tests for the timing editor (mountEditor). They drive the real page through its
 * DOM with an in-memory KV store and a fake ChurchTools API; only the YouTube player (network)
 * and the YouTube Data API are replaced. The editor model itself is unit tested in
 * editorModel.test.ts; these tests check the wiring: what the page shows, and what lands in
 * the store when the admin saves.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { CtAgendaLike } from '../catalog/build';
import { agenda as fixtureAgenda, event as fixtureEvent, songs as fixtureSongs } from '../catalog/fixtures/ct';
import type { CatalogService, RecordingEntry } from '../catalog/types';
import { fakeCtApi, fakeKv, flush, httpError, type FakeCtApi, type FakeKv, type Route } from '../test-support/fakes';
import { fetchVideo } from '../youtube/dataApi';
import { mountEditor } from './editorPage';

// ---------- YouTube stubs (youtube.com is never loaded) ----------

const { FakePlayer } = vi.hoisted(() => {
    /** Stand-in for YouTubeAdminPlayer: a controllable clock instead of an iframe. */
    class FakePlayer {
        static instances: FakePlayer[] = [];
        readonly container: HTMLElement;
        readonly onReady: () => void;
        readonly onError: (message: string) => void;
        ready = false;
        time = 0;
        playing = false;
        length = 3600;
        gain = 0;
        videos: Array<{ videoId: string; startSeconds: number }> = [];
        seeks: number[] = [];

        constructor(container: HTMLElement, onReady: () => void, onError: (message: string) => void) {
            this.container = container;
            this.onReady = onReady;
            this.onError = onError;
            FakePlayer.instances.push(this);
        }
        becomeReady(): void {
            this.ready = true;
            this.onReady();
        }
        setVideo(videoId: string, startSeconds = 0): void {
            this.videos.push({ videoId, startSeconds });
        }
        setGain(gainDb: number): void {
            this.gain = gainDb;
        }
        play(): void {
            this.playing = true;
        }
        pause(): void {
            this.playing = false;
        }
        currentTime(): number | null {
            return this.ready ? this.time : null;
        }
        isPlaying(): boolean {
            return this.ready && this.playing;
        }
        duration(): number {
            return this.ready ? this.length : 0;
        }
        seekBy(offset: number): void {
            this.seekTo(this.time + offset);
        }
        seekTo(seconds: number): void {
            this.time = Math.max(0, Math.min(this.length, seconds));
            this.seeks.push(this.time);
        }
    }
    return { FakePlayer };
});

vi.mock('../jukebox/player/youtubeAdmin', () => ({ YouTubeAdminPlayer: FakePlayer }));
vi.mock('../youtube/dataApi', () => ({
    fetchVideo: vi.fn(async () => {
        throw new Error('no network in tests');
    }),
}));

type Player = InstanceType<typeof FakePlayer>;

// ---------- Fixtures ----------

const EVENT_ID = 2064;
const VIDEO = 'abcdefghijk';
const OTHER_VIDEO = 'ZYXWVUTSRQP';

/** The stored entry as an earlier save by "Paul Früher" left it: only item 901 is timed. */
function storedRecording(overrides: Partial<RecordingEntry> = {}): RecordingEntry {
    return {
        version: 1,
        eventId: EVENT_ID,
        youtubeVideoId: VIDEO,
        timings: { '901': { startSec: 100, endSec: 340, gainDb: 0 } },
        updatedAt: '2026-11-16T10:00:00.000Z',
        updatedBy: { personId: 9, name: 'Paul Früher' },
        ...overrides,
    };
}

interface MountOptions {
    /** Stored entry for this service before the page loads; null = none. */
    recording?: RecordingEntry | null;
    kv?: FakeKv;
    agenda?: CtAgendaLike | Route;
    routes?: Record<string, unknown | Route>;
    /** Replaces the KV client handed to the page (to inject failures). */
    wrapClient?: (kv: FakeKv) => FakeKv['client'];
}

interface Mounted {
    app: HTMLElement;
    kv: FakeKv;
    api: FakeCtApi;
    player: Player;
}

function songsRoute(params: Record<string, unknown> | undefined): unknown {
    const ids = params?.ids as number[] | undefined;
    if (ids) return fixtureSongs.filter((song) => ids.includes(song.id!));
    const query = String(params?.query ?? '').toLowerCase();
    return [...fixtureSongs, { id: 80, name: 'Großer Gott, wir loben dich', ccli: '1' }].filter((song) =>
        (song.name ?? '').toLowerCase().includes(query),
    );
}

async function waitFor(check: () => boolean, what: string): Promise<void> {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (check()) return;
    throw new Error(`timed out waiting for ${what}`);
}

async function mount(options: MountOptions = {}): Promise<Mounted> {
    const kv = options.kv ?? fakeKv();
    const recording = options.recording === undefined ? storedRecording() : options.recording;
    if (recording) kv.seed('recordings', recording);
    const api = fakeCtApi({
        [`/events/${EVENT_ID}`]: fixtureEvent,
        [`/events/${EVENT_ID}/agenda`]: options.agenda ?? fixtureAgenda,
        '/whoami': { id: 5, firstName: 'Eva', lastName: 'Editor' },
        '/services': [
            { id: 7, name: 'Musik' },
            { id: 3, name: 'Technik' },
        ],
        '/songs': songsRoute,
        ...options.routes,
    });
    const app = document.createElement('div');
    document.body.append(app);
    const before = FakePlayer.instances.length;
    mountEditor(app, {
        api,
        kv: options.wrapClient ? options.wrapClient(kv) : kv.client,
        extensionKey: 'lobpreis-jukebox',
        eventId: EVENT_ID,
        adminHref: '/admin',
        jukeboxHref: '/jukebox',
        ctBase: 'https://example.church.tools/',
    });
    await waitFor(
        () => Boolean(app.querySelector('.editor-items li') || app.querySelector('.banner.error-message')),
        'the editor to load',
    );
    const player = FakePlayer.instances[before];
    return { app, kv, api, player };
}

// ---------- DOM helpers ----------

function buttonNamed(root: ParentNode, text: string): HTMLButtonElement {
    const found = [...root.querySelectorAll('button')].find(
        (candidate) => candidate.textContent?.trim() === text || candidate.getAttribute('aria-label') === text,
    );
    if (!found) throw new Error(`no button "${text}"`);
    return found;
}

/** The list row (li.editor-item) whose title starts with `title`. */
function row(root: ParentNode, title: string): HTMLLIElement {
    const found = [...root.querySelectorAll<HTMLLIElement>('.editor-items li.editor-item')].find((li) =>
        li.querySelector('.editor-item-title')?.textContent?.startsWith(title),
    );
    if (!found) throw new Error(`no row "${title}"`);
    return found;
}

function timingOf(root: ParentNode, title: string): string {
    return row(root, title).querySelector('.editor-item-timing')?.textContent ?? '';
}

function selectRow(root: ParentNode, title: string): void {
    row(root, title).querySelector('button')!.click();
}

function selectedRowTitle(root: ParentNode): string | null | undefined {
    return root.querySelector('.editor-items [aria-current="true"] .editor-item-title')?.textContent;
}

function statusOf(root: ParentNode): HTMLElement {
    return root.querySelector<HTMLElement>('.editor-savebar [role="status"]')!;
}

function dirtyText(root: ParentNode): string | null {
    return root.querySelector('.editor-dirty')!.textContent;
}

function setField(element: HTMLInputElement | HTMLSelectElement, value: string, type = 'change'): void {
    element.value = value;
    element.dispatchEvent(new Event(type, { bubbles: true }));
}

function setChecked(box: HTMLInputElement, checked: boolean): void {
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Marks the selected segment from `start` to `end` with the S/E buttons at those player times. */
function markSelected(root: ParentNode, player: Player, start: number, end: number): void {
    player.time = start;
    buttonNamed(root, 'Setzen (S)').click();
    player.time = end;
    buttonNamed(root, 'Setzen (E)').click();
}

async function save(root: ParentNode, label = 'Speichern und veröffentlichen'): Promise<void> {
    buttonNamed(root, label).click();
    await waitFor(() => statusOf(root).textContent !== 'Speichert …', 'the save to finish');
    await flush(2);
}

function recordings(kv: FakeKv): RecordingEntry[] {
    return (kv.dump().recordings ?? []) as RecordingEntry[];
}

function catalog(kv: FakeKv): CatalogService[] {
    return (kv.dump().catalog ?? []) as CatalogService[];
}

/** Overwrites the stored value of this service in place, as another editor's save would. */
async function overwriteStored(kv: FakeKv, entry: RecordingEntry): Promise<void> {
    const base = '/custommodules/4/customdatacategories';
    const categories = await kv.client.get<Array<{ id: number; shorty: string }>>(base);
    const categoryId = categories.find((category) => category.shorty === 'recordings')!.id;
    const values = await kv.client.get<Array<{ id: number; value: string }>>(`${base}/${categoryId}/customdatavalues`);
    const value = values.find(
        (candidate) => (JSON.parse(candidate.value) as RecordingEntry).eventId === entry.eventId,
    )!;
    await kv.client.put(`${base}/${categoryId}/customdatavalues/${value.id}`, { value: JSON.stringify(entry) });
}

function keydown(key: string, target: EventTarget = window, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
}

// ---------- Isolation: the page adds window listeners and an interval that are never removed ----------

let addListener: MockInstance<typeof window.addEventListener>;
let startInterval: MockInstance<typeof window.setInterval>;

beforeEach(() => {
    addListener = vi.spyOn(window, 'addEventListener');
    startInterval = vi.spyOn(window, 'setInterval');
});

afterEach(() => {
    for (const [type, listener, options] of addListener.mock.calls) {
        if (listener) window.removeEventListener(type, listener, options);
    }
    for (const result of startInterval.mock.results) {
        if (result.type === 'return') window.clearInterval(result.value);
    }
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

// ---------- Tests ----------

describe('editor page: loading a service', () => {
    /**
     * Claim: The page lists the service's Ablaufplan in order, with section headers, song titles from the song database, and shows the service date and name in the heading.
     * Checks: the text of every li in .editor-items in order, the header class of "Ankommen", the h1 text, and the selected sermon's meta line saying it is a "Predigt" by the Ablauf.
     */
    it('shows the agenda items in order with headers, song names, heading and kind', async () => {
        const { app } = await mount();

        const rows = [...app.querySelectorAll('.editor-items > li')];
        expect(rows.map((li) => li.querySelector('.editor-item-title')?.textContent ?? li.textContent)).toEqual([
            'Ankommen',
            'FJ5, 126 - Ich folge dir',
            'Predigt',
            'FJ4, 130 - Heilig, heilig das Lamm Gottes',
            'Großer Gott, wir loben dich',
        ]);
        expect(rows[0].classList.contains('editor-item-header')).toBe(true);
        expect(app.querySelector('h1')?.textContent).toBe('15. November 2026 · Gottesdienst');
        expect(app.querySelector('.editor-selected-meta')?.textContent).toBe(
            'Ablaufpunkt 3 · Predigt (laut Ablauf: Predigt)',
        );
    });

    /**
     * Claim: A service with a stored recording shows its video, the saved timing of the timed segment, the progress count and an "all saved" state, and hands the video to the player.
     * Checks: the video input value, the timing text and is-done class of row 901, the progress text, the dirty marker text, the disabled save button, and the video id the fake player received once ready.
     */
    it('shows the stored recording, its timings and loads the video into the player', async () => {
        const { app, player } = await mount();
        player.becomeReady();

        expect(app.querySelector<HTMLInputElement>('#editor-video')!.value).toBe(VIDEO);
        expect(timingOf(app, 'FJ5, 126')).toBe('01:40–05:40');
        expect(row(app, 'FJ5, 126').querySelector('.editor-item-timing')!.classList.contains('is-done')).toBe(true);
        expect(timingOf(app, 'Predigt')).toBe('fehlt');
        expect(app.querySelector('.editor-progress')?.textContent).toBe('1 von 4 markiert');
        expect(dirtyText(app)).toBe('Alles gespeichert');
        expect(buttonNamed(app, 'Speichern und veröffentlichen').disabled).toBe(true);
        expect(player.videos.at(-1)?.videoId).toBe(VIDEO);
    });

    /**
     * Claim: The first segment without a timing is selected on load, so the admin can start marking right away.
     * Checks: the aria-current row title and the selected-segment heading ("Predigt", the first untimed segment, since 901 is already timed).
     */
    it('selects the first segment that still needs a timing', async () => {
        const { app } = await mount();

        expect(selectedRowTitle(app)).toBe('Predigt');
        expect(app.querySelector('.editor-selected-title')?.textContent).toBe('Predigt');
    });

    /**
     * Claim: A service without any recording shows every segment as missing, an empty video field, and keeps marking and suggesting disabled until a video is entered.
     * Checks: the video input value, the "fehlt" timing of all four segments, the progress text, and the disabled state of "Setzen (S)", "Setzen (E)" and "Zeitmarken vorschlagen" after the player is ready; then, after entering a valid YouTube link, the same three buttons being enabled.
     */
    it('without a recording: all segments missing, marking and suggestions disabled', async () => {
        const { app, player } = await mount({ recording: null });
        player.becomeReady();

        expect(app.querySelector<HTMLInputElement>('#editor-video')!.value).toBe('');
        for (const title of ['FJ5, 126', 'Predigt', 'FJ4, 130', 'Großer Gott'])
            expect(timingOf(app, title)).toBe('fehlt');
        expect(app.querySelector('.editor-progress')?.textContent).toBe('0 von 4 markiert');
        expect(buttonNamed(app, 'Setzen (S)').disabled).toBe(true);
        expect(buttonNamed(app, 'Setzen (E)').disabled).toBe(true);
        expect(buttonNamed(app, 'Zeitmarken vorschlagen').disabled).toBe(true);

        setField(app.querySelector<HTMLInputElement>('#editor-video')!, `https://youtu.be/${VIDEO}`);
        expect(buttonNamed(app, 'Setzen (S)').disabled).toBe(false);
        expect(buttonNamed(app, 'Setzen (E)').disabled).toBe(false);
        expect(buttonNamed(app, 'Zeitmarken vorschlagen').disabled).toBe(false);
    });

    /**
     * Claim: When the service has no Ablaufplan in ChurchTools (agenda 404), the page says so instead of showing an empty editor.
     * Checks: the error banner text and that no item list or save button was rendered.
     */
    it('agenda 404: shows "keinen Ablaufplan" and no editor', async () => {
        const { app } = await mount({
            agenda: () => {
                throw httpError(404);
            },
        });

        expect(app.querySelector('.banner.error-message')?.textContent).toBe(
            'Dieser Gottesdienst hat keinen Ablaufplan. Bitte zuerst in ChurchTools anlegen.',
        );
        expect(app.querySelector('.editor-items')).toBeNull();
        expect(app.querySelector('.editor-savebar')).toBeNull();
    });

    /**
     * Claim: When the extension's module is not installed under the configured key, the page shows the "nicht installiert" message.
     * Checks: the error banner text for a KV store whose only module has another key.
     */
    it('module missing: shows that the extension is not installed', async () => {
        const { app } = await mount({ kv: fakeKv('other-extension'), recording: null });

        expect(app.querySelector('.banner.error-message')?.textContent).toBe(
            'Die Erweiterung „lobpreis-jukebox“ ist in ChurchTools nicht installiert.',
        );
    });

    /**
     * Claim: Any other failure while loading (e.g. an HTTP 500 from ChurchTools) is shown as "Der Editor konnte nicht geladen werden" with the HTTP status.
     * Checks: the error banner text when /whoami throws HTTP 500.
     */
    it('other load error: shows the generic load error with the status', async () => {
        const { app } = await mount({
            routes: {
                '/whoami': () => {
                    throw httpError(500);
                },
            },
        });

        expect(app.querySelector('.banner.error-message')?.textContent).toBe(
            'Der Editor konnte nicht geladen werden: HTTP 500',
        );
    });
});

describe('editor page: editing and saving', () => {
    /**
     * Claim: Marking start and end of a segment and saving stores the timing in the service's recording entry (keeping earlier timings, recording who saved) and republishes the service to the catalog.
     * Checks: the single stored recordings entry (timings 901 unchanged, 902 = 120.5–1500, updatedBy Eva Editor), the published catalog entry (eventId, video id, sermon segment kind and timing), the success status text, the "Alles gespeichert" marker and the disabled save button.
     */
    it('mark + save writes the recording entry and publishes the catalog service', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();

        markSelected(app, player, 120.54, 1500);
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');
        await save(app);

        const stored = recordings(kv);
        expect(stored).toHaveLength(1);
        expect(stored[0].timings).toEqual({
            '901': { startSec: 100, endSec: 340, gainDb: 0 },
            '902': { startSec: 120.5, endSec: 1500, gainDb: 0 },
        });
        expect(stored[0].updatedBy).toEqual({ personId: 5, name: 'Eva Editor' });
        const published = catalog(kv);
        expect(published).toHaveLength(1);
        expect(published[0].eventId).toBe(EVENT_ID);
        expect(published[0].youtubeVideoId).toBe(VIDEO);
        expect(published[0].segments.find((segment) => segment.agendaItemId === 902)).toMatchObject({
            kind: 'sermon',
            timing: { startSec: 120.5, endSec: 1500, gainDb: 0 },
        });
        expect(statusOf(app).textContent).toContain(
            'Gespeichert und veröffentlicht: 2 von 4 Abschnitten mit Zeitmarke.',
        );
        expect(dirtyText(app)).toBe('Alles gespeichert');
        expect(buttonNamed(app, 'Speichern und veröffentlichen').disabled).toBe(true);
    });

    /**
     * Claim: Saving a service that is hidden in the Verwaltung keeps it hidden and does not publish it.
     * Checks: the stored entry still has hidden: true and the new timing of 902, the catalog stays empty, and the status says it is hidden and not published.
     */
    it('keeps a hidden service hidden and unpublished on save', async () => {
        const { app, kv, player } = await mount({ recording: { ...storedRecording(), hidden: true } });
        player.becomeReady();

        markSelected(app, player, 120.54, 1500);
        await save(app);

        const stored = recordings(kv);
        expect(stored).toHaveLength(1);
        expect(stored[0].hidden).toBe(true);
        expect(stored[0].timings['902']).toEqual({ startSec: 120.5, endSec: 1500, gainDb: 0 });
        expect(catalog(kv)).toEqual([]);
        expect(statusOf(app).textContent).toContain('Gespeichert: 2 von 4 Abschnitten mit Zeitmarke.');
        expect(statusOf(app).textContent).toContain('in der Verwaltung ausgeblendet und wird nicht veröffentlicht');
    });

    /**
     * Claim: Changing a segment's kind and tags in the details is saved as an override and reaches the published catalog.
     * Checks: entry.segments["904"] = {kind: instrumental, tags: [ostern, taufe]} in the store, and the catalog segment 904 with that kind and tags.
     */
    it('kind and tags are saved as override and published', async () => {
        const { app, kv } = await mount();

        selectRow(app, 'Großer Gott');
        setField(app.querySelector<HTMLSelectElement>('#editor-kind')!, 'instrumental');
        setField(app.querySelector<HTMLInputElement>('#editor-tags')!, 'Ostern, Taufe ,ostern');
        await save(app);

        expect(recordings(kv)[0].segments).toEqual({ '904': { kind: 'instrumental', tags: ['ostern', 'taufe'] } });
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 904)).toMatchObject({
            kind: 'instrumental',
            tags: ['ostern', 'taufe'],
        });
    });

    /**
     * Claim: A sermon without its own title gets the YouTube video's title pre-filled in the title field, as an unsaved change to shorten; the shortened title is saved and published. Cleared, the sermon is named after its Ablaufpunkt.
     * Checks: the title field's value and placeholder, the dirty indicator, the row title, entry.segments["902"].title in the store and the catalog segment 902's title; then an emptied field gives "Predigt" in the catalog.
     */
    it('sermon title: pre-filled from the video title, shortened, saved; empty means Ablauf', async () => {
        const { app, kv } = await mount({
            recording: storedRecording({ videoTitle: 'Gottesdienst 15.11. – Hoffnung' }),
        });

        selectRow(app, 'Gottesdienst 15.11.');
        const title = app.querySelector<HTMLInputElement>('#editor-title')!;
        expect(title.closest('label')?.hidden).toBe(false);
        expect(title.value).toBe('Gottesdienst 15.11. – Hoffnung');
        expect(title.placeholder).toBe('Predigt');
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');

        setField(title, 'Hoffnung', 'input');
        expect(row(app, 'Hoffnung')).toBeTruthy();
        await save(app);
        expect(recordings(kv)[0].segments).toEqual({ '902': { title: 'Hoffnung' } });
        expect(recordings(kv)[0].videoTitle).toBe('Gottesdienst 15.11. – Hoffnung');
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 902)?.title).toBe('Hoffnung');

        setField(title, '', 'input');
        await save(app);
        expect(recordings(kv)[0].segments).toBeUndefined();
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 902)?.title).toBe('Predigt');
        expect(title.value).toBe('');
    });

    /**
     * Claim: Without a video title nothing is pre-filled: the sermon is named after its Ablaufpunkt and the page stays unchanged.
     * Checks: the empty title field, the dirty indicator and the row title.
     */
    it('sermon title: no video title, no pre-fill', async () => {
        const { app } = await mount();
        selectRow(app, 'Predigt');
        expect(app.querySelector<HTMLInputElement>('#editor-title')!.value).toBe('');
        expect(dirtyText(app)).toBe('Alles gespeichert');
    });

    /**
     * Claim: Every segment from the Ablauf can get its own title (e.g. a block the Ablauf only
     * calls "Lobpreis"); empty means the automatic title, which the field shows as placeholder.
     * Checks: the visible #editor-title with the automatic title as placeholder, entry.segments["901"].title
     * and the catalog segment's title after saving.
     */
    it('own title for a song from the Ablauf', async () => {
        const { app, kv } = await mount();
        selectRow(app, 'FJ5, 126');
        const title = app.querySelector<HTMLInputElement>('#editor-title')!;
        expect(title.closest('label')?.hidden).toBe(false);
        expect(title.placeholder).toContain('Ich folge dir');
        setField(title, 'Mein Titel', 'input');
        await save(app);

        expect(recordings(kv)[0].segments?.['901']).toEqual({ title: 'Mein Titel' });
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 901)?.title).toBe('Mein Titel');
    });

    /**
     * Claim: A segment from the Ablauf can be linked to a song from the database; the link wins
     * over the Ablauf's and names the segment, and unlinking goes back to the Ablauf's song.
     * Checks: "Im Ablauf verknüpft" before, "Verknüpft:" after picking, entry.segments["901"].songId = 80,
     * the catalog segment's songId and title, and no songId after "Verknüpfung lösen".
     */
    it('song link for a segment from the Ablauf', async () => {
        const { app, kv } = await mount();
        selectRow(app, 'FJ5, 126');
        expect(app.querySelector('.editor-song-linked')?.textContent).toContain('Im Ablauf verknüpft');
        setField(app.querySelector<HTMLInputElement>('#editor-song-search')!, 'großer', 'input');
        await waitFor(() => Boolean(app.querySelector('.editor-song-pick')), 'song results');
        buttonNamed(app, 'Großer Gott, wir loben dich').click();
        expect(app.querySelector('.editor-song-linked')?.textContent).toContain(
            'Verknüpft: Großer Gott, wir loben dich',
        );
        await save(app);

        expect(recordings(kv)[0].segments?.['901']).toEqual({ songId: 80 });
        const segment = catalog(kv)[0].segments.find((entry) => entry.agendaItemId === 901);
        expect(segment).toMatchObject({ songId: 80, title: 'Großer Gott, wir loben dich', fromTextItem: false });

        buttonNamed(app, 'Verknüpfung lösen').click();
        await save(app);
        expect(recordings(kv)[0].segments?.['901']).toBeUndefined();
    });

    /**
     * Claim: Hiding a segment ("In der Jukebox ausblenden") keeps its timing in the recording but leaves it out of the published catalog, and the row is labelled "ausgeblendet".
     * Checks: the "ausgeblendet" chip on row 901, entry.segments["901"].hidden and entry.timings["901"] in the store, and that no catalog segment has agendaItemId 901.
     */
    it('hide keeps the timing but removes the segment from the catalog', async () => {
        const { app, kv } = await mount();

        selectRow(app, 'FJ5, 126');
        setChecked(app.querySelector<HTMLInputElement>('#editor-hidden')!, true);
        expect(row(app, 'FJ5, 126').textContent).toContain('ausgeblendet');
        await save(app);

        const stored = recordings(kv)[0];
        expect(stored.segments?.['901']).toEqual({ hidden: true });
        expect(stored.timings['901']).toEqual({ startSec: 100, endSec: 340, gainDb: 0 });
        expect(catalog(kv)[0].segments.some((segment) => segment.agendaItemId === 901)).toBe(false);
    });

    /**
     * Claim: Choosing "Kein Abschnitt" for a recognised item removes it from the segment list's progress and from the published catalog.
     * Checks: the progress text going from "1 von 4" to "1 von 3", entry.segments["902"].kind = none, and no catalog segment 902.
     */
    it('"Kein Abschnitt" drops the item from progress and catalog', async () => {
        const { app, kv } = await mount();

        expect(app.querySelector('.editor-progress')?.textContent).toBe('1 von 4 markiert');
        selectRow(app, 'Predigt');
        setField(app.querySelector<HTMLSelectElement>('#editor-kind')!, 'none');
        expect(app.querySelector('.editor-progress')?.textContent).toBe('1 von 3 markiert');
        await save(app);

        expect(recordings(kv)[0].segments).toEqual({ '902': { kind: 'none' } });
        expect(catalog(kv)[0].segments.some((segment) => segment.agendaItemId === 902)).toBe(false);
    });

    /**
     * Claim: Pasting a YouTube link for a service without recording sets the video (as its id), and marks made with it are saved under that video.
     * Checks: the video state text, the video id given to the player, and the stored entry's youtubeVideoId and timing for 902.
     */
    it('entering a YouTube link sets the recording; marks are saved with it', async () => {
        const { app, kv, player } = await mount({ recording: null });
        player.becomeReady();

        setField(app.querySelector<HTMLInputElement>('#editor-video')!, `https://youtu.be/${VIDEO}?t=3`);
        expect(app.querySelector('.editor-head .admin-muted')?.textContent).toBe('Video übernommen.');
        expect(player.videos.at(-1)?.videoId).toBe(VIDEO);
        selectRow(app, 'Predigt');
        markSelected(app, player, 10, 20);
        await save(app);

        const stored = recordings(kv);
        expect(stored).toHaveLength(1);
        expect(stored[0].youtubeVideoId).toBe(VIDEO);
        expect(stored[0].timings['902']).toEqual({ startSec: 10, endSec: 20, gainDb: 0 });
    });

    /**
     * Claim: An invalid YouTube link is rejected with a message and does not change the recording.
     * Checks: aria-invalid on the video input, the "Kein gültiger YouTube-Link." text, the unchanged "Alles gespeichert" marker, and that the player got no new video.
     */
    it('invalid YouTube link is rejected', async () => {
        const { app, player } = await mount();
        player.becomeReady();
        const videosBefore = player.videos.length;

        const input = app.querySelector<HTMLInputElement>('#editor-video')!;
        setField(input, 'https://example.com/watch?v=nope');

        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(app.querySelector('.editor-head .admin-muted')?.textContent).toBe('Kein gültiger YouTube-Link.');
        expect(dirtyText(app)).toBe('Alles gespeichert');
        expect(player.videos.length).toBe(videosBefore);
    });

    /**
     * Claim: Saving with a segment that has a start but no end is refused with a message naming the segment, and nothing is written.
     * Checks: the error status text and is-error class, and that the KV store received no PUT/POST.
     */
    it('incomplete mark: save is refused and nothing is written', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();

        player.time = 50;
        buttonNamed(app, 'Setzen (S)').click();
        const writesBefore = kv.calls.filter((call) => !call.startsWith('GET')).length;
        await save(app);

        expect(statusOf(app).textContent).toBe('Nicht gespeichert:\n„Predigt“: Ende fehlt.');
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
        expect(kv.calls.filter((call) => !call.startsWith('GET')).length).toBe(writesBefore);
    });

    /**
     * Claim: An end mark before the start is refused with a message, and the end stays empty.
     * Checks: the error status text and the end value ("–") after marking start at 200 s and end at 150 s.
     */
    it('end before start is refused', async () => {
        const { app, player } = await mount();
        player.becomeReady();

        markSelected(app, player, 200, 150);

        expect(statusOf(app).textContent).toBe('Das Ende muss nach dem Start (03:20,0) liegen.');
        const values = [...app.querySelectorAll('.editor-mark-value')].map((value) => value.textContent);
        expect(values).toEqual(['03:20,0', '–']);
    });

    /**
     * Claim: "Zeitmarke löschen" removes a saved timing, and after saving it is gone from the store and the catalog.
     * Checks: row 901 showing "fehlt", the stored entry's timings being empty, and catalog segment 901 having timing null.
     */
    it('clearing a timing deletes it on save', async () => {
        const { app, kv } = await mount();

        selectRow(app, 'FJ5, 126');
        buttonNamed(app, 'Zeitmarke löschen').click();
        expect(timingOf(app, 'FJ5, 126')).toBe('fehlt');
        await save(app);

        expect(recordings(kv)[0].timings).toEqual({});
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 901)?.timing).toBeNull();
    });

    /**
     * Claim: The ±-nudge buttons move a mark and the moved value is what gets saved.
     * Checks: the start value text after "+1" and the stored start of 901 (100 -> 101).
     */
    it('nudging a mark changes the saved value', async () => {
        const { app, kv } = await mount();

        selectRow(app, 'FJ5, 126');
        const startNudges = app.querySelector('[aria-label="Start verschieben"]')!;
        buttonNamed(startNudges, '+1').click();
        expect(app.querySelector('.editor-mark-value')?.textContent).toBe('01:41,0');
        await save(app);

        expect(recordings(kv)[0].timings['901']).toEqual({ startSec: 101, endSec: 340, gainDb: 0 });
    });

    /**
     * Claim: Deselecting a musician under "Mitwirkende" for a song saves them as "without" and the published segment lists only who played.
     * Checks: the team checkbox labels (Anna, Miriam), entry.segments["901"].without = [14], and catalog segment 901's team = [Anna].
     */
    it('Mitwirkende: deselected person is saved and left out of the segment team', async () => {
        const { app, kv } = await mount();

        selectRow(app, 'FJ5, 126');
        const people = [...app.querySelectorAll<HTMLLabelElement>('.editor-team-person')];
        expect(people.map((label) => label.textContent)).toEqual(['Anna', 'Miriam']);
        setChecked(people[1].querySelector('input')!, false);
        await save(app);

        expect(recordings(kv)[0].segments).toEqual({ '901': { without: [14] } });
        expect(catalog(kv)[0].segments.find((segment) => segment.agendaItemId === 901)?.team).toEqual([
            { personId: 11, firstName: 'Anna' },
        ]);
    });

    /**
     * Claim: A hand-added segment ("Abschnitt hinzufügen") with a title and marks is saved as a manual segment and published.
     * Checks: the "Eigene Abschnitte (nicht im Ablauf)" header and the new row (is-manual) coming after it in the list, entry.manual.m1 and entry.timings.m1 in the store, and a catalog segment with manualKey m1.
     */
    it('hand-added segment is saved and published', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();

        buttonNamed(app, 'Abschnitt hinzufügen').click();
        setField(app.querySelector<HTMLInputElement>('#editor-title')!, 'Spontanes Lied', 'input');
        markSelected(app, player, 2000, 2200);
        expect([...app.querySelectorAll('.editor-item-header')].map((li) => li.textContent)).toContain(
            'Eigene Abschnitte (nicht im Ablauf)',
        );
        expect(row(app, 'Spontanes Lied').classList.contains('is-manual')).toBe(true);
        const ownHeader = [...app.querySelectorAll('.editor-item-header')].find(
            (li) => li.textContent === 'Eigene Abschnitte (nicht im Ablauf)',
        )!;
        expect(
            ownHeader.compareDocumentPosition(row(app, 'Spontanes Lied')) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        await save(app);

        const stored = recordings(kv)[0];
        expect(stored.manual).toEqual({ m1: { title: 'Spontanes Lied', kind: 'song' } });
        expect(stored.timings.m1).toEqual({ startSec: 2000, endSec: 2200, gainDb: 0 });
        expect(catalog(kv)[0].segments.find((segment) => segment.manualKey === 'm1')).toMatchObject({
            title: 'Spontanes Lied',
            timing: { startSec: 2000, endSec: 2200, gainDb: 0 },
        });
    });

    /**
     * Claim: "Teilen" creates a further part of an agenda item that starts where the item ends, and it is saved with its parent.
     * Checks: the new part row (is-part) title, its start value (05:40,0 = end of 901), and entry.manual.m1.parentAgendaItemId = 901 plus its timing after setting the end.
     */
    it('split creates a part starting at the parent end and saves it', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();

        selectRow(app, 'FJ5, 126');
        buttonNamed(app, 'Teilen: weiteren Teil anlegen').click();
        const part = row(app, 'FJ5, 126 - Ich folge dir (Teil 2)');
        expect(part.classList.contains('is-part')).toBe(true);
        expect(app.querySelector('.editor-mark-value')?.textContent).toBe('05:40,0');
        player.time = 400;
        buttonNamed(app, 'Setzen (E)').click();
        await save(app);

        const stored = recordings(kv)[0];
        expect(stored.manual?.m1).toMatchObject({ parentAgendaItemId: 901, kind: 'song' });
        expect(stored.timings.m1).toEqual({ startSec: 340, endSec: 400, gainDb: 0 });
    });

    /**
     * Claim: Searching the song database from a hand-added segment and picking a result links that song and saves its id.
     * Checks: the /songs request with the query, the result button, the "Verknüpft:" text, and entry.manual.m1.songId = 80 with the song's name as title.
     */
    it('song search links a song to a hand-added segment', async () => {
        const { app, kv, api } = await mount();

        buttonNamed(app, 'Abschnitt hinzufügen').click();
        setField(app.querySelector<HTMLInputElement>('#editor-song-search')!, 'großer', 'input');
        await waitFor(() => Boolean(app.querySelector('.editor-song-pick')), 'song results');
        expect(api.calls.some((call) => call.uri === '/songs' && call.params?.query === 'großer')).toBe(true);
        buttonNamed(app, 'Großer Gott, wir loben dich').click();
        expect(app.querySelector('.editor-song-linked')?.textContent).toContain(
            'Verknüpft: Großer Gott, wir loben dich',
        );
        await save(app);

        expect(recordings(kv)[0].manual?.m1).toEqual({
            title: 'Großer Gott, wir loben dich',
            kind: 'song',
            songId: 80,
        });
    });
});

describe('editor page: save conflicts and failures', () => {
    /**
     * Claim: If another editor saved this service after the page loaded, saving is refused with a conflict message and the other editor's data is not overwritten.
     * Checks: the status text naming "Maria Anders", the is-error class, the now visible "Trotzdem speichern" button, the stored entry still being Maria's (timing 903, updatedBy), no catalog write, and the "Ungespeicherte Änderungen" marker.
     */
    it("conflict: shows the error and keeps the other editor's entry", async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        const theirs = storedRecording({
            timings: { '903': { startSec: 1600, endSec: 1800, gainDb: 0 } },
            updatedAt: '2026-11-17T08:00:00.000Z',
            updatedBy: { personId: 77, name: 'Maria Anders' },
        });
        await overwriteStored(kv, theirs);

        await save(app);

        expect(statusOf(app).textContent).toContain('Dieser Gottesdienst wurde inzwischen von Maria Anders geändert');
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
        expect(buttonNamed(app, 'Trotzdem speichern').hidden).toBe(false);
        expect(recordings(kv)).toEqual([theirs]);
        expect(catalog(kv)).toEqual([]);
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');
    });

    /**
     * Claim: If the service had no recording when the page loaded and another editor created one meanwhile, saving is refused instead of adding a second entry.
     * Checks: the conflict status text, and that the store holds exactly the other editor's entry for this event (plus the unrelated entry of event 1).
     */
    it('conflict: entry created by someone else after load is not duplicated', async () => {
        const kv = fakeKv();
        const unrelated = storedRecording({ eventId: 1 });
        kv.seed('recordings', unrelated);
        const { app, player } = await mount({ kv, recording: null });
        player.becomeReady();
        setField(app.querySelector<HTMLInputElement>('#editor-video')!, VIDEO);
        markSelected(app, player, 10, 20);
        const theirs = storedRecording({ updatedBy: { personId: 77, name: 'Maria Anders' } });
        kv.seed('recordings', theirs);

        await save(app);

        expect(statusOf(app).textContent).toContain('von Maria Anders geändert');
        expect(recordings(kv)).toEqual([unrelated, theirs]);
    });

    /**
     * Claim: Even on a fresh install (no "recordings" category yet when the page loaded), a recording another editor created meanwhile is detected as a conflict and not duplicated.
     * Checks: the conflict status text, that the store holds only the other editor's entry for this event, and that the page never POSTed a (second) "recordings" category.
     * Fixed bug: KvStore cached the category list at load, so the conflict check looked through the stale cache, saw no conflict and POSTed a second entry.
     */
    it('conflict on a fresh install (category created by someone else after load) is detected', async () => {
        const kv = fakeKv();
        const { app, player } = await mount({ kv, recording: null });
        player.becomeReady();
        setField(app.querySelector<HTMLInputElement>('#editor-video')!, VIDEO);
        markSelected(app, player, 10, 20);
        const theirs = storedRecording({ updatedBy: { personId: 77, name: 'Maria Anders' } });
        kv.seed('recordings', theirs);

        await save(app);

        expect(statusOf(app).textContent).toContain('von Maria Anders geändert');
        expect(recordings(kv)).toEqual([theirs]);
        expect(kv.calls.filter((call) => call === 'POST /custommodules/4/customdatacategories')).toEqual([]);
    });

    /**
     * Claim: After a conflict, "Trotzdem speichern" overwrites the other editor's entry with the admin's version (in place, no duplicate) and publishes it.
     * Checks: one stored entry for the event with updatedBy Eva Editor and the admin's 902 timing, the published catalog entry, the hidden force button and "Alles gespeichert".
     */
    it('force save after conflict overwrites in place', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        await overwriteStored(
            kv,
            storedRecording({
                updatedAt: '2026-11-17T08:00:00.000Z',
                updatedBy: { personId: 77, name: 'Maria Anders' },
            }),
        );
        await save(app);

        await save(app, 'Trotzdem speichern');

        const stored = recordings(kv);
        expect(stored).toHaveLength(1);
        expect(stored[0].updatedBy?.name).toBe('Eva Editor');
        expect(stored[0].timings['902']).toEqual({ startSec: 400, endSec: 1500, gainDb: 0 });
        expect(catalog(kv)).toHaveLength(1);
        expect(buttonNamed(app, 'Trotzdem speichern').hidden).toBe(true);
        expect(dirtyText(app)).toBe('Alles gespeichert');
    });

    /**
     * Claim: Saving twice in a row by the same admin is not mistaken for a conflict (the page remembers its own last save).
     * Checks: the success status after the second save and the stored timing of the second change.
     */
    it('a second save of the same admin is not a conflict', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        await save(app);

        selectRow(app, 'FJ4, 130');
        markSelected(app, player, 1600, 1800);
        await save(app);

        expect(statusOf(app).textContent).toContain('Gespeichert und veröffentlicht: 3 von 4');
        expect(recordings(kv)[0].timings['903']).toEqual({ startSec: 1600, endSec: 1800, gainDb: 0 });
    });

    /**
     * Claim: When writing to the store fails, the page shows "Speichern fehlgeschlagen", keeps the unsaved changes (not reported as saved), and a retry saves them.
     * Checks: the error status text and is-error class, the "Ungespeicherte Änderungen" marker, the enabled save button, the unchanged stored entry and empty catalog; after retry the stored 902 timing.
     */
    it('write failure: error shown, changes kept, retry saves', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        kv.failNextWrite(new Error('Netzwerk weg'));

        await save(app);

        expect(statusOf(app).textContent).toBe('Speichern fehlgeschlagen: Netzwerk weg');
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');
        expect(buttonNamed(app, 'Speichern und veröffentlichen').disabled).toBe(false);
        expect(recordings(kv)).toEqual([storedRecording()]);
        expect(catalog(kv)).toEqual([]);

        await save(app);
        expect(recordings(kv)[0].timings['902']).toEqual({ startSec: 400, endSec: 1500, gainDb: 0 });
    });

    /**
     * Claim: When the recording is saved but publishing the catalog fails, the page reports the failure, stays unsaved, and a retry publishes without a false conflict.
     * Checks: the error status, the dirty marker, the stored 902 timing (proving the recording was written) and the empty catalog after the failure; after retry the success status and the published catalog entry.
     */
    it('publish failure after the recording was written: retry publishes without conflict', async () => {
        let writes = 0;
        let failAt = Infinity;
        const { app, kv, player } = await mount({
            wrapClient: (store) => {
                const guard = () => {
                    writes += 1;
                    if (writes === failAt) throw new Error('Katalog nicht erreichbar');
                };
                return {
                    get<T>(uri: string, params?: Record<string, unknown>) {
                        return store.client.get<T>(uri, params);
                    },
                    async post<T>(uri: string, body?: Record<string, unknown>) {
                        guard();
                        return store.client.post<T>(uri, body);
                    },
                    async put<T>(uri: string, body: Record<string, unknown>) {
                        guard();
                        return store.client.put<T>(uri, body);
                    },
                    async deleteApi<T>(uri: string) {
                        guard();
                        return store.client.deleteApi<T>(uri);
                    },
                };
            },
        });
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        // Write 1 is the recording PUT, write 2 the first catalog write.
        failAt = writes + 2;

        await save(app);

        expect(statusOf(app).textContent).toBe('Speichern fehlgeschlagen: Katalog nicht erreichbar');
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');
        expect(recordings(kv)[0].timings['902']).toEqual({ startSec: 400, endSec: 1500, gainDb: 0 });
        expect(catalog(kv)).toEqual([]);

        await save(app);
        expect(statusOf(app).textContent).toContain('Gespeichert und veröffentlicht');
        expect(catalog(kv)).toHaveLength(1);
    });
});

describe('editor page: discard, reload and leaving', () => {
    /**
     * Claim: "Änderungen verwerfen" with unsaved changes asks inline first; "Abbrechen" keeps the changes.
     * Checks: the confirm group (aria-label "Verwerfen bestätigen") becoming visible, then hidden again after "Abbrechen", with the new 902 timing still shown and the dirty marker unchanged.
     */
    it('discard asks for confirmation; cancel keeps the changes', async () => {
        const { app, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        const confirm = app.querySelector<HTMLElement>('[aria-label="Verwerfen bestätigen"]')!;
        expect(confirm.hidden).toBe(true);

        buttonNamed(app, 'Änderungen verwerfen').click();
        expect(confirm.hidden).toBe(false);
        buttonNamed(app, 'Abbrechen').click();

        expect(confirm.hidden).toBe(true);
        expect(timingOf(app, 'Predigt')).toBe('06:40–25:00');
        expect(dirtyText(app)).toBe('Ungespeicherte Änderungen');
    });

    /**
     * Claim: Confirming the discard throws away unsaved marks and shows the stored state again, without writing anything.
     * Checks: row 902 back to "fehlt", the status text, the "Alles gespeichert" marker, and no PUT/POST in the KV calls.
     */
    it('confirmed discard restores the saved state', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);

        buttonNamed(app, 'Änderungen verwerfen').click();
        buttonNamed(app, 'Ja, verwerfen').click();
        await waitFor(() => statusOf(app).textContent === 'Gespeicherten Stand neu geladen.', 'the reload');

        expect(timingOf(app, 'Predigt')).toBe('fehlt');
        expect(timingOf(app, 'FJ5, 126')).toBe('01:40–05:40');
        expect(dirtyText(app)).toBe('Alles gespeichert');
        expect(kv.calls.some((call) => !call.startsWith('GET'))).toBe(false);
    });

    /**
     * Claim: After a save conflict, discarding loads the other editor's version so the admin can see it.
     * Checks: row 903 showing Maria's timing and row 902 losing the admin's unsaved timing after "Ja, verwerfen".
     */
    it("discard after a conflict shows the other editor's version", async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        await overwriteStored(
            kv,
            storedRecording({
                timings: { '903': { startSec: 1600, endSec: 1800, gainDb: 0 } },
                updatedAt: '2026-11-17T08:00:00.000Z',
                updatedBy: { personId: 77, name: 'Maria Anders' },
            }),
        );
        await save(app);

        buttonNamed(app, 'Änderungen verwerfen').click();
        buttonNamed(app, 'Ja, verwerfen').click();
        await waitFor(() => statusOf(app).textContent === 'Gespeicherten Stand neu geladen.', 'the reload');

        expect(timingOf(app, 'FJ4, 130')).toBe('26:40–30:00');
        expect(timingOf(app, 'Predigt')).toBe('fehlt');
        expect(buttonNamed(app, 'Trotzdem speichern').hidden).toBe(true);
    });

    /**
     * Claim: Leaving the page with unsaved changes triggers the browser's "leave page?" warning; with everything saved it does not.
     * Checks: defaultPrevented of a cancelable beforeunload event before and after making a mark.
     */
    it('beforeunload warns only with unsaved changes', async () => {
        const { app, player } = await mount();
        player.becomeReady();

        const clean = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(clean);
        expect(clean.defaultPrevented).toBe(false);

        markSelected(app, player, 400, 1500);
        const dirty = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(dirty);
        expect(dirty.defaultPrevented).toBe(true);
    });

    /**
     * Claim: "Ablauf neu laden" picks up items added and removed in ChurchTools, keeps unsaved marks, and offers marks of removed items for reassignment, which is then saved under the new item.
     * Checks: the reload status text, the new row "Fürbitte", the kept 902 timing, the orphan card for item 903, and after reassigning it to item 905 the stored timings (902 new, 905 = old 903 timing, no 903).
     */
    it('Ablauf reload: new/removed items, unsaved marks kept, orphans reassigned', async () => {
        let currentAgenda: CtAgendaLike = fixtureAgenda;
        const { app, kv, player } = await mount({
            recording: storedRecording({
                timings: {
                    '901': { startSec: 100, endSec: 340, gainDb: 0 },
                    '903': { startSec: 1600, endSec: 1800, gainDb: 0 },
                },
            }),
            agenda: () => structuredClone(currentAgenda),
        });
        player.becomeReady();
        markSelected(app, player, 400, 1500);
        currentAgenda = {
            items: [
                ...fixtureAgenda.items.filter((item) => item.id !== 903),
                { id: 905, type: 'text', position: 6, title: 'Lied: Fürbitte' },
            ],
        };

        buttonNamed(app, 'Ablauf neu laden').click();
        await waitFor(() => statusOf(app).textContent!.startsWith('Ablaufplan neu geladen'), 'the agenda reload');

        expect(statusOf(app).textContent).toBe(
            'Ablaufplan neu geladen: 1 Punkte neu, 1 entfernt. Zeitmarken ohne Ablaufpunkt bitte unten zuordnen.',
        );
        expect(row(app, 'Fürbitte')).toBeTruthy();
        expect(timingOf(app, 'Predigt')).toBe('06:40–25:00');
        const orphans = app.querySelector<HTMLElement>('.editor-orphans')!;
        expect(orphans.hidden).toBe(false);
        expect(orphans.textContent).toContain('Ablaufpunkt 903: 26:40–30:00');

        setField(orphans.querySelector<HTMLSelectElement>('select')!, '905');
        await save(app);

        expect(recordings(kv)[0].timings).toEqual({
            '901': { startSec: 100, endSec: 340, gainDb: 0 },
            '902': { startSec: 400, endSec: 1500, gainDb: 0 },
            '905': { startSec: 1600, endSec: 1800, gainDb: 0 },
        });
    });

    /**
     * Claim: If the agenda cannot be re-read, "Ablauf neu laden" reports the error and leaves the list as it was.
     * Checks: the "Neu laden fehlgeschlagen: HTTP 503" status and that the five rows are unchanged.
     */
    it('Ablauf reload failure is reported and changes nothing', async () => {
        let fail = false;
        const { app } = await mount({
            agenda: () => {
                if (fail) throw httpError(503);
                return structuredClone(fixtureAgenda);
            },
        });
        fail = true;

        buttonNamed(app, 'Ablauf neu laden').click();
        await waitFor(() => statusOf(app).textContent!.startsWith('Neu laden fehlgeschlagen'), 'the failed reload');

        expect(statusOf(app).textContent).toBe('Neu laden fehlgeschlagen: HTTP 503');
        expect(app.querySelectorAll('.editor-items > li')).toHaveLength(5);
    });
});

describe('editor page: keyboard shortcuts', () => {
    /**
     * Claim: S and E on the page set start and end of the selected segment at the player position.
     * Checks: the start/end values shown and row 902's timing after pressing "s" at 61.23 s and "e" at 125 s.
     */
    it('S and E set the marks', async () => {
        const { app, player } = await mount();
        player.becomeReady();

        player.time = 61.23;
        keydown('s');
        player.time = 125;
        keydown('e');

        const values = [...app.querySelectorAll('.editor-mark-value')].map((value) => value.textContent);
        expect(values).toEqual(['01:01,2', '02:05,0']);
        expect(timingOf(app, 'Predigt')).toBe('01:01–02:05');
    });

    /**
     * Claim: ↓ and ↑ move the selection to the next and previous segment, skipping section headers.
     * Checks: the aria-current row title after ArrowDown (Predigt -> FJ4, 130) and ArrowUp twice (-> FJ5, 126); a further ArrowUp at FJ5, 126 (the only row above it is the header "Ankommen") keeps the selection on FJ5, 126 rather than selecting the header.
     */
    it('arrow up/down move between segments', async () => {
        const { app } = await mount();
        expect(selectedRowTitle(app)).toBe('Predigt');

        keydown('ArrowDown');
        expect(selectedRowTitle(app)).toBe('FJ4, 130 - Heilig, heilig das Lamm Gottes');
        keydown('ArrowUp');
        keydown('ArrowUp');
        expect(selectedRowTitle(app)).toBe('FJ5, 126 - Ich folge dir');
        keydown('ArrowUp');
        expect(selectedRowTitle(app)).toBe('FJ5, 126 - Ich folge dir');
        expect(
            app
                .querySelector('.editor-items [aria-current="true"]')
                ?.closest('li')
                ?.classList.contains('editor-item-header'),
        ).toBe(false);
    });

    /**
     * Claim: Space toggles playback and ←/→ seek by 5 s (1 s with Shift) once the player is ready.
     * Checks: the fake player's playing flag after two Space presses, and its position after ArrowRight, Shift+ArrowLeft.
     */
    it('space plays/pauses and arrows seek', async () => {
        const { player } = await mount();
        player.becomeReady();
        player.time = 100;

        keydown(' ');
        expect(player.playing).toBe(true);
        keydown(' ');
        expect(player.playing).toBe(false);
        keydown('ArrowRight');
        expect(player.time).toBe(105);
        keydown('ArrowLeft', window, { shiftKey: true });
        expect(player.time).toBe(104);
    });

    /**
     * Claim: Typing in a text field (e.g. tags) does not trigger shortcuts, so "s" does not set a mark.
     * Checks: the keydown event not being default-prevented and the start value staying "–".
     */
    it('keys typed into a field are not shortcuts', async () => {
        const { app, player } = await mount();
        player.becomeReady();
        player.time = 50;

        const event = keydown('s', app.querySelector('#editor-tags')!);

        expect(event.defaultPrevented).toBe(false);
        expect(app.querySelector('.editor-mark-value')?.textContent).toBe('–');
    });
});

describe('editor page: correcting a service that is already marked', () => {
    const mark = (startSec: number, endSec: number) => ({ startSec, endSec, gainDb: 0 });

    /**
     * Claim: Replacing a wrong recording link keeps the existing marks and moves them to the new video, except marks of a segment that has a video of its own.
     * Checks: the message counting 1 moved mark, and after saving the new service video, 901's unchanged times without a video of their own, and 903 still in its own video.
     */
    it('changing the recording moves the marks to the new video', async () => {
        const ownVideo = 'kkkkkkkkkkk';
        const { app, kv } = await mount({
            recording: storedRecording({
                timings: { '901': mark(100, 340), '903': { ...mark(20, 60), youtubeVideoId: ownVideo } },
            }),
        });

        setField(app.querySelector<HTMLInputElement>('#editor-video')!, `https://youtu.be/${OTHER_VIDEO}`);
        expect(app.querySelector('.editor-head .admin-muted')?.textContent).toBe(
            '1 vorhandene Zeitmarken beziehen sich jetzt auf dieses Video.',
        );
        await save(app);

        expect(recordings(kv)[0].youtubeVideoId).toBe(OTHER_VIDEO);
        expect(recordings(kv)[0].timings).toEqual({
            '901': mark(100, 340),
            '903': { ...mark(20, 60), youtubeVideoId: ownVideo },
        });
    });

    /**
     * Claim: "Abschnitt entfernen" deletes only the selected hand-added segment with its marks from the store, the service is published without it, and the next one is selected.
     * Checks: the selected row after removing m1, then the stored manual segments and timings (m1 gone; m2 and 901 kept) and the published manual keys.
     */
    it('removing a hand-added segment leaves the others alone', async () => {
        const { app, kv } = await mount({
            recording: storedRecording({
                timings: { '901': mark(100, 340), m1: mark(2000, 2100), m2: mark(2200, 2300) },
                manual: { m1: { title: 'Doppelt angelegt', kind: 'song' }, m2: { title: 'Zugabe', kind: 'song' } },
            }),
        });

        selectRow(app, 'Doppelt angelegt');
        buttonNamed(app, 'Abschnitt entfernen').click();
        expect(selectedRowTitle(app)).toContain('Zugabe');
        await save(app);

        expect(recordings(kv)[0].manual).toEqual({ m2: { title: 'Zugabe', kind: 'song' } });
        expect(recordings(kv)[0].timings).toEqual({ '901': mark(100, 340), m2: mark(2200, 2300) });
        expect(catalog(kv)[0].segments.flatMap((segment) => segment.manualKey ?? [])).toEqual(['m2']);
    });

    /**
     * Claim: Assigning an orphaned Ablaufpunkt to another one takes its tags along with its marks.
     * Checks: item 999 (not in the Ablauf) assigned to 903: the stored timings and segments have its data under 903 and nothing under 999.
     */
    it('reassigning an orphan moves its tags too', async () => {
        const { app, kv } = await mount({
            recording: storedRecording({
                timings: { '901': mark(100, 340), '999': mark(1600, 1800) },
                segments: { '999': { tags: ['ostern'] } },
            }),
        });

        setField(app.querySelector<HTMLSelectElement>('.editor-orphans select')!, '903');
        await save(app);

        expect(recordings(kv)[0].timings).toEqual({ '901': mark(100, 340), '903': mark(1600, 1800) });
        expect(recordings(kv)[0].segments).toEqual({ '903': { tags: ['ostern'] } });
    });

    /**
     * Claim: "Entfernen" on an orphaned Ablaufpunkt deletes its marks and tags, and only its own.
     * Checks: of the orphans 998 and 999, removing 998 leaves one card entry (999) and, after saving, the data of 901 and 999.
     */
    it('removing an orphan deletes only its data', async () => {
        const { app, kv } = await mount({
            recording: storedRecording({
                timings: { '901': mark(100, 340), '998': mark(1000, 1100), '999': mark(1600, 1800) },
                segments: { '998': { tags: ['weg'] }, '999': { tags: ['ostern'] } },
            }),
        });
        const entries = () => [...app.querySelectorAll<HTMLElement>('.editor-orphan-list li')];
        expect(entries()).toHaveLength(2);

        buttonNamed(
            entries().find((li) => li.textContent!.includes('Ablaufpunkt 998'))!,
            'Entfernen',
        ).click();
        expect(entries()).toHaveLength(1);
        expect(entries()[0].textContent).toContain('Ablaufpunkt 999');
        await save(app);

        expect(recordings(kv)[0].timings).toEqual({ '901': mark(100, 340), '999': mark(1600, 1800) });
        expect(recordings(kv)[0].segments).toEqual({ '999': { tags: ['ostern'] } });
    });

    /**
     * Claim: The "Pegel-Ausgleich" slider changes the loudness of the marked segment, audible in the player at once and saved with its marks; "0 dB" takes a saved trim back.
     * Checks: the player's gain and the stored gainDb of 901 after moving the slider to -6; then, with the page opened again, both after the reset button.
     */
    it('volume trim is heard and saved, and can be reset', async () => {
        const { app, kv, player } = await mount();
        selectRow(app, 'FJ5, 126');

        setField(app.querySelector<HTMLInputElement>('#editor-gain')!, '-6', 'input');
        expect(player.gain).toBe(-6);
        await save(app);
        expect(recordings(kv)[0].timings['901']).toEqual({ startSec: 100, endSec: 340, gainDb: -6 });

        const again = await mount({ kv, recording: null });
        selectRow(again.app, 'FJ5, 126');
        expect(again.player.gain).toBe(-6);
        buttonNamed(again.app, '0 dB').click();
        expect(again.player.gain).toBe(0);
        await save(again.app);
        expect(recordings(kv)[0].timings['901']).toEqual(mark(100, 340));
    });

    /**
     * Known bug: moving the slider doesn't refresh the "0 dB" button, so it stays disabled until something else redraws the controls (e.g. selecting another segment).
     * Claim: "0 dB" can be clicked as soon as the slider is off 0.
     * Checks: the button's disabled state right after moving the slider to -6.
     */
    it.fails('"0 dB" is available right after moving the slider', async () => {
        const { app } = await mount();
        selectRow(app, 'FJ5, 126');

        setField(app.querySelector<HTMLInputElement>('#editor-gain')!, '-6', 'input');

        expect(buttonNamed(app, '0 dB').disabled).toBe(false);
    });

    /**
     * Claim: Setting the start after the old end discards that end, so a reversed mark can't be saved.
     * Checks: the start and end texts after marking the start of 901 (100 to 340) at 500, that saving then writes nothing, and the stored marks once a new end is set.
     */
    it('a start after the old end clears the end', async () => {
        const { app, kv, player } = await mount();
        player.becomeReady();
        selectRow(app, 'FJ5, 126');

        player.time = 500;
        buttonNamed(app, 'Setzen (S)').click();
        expect([...app.querySelectorAll('.editor-mark-value')].map((value) => value.textContent)).toEqual([
            '08:20,0',
            '–',
        ]);
        await save(app);
        expect(recordings(kv)[0].timings['901']).toEqual(mark(100, 340));

        player.time = 700;
        buttonNamed(app, 'Setzen (E)').click();
        await save(app);
        expect(recordings(kv)[0].timings['901']).toEqual(mark(500, 700));
    });
});

describe('editor page: "Zeitmarken vorschlagen"', () => {
    /** The fixture agenda with planned times; item 904 has none. */
    const plans: Record<number, { start: string; duration: number }> = {
        901: { start: '2026-11-15T09:05:00Z', duration: 240 },
        902: { start: '2026-11-15T09:15:00Z', duration: 1200 },
        903: { start: '2026-11-15T09:40:00Z', duration: 300 },
    };
    const plannedAgenda: CtAgendaLike = {
        items: fixtureAgenda.items.map((item) => ({ ...item, ...plans[item.id] })),
    };

    /** A store where the YouTube key is entered, so the editor may read the video's details. */
    function kvWithKey(): FakeKv {
        const kv = fakeKv();
        kv.seed('settings', {
            version: 1,
            calendarNames: ['Gottesdienst'],
            fromDate: '2026-11-01',
            youtubeApiKey: 'test-key',
        });
        return kv;
    }

    function videoDetails(details: { description?: string; actualStartTime?: string }): void {
        vi.mocked(fetchVideo).mockResolvedValueOnce({
            videoId: VIDEO,
            title: 'Gottesdienst',
            description: '',
            publishedAt: '2026-11-15T08:55:00Z',
            actualStartTime: null,
            scheduledStartTime: null,
            durationSec: 3600,
            embeddable: true,
            privacyStatus: 'public',
            liveBroadcastContent: 'none',
            ...details,
        });
    }

    async function suggest(app: HTMLElement): Promise<string> {
        buttonNamed(app, 'Zeitmarken vorschlagen').click();
        await waitFor(() => !statusOf(app).textContent!.startsWith('Sucht'), 'the suggestions');
        return statusOf(app).textContent!;
    }

    /**
     * Claim: Chapters in the video description give the marks of the segments with that title, a mark set by hand stays as it is, and suggestions are saved only once confirmed.
     * Checks: the status naming 3 chapter marks, the refused save with only 901 still stored, and after confirming all three the stored times: chapter start to next chapter for 902-904, and 901 as before.
     */
    it('takes chapters from the video description', async () => {
        videoDetails({
            description: [
                '0:00 Beginn',
                '3:00 Ich folge dir',
                '10:00 Predigt: Hoffnung',
                '40:00 Heilig, heilig das Lamm Gottes',
                '45:00 Großer Gott, wir loben dich',
                '50:00 Segen',
            ].join('\n'),
        });
        const { app, kv } = await mount({
            kv: kvWithKey(),
            agenda: plannedAgenda,
            recording: storedRecording({ segments: { '902': { title: 'Hoffnung' } } }),
        });

        expect(await suggest(app)).toContain('3 Vorschläge eingetragen (3 aus Kapitelmarken)');
        await save(app);
        expect(statusOf(app).textContent).toContain('Nicht gespeichert: 3 grobe Vorschläge');
        expect(recordings(kv)[0].timings).toEqual({ '901': { startSec: 100, endSec: 340, gainDb: 0 } });
        for (let i = 0; i < 3; i++) buttonNamed(app, 'Vorschlag passt').click();
        await save(app);

        expect(recordings(kv)[0].timings).toEqual({
            '901': { startSec: 100, endSec: 340, gainDb: 0 },
            '902': { startSec: 600, endSec: 2400, gainDb: 0 },
            '903': { startSec: 2400, endSec: 2700, gainDb: 0 },
            '904': { startSec: 2700, endSec: 3000, gainDb: 0 },
        });
    });

    /**
     * Known bug: a sermon without a title of its own is named after the video once it is selected (here on opening), so a chapter called "Predigt" is not recognised and the planned time is used instead.
     * Claim: The chapter "Predigt" gives the marks of the sermon also when the sermon has no title of its own.
     * Checks: the sermon's row text shows the chapter's times (10:00 to 40:00).
     */
    it.fails('finds the chapter "Predigt" for a sermon named after the video', async () => {
        videoDetails({ description: '0:00 Beginn\n10:00 Predigt\n40:00 Segen' });
        const { app } = await mount({ kv: kvWithKey(), agenda: plannedAgenda });

        await suggest(app);

        // By position (after a header and a song): the row's title is part of the bug.
        const sermonRow = app.querySelectorAll('.editor-items li')[2];
        expect(sermonRow.querySelector('.editor-item-timing')?.textContent).toBe('Vorschlag 10:00–40:00');
    });

    /**
     * Claim: Without video details, segments are placed by their planned distance to a segment marked by hand; one without a planned time gets no suggestion.
     * Checks: YouTube failing: the status (2 from the marked segments, 1 without suggestion, the reason), and the row texts: 902 ten minutes and 903 35 minutes after 901's mark at 100 s, 904 missing, 901 unchanged.
     */
    it('uses the planned times from a marked segment', async () => {
        const { app } = await mount({ kv: kvWithKey(), agenda: plannedAgenda });

        const status = await suggest(app);

        expect(status).toContain(
            '2 Vorschläge eingetragen (2 nach den geplanten Zeiten ab den markierten Abschnitten)',
        );
        expect(status).toContain('1 ohne Vorschlag');
        expect(status).toContain('Videodaten nicht geladen (no network in tests).');
        expect(timingOf(app, 'FJ5, 126')).toBe('01:40–05:40');
        expect(timingOf(app, 'Predigt')).toBe('Vorschlag 11:40–31:40');
        expect(timingOf(app, 'FJ4, 130')).toBe('Vorschlag 36:40–41:40');
        expect(timingOf(app, 'Großer Gott')).toBe('fehlt');
    });

    /**
     * Claim: With nothing marked yet, segments are placed by their planned times from the real start of the live stream.
     * Checks: a stream started at 09:03: the status (3 from the live start) and the row texts for 901 (planned 09:05), 902 (09:15) and 903 (09:40).
     */
    it('uses the start of the live stream when nothing is marked', async () => {
        videoDetails({ actualStartTime: '2026-11-15T09:03:00Z' });
        const { app } = await mount({
            kv: kvWithKey(),
            agenda: plannedAgenda,
            recording: storedRecording({ timings: {} }),
        });

        expect(await suggest(app)).toContain(
            '3 Vorschläge eingetragen (3 nach den geplanten Zeiten ab Livestream-Start)',
        );
        expect(timingOf(app, 'FJ5, 126')).toBe('Vorschlag 02:00–06:00');
        expect(timingOf(app, 'Predigt')).toBe('Vorschlag 12:00–32:00');
        expect(timingOf(app, 'FJ4, 130')).toBe('Vorschlag 37:00–42:00');
    });

    /**
     * Claim: With nothing to go by, the page says what to do first and changes nothing.
     * Checks: no marks and no YouTube key: the error status, all four segments still "fehlt", and nothing to save.
     */
    it('explains when no suggestion is possible', async () => {
        const { app } = await mount({ agenda: plannedAgenda, recording: storedRecording({ timings: {} }) });

        expect(await suggest(app)).toContain('Kein Vorschlag möglich: zuerst das erste Lied von Hand markieren');
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
        for (const title of ['FJ5, 126', 'Predigt', 'FJ4, 130', 'Großer Gott']) {
            expect(timingOf(app, title)).toBe('fehlt');
        }
        expect(dirtyText(app)).toBe('Alles gespeichert');
    });

    /**
     * Claim: When every segment is marked, there is nothing to suggest and no mark changes.
     * Checks: the status text, the four row texts equal to before, and the "Alles gespeichert" marker.
     */
    it('leaves a fully marked service alone', async () => {
        const mark = (startSec: number) => ({ startSec, endSec: startSec + 60, gainDb: 0 });
        const { app } = await mount({
            agenda: plannedAgenda,
            recording: storedRecording({
                timings: { '901': mark(60), '902': mark(120), '903': mark(180), '904': mark(240) },
            }),
        });
        const titles = ['FJ5, 126', 'Predigt', 'FJ4, 130', 'Großer Gott'];
        const before = titles.map((title) => timingOf(app, title));

        expect(await suggest(app)).toBe('Alle Abschnitte haben schon Zeitmarken.');
        expect(titles.map((title) => timingOf(app, title))).toEqual(before);
        expect(dirtyText(app)).toBe('Alles gespeichert');
    });
});

describe('editor page: suggestions from a segment-finder file', () => {
    function segmentsFile(videoId: string, keys: Array<[number, number, number]>): File {
        const body = {
            format: 'lobpreis-jukebox-segments',
            version: 1,
            youtubeVideoId: videoId,
            createdAt: '2026-11-16T12:00:00Z',
            event: { source: 'churchtools', eventId: EVENT_ID },
            suggestions: keys.map(([id, startSec, endSec]) => ({
                key: String(id),
                agendaItemId: id,
                kind: 'song',
                startSec,
                endSec,
                gainDb: -2,
                confidence: 'high',
            })),
        };
        return new File([JSON.stringify(body)], 'x.segments.json', { type: 'application/json' });
    }

    function loadFile(app: HTMLElement, file: File): void {
        const input = app.querySelector<HTMLInputElement>('input[type="file"]')!;
        Object.defineProperty(input, 'files', { value: [file], configurable: true });
        input.dispatchEvent(new Event('change'));
    }

    /**
     * Claim: Loading a segment-finder file pre-fills unmarked segments as suggestions, and saving is refused until each suggestion is checked.
     * Checks: the "Vorschlag" timing text on rows 903 and 904, the status naming 2 audio suggestions, the "Nicht gespeichert: 2 grobe Vorschläge" refusal, and no PUT/POST to the store.
     */
    it('file suggestions are shown and block saving until checked', async () => {
        const { app, kv } = await mount();

        loadFile(
            app,
            segmentsFile(VIDEO, [
                [903, 1600, 1800],
                [904, 1900, 2100],
            ]),
        );
        await waitFor(() => statusOf(app).textContent!.includes('Vorschläge eingetragen'), 'the suggestions');

        expect(timingOf(app, 'FJ4, 130')).toBe('Vorschlag 26:40–30:00');
        expect(timingOf(app, 'Großer Gott')).toBe('Vorschlag 31:40–35:00');
        expect(statusOf(app).textContent).toContain('2 Vorschläge eingetragen (2 aus der Audio-Analyse)');
        await save(app);
        expect(statusOf(app).textContent).toContain('Nicht gespeichert: 2 grobe Vorschläge sind noch nicht geprüft');
        expect(kv.calls.some((call) => !call.startsWith('GET'))).toBe(false);
    });

    /**
     * Claim: Confirming each suggestion with "Vorschlag passt" makes it a normal mark, and saving then stores the suggested timings including the file's gain.
     * Checks: the status after the last confirmation ("Alle Vorschläge geprüft"), and the stored timings for 903 and 904 with gainDb -2.
     */
    it('"Vorschlag passt" accepts suggestions, which are then saved', async () => {
        const { app, kv } = await mount();
        loadFile(
            app,
            segmentsFile(VIDEO, [
                [903, 1600, 1800],
                [904, 1900, 2100],
            ]),
        );
        await waitFor(() => statusOf(app).textContent!.includes('Vorschläge eingetragen'), 'the suggestions');

        buttonNamed(app, 'Vorschlag passt').click();
        buttonNamed(app, 'Vorschlag passt').click();
        expect(statusOf(app).textContent).toContain('Alle Vorschläge geprüft.');
        await save(app);

        expect(recordings(kv)[0].timings).toMatchObject({
            '903': { startSec: 1600, endSec: 1800, gainDb: -2 },
            '904': { startSec: 1900, endSec: 2100, gainDb: -2 },
        });
    });

    /**
     * Claim: "Ungeprüfte Vorschläge verwerfen" removes all unchecked suggestions again.
     * Checks: rows 903 and 904 back to "fehlt" and the status "2 ungeprüfte Vorschläge verworfen."
     */
    it('dropping unchecked suggestions removes them', async () => {
        const { app } = await mount();
        loadFile(
            app,
            segmentsFile(VIDEO, [
                [903, 1600, 1800],
                [904, 1900, 2100],
            ]),
        );
        await waitFor(() => statusOf(app).textContent!.includes('Vorschläge eingetragen'), 'the suggestions');

        buttonNamed(app, 'Ungeprüfte Vorschläge verwerfen').click();

        expect(timingOf(app, 'FJ4, 130')).toBe('fehlt');
        expect(timingOf(app, 'Großer Gott')).toBe('fehlt');
        expect(statusOf(app).textContent).toBe('2 ungeprüfte Vorschläge verworfen.');
    });

    /**
     * Claim: A segment-finder file for a different video is rejected with a message and changes no marks.
     * Checks: the error status naming both video ids, its is-error class, and row 903 still "fehlt".
     */
    it('file for another video is rejected', async () => {
        const { app } = await mount();

        loadFile(app, segmentsFile(OTHER_VIDEO, [[903, 1600, 1800]]));
        await waitFor(() => statusOf(app).textContent!.startsWith('Datei nicht verwendbar'), 'the rejection');

        expect(statusOf(app).textContent).toBe(
            `Datei nicht verwendbar: sie gehört zum Video ${OTHER_VIDEO}, hier ist ${VIDEO} eingetragen.`,
        );
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
        expect(timingOf(app, 'FJ4, 130')).toBe('fehlt');
    });

    /**
     * Claim: A file that is not valid JSON is rejected with "kein gültiges JSON".
     * Checks: the status text and is-error class.
     */
    it('non-JSON file is rejected', async () => {
        const { app } = await mount();

        loadFile(app, new File(['not json'], 'x.json'));
        await waitFor(() => statusOf(app).textContent!.startsWith('Datei nicht verwendbar'), 'the rejection');

        expect(statusOf(app).textContent).toBe('Datei nicht verwendbar: kein gültiges JSON.');
        expect(statusOf(app).classList.contains('is-error')).toBe(true);
    });
});
