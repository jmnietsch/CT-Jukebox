// @vitest-environment jsdom
/**
 * Page-level tests for the admin page ("Verwaltung", src/admin/adminPage.ts).
 *
 * The page is mounted into jsdom with an in-memory KV store (fakeKv) and a fake ChurchTools
 * API (fakeCtApi). The YouTube Data API module is mocked (fetchChannelVideos), and global
 * fetch throws, so no test can reach the network. What is asserted is what the admin sees
 * (status texts, pills, rows) and what ends up in the KV store (fakeKv.dump()).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountAdmin } from './adminPage';
import { fakeCtApi, fakeKv, flush, httpError, type FakeCtApi, type FakeKv } from '../test-support/fakes';
import { agenda, event, songs } from '../catalog/fixtures/ct';
import type { CatalogService, RecordingEntry, SegmentTiming } from '../catalog/types';
import type { JukeboxSettings } from '../store/settings';
import { KvStore } from '../store/kv';
import { readListenerCatalog, readRecordings, saveRecording } from '../store/jukeboxData';
import type { JukeboxBackup } from '../store/backup';
import type { ChannelVideo } from '../youtube/dataApi';

vi.mock('../youtube/dataApi', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../youtube/dataApi')>();
    return { ...actual, fetchChannelVideos: vi.fn(async () => []) };
});
import { fetchChannelVideos } from '../youtube/dataApi';

const fetchVideos = vi.mocked(fetchChannelVideos);

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

/** Ids of the services in the fake ChurchTools instance. */
const DONE = 2064; // 2026-11-15, recording + every song and the sermon timed -> "Fertig"
const OPEN = 2070; // 2026-11-22, recording, 1 of 3 songs timed, sermon untimed
const NONE = 2075; // 2026-11-29, no recording
const OTHER_CALENDAR = 2071;
const CANCELED = 2072;
const NO_AGENDA = 2080;

const timing = (startSec: number): SegmentTiming => ({ startSec, endSec: startSec + 120, gainDb: 0 });

function recording(
    eventId: number,
    youtubeVideoId: string | null,
    timings: Record<string, SegmentTiming>,
): RecordingEntry {
    return { version: 1, eventId, youtubeVideoId, timings, updatedAt: '2026-12-01T10:00:00.000Z' };
}

/** Songs in the fixture agenda: items 901, 903 (linked) and 904 ("Lied: …" text item); 902 is the sermon. */
const doneRecording = recording(DONE, 'aaaaaaaaaaa', {
    901: timing(10),
    902: timing(600),
    903: timing(300),
    904: timing(400),
});
const openRecording = recording(OPEN, 'bbbbbbbbbbb', { 901: timing(10) });

const baseSettings: JukeboxSettings = { version: 1, calendarNames: ['Gottesdienst'], fromDate: '2026-11-01' };

function ctEvents() {
    return [
        event,
        { ...event, id: OPEN, startDate: '2026-11-22T09:00:00Z' },
        { ...event, id: NONE, startDate: '2026-11-29T09:00:00Z' },
        { ...event, id: OTHER_CALENDAR, startDate: '2026-11-08T09:00:00Z', calendar: { domainIdentifier: '5' } },
        { ...event, id: CANCELED, startDate: '2026-11-01T09:00:00Z', isCanceled: true },
        { ...event, id: NO_AGENDA, startDate: '2026-12-06T09:00:00Z' },
    ];
}

function ctApi(overrides: Record<string, unknown> = {}): FakeCtApi {
    return fakeCtApi({
        '/calendars': [
            { id: 2, name: 'Gottesdienst' },
            { id: 5, name: 'Abendgottesdienst' },
        ],
        '/services': [{ id: 7, name: 'Musik' }],
        '/events': () => ctEvents(),
        [`/events/${DONE}/agenda`]: agenda,
        [`/events/${OPEN}/agenda`]: agenda,
        [`/events/${NONE}/agenda`]: agenda,
        [`/events/${NO_AGENDA}/agenda`]: () => {
            throw httpError(404);
        },
        '/songs': songs,
        ...overrides,
    });
}

/** A store as it is on a running install: settings plus two services with a recording. */
function seededKv(settings: JukeboxSettings = baseSettings): FakeKv {
    const kv = fakeKv();
    kv.seed('settings', settings);
    kv.seed('recordings', doneRecording);
    kv.seed('recordings', openRecording);
    return kv;
}

function video(overrides: Partial<ChannelVideo>): ChannelVideo {
    return {
        videoId: 'vvvvvvvvvvv',
        title: 'Gottesdienst',
        description: '',
        publishedAt: '2026-11-29T08:50:00Z',
        actualStartTime: '2026-11-29T08:58:00Z',
        scheduledStartTime: null,
        durationSec: 5400,
        embeddable: true,
        privacyStatus: 'public',
        liveBroadcastContent: 'none',
        ...overrides,
    };
}

// ---------------------------------------------------------------------------------------------
// Page driver
// ---------------------------------------------------------------------------------------------

interface Page {
    app: HTMLElement;
    kv: FakeKv;
    api: FakeCtApi;
    button(text: string): HTMLButtonElement;
    section(title: string): HTMLDetailsElement;
    /** The status line under the intro (load, publish). */
    mainStatus(): string;
    sectionStatus(title: string): string;
    youtubeStatus(): string;
    publishPill(): HTMLElement;
    row(eventId: number): HTMLTableRowElement;
    rowIds(): number[];
    pillOf(eventId: number): HTMLElement;
    notesOf(eventId: number): string[];
    input(id: string): HTMLInputElement;
    settled(): Promise<void>;
}

function text(node: Element | null | undefined): string {
    return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function mountPage(kv: FakeKv = seededKv(), api: FakeCtApi = ctApi(), personId?: number): Promise<Page> {
    const app = document.createElement('div');
    document.body.replaceChildren(app);
    mountAdmin(app, {
        api,
        kv: kv.client,
        extensionKey: 'lobpreis-jukebox',
        jukeboxHref: 'index.html',
        diagnoseHref: 'diagnose.html',
        editorHref: (eventId) => `editor.html#${eventId}`,
        personId,
    });
    const page: Page = {
        app,
        kv,
        api,
        button(label) {
            const found = [...app.querySelectorAll('button')].find((b) => text(b) === label);
            if (!found) throw new Error(`no button "${label}"`);
            return found;
        },
        section(title) {
            const found = [...app.querySelectorAll('details')].find(
                (d) => text(d.querySelector('summary h2')) === title,
            );
            if (!found) throw new Error(`no section "${title}"`);
            return found;
        },
        mainStatus: () => text(app.querySelector('.admin-intro > .admin-log')),
        sectionStatus: (title) => text(page.section(title).querySelector(':scope > .admin-log')),
        youtubeStatus: () => text(app.querySelector('.admin-suggestions .admin-log')),
        publishPill: () => app.querySelector<HTMLElement>('.admin-publish .admin-pill')!,
        row(eventId) {
            const link = app.querySelector(`a[href="editor.html#${eventId}"]`);
            const row = link?.closest('tr');
            if (!row) throw new Error(`no row for ${eventId}`);
            return row;
        },
        rowIds: () =>
            [...app.querySelectorAll<HTMLAnchorElement>('tbody a[href^="editor.html#"]')].map((a) =>
                Number(a.getAttribute('href')!.split('#')[1]),
            ),
        pillOf: (eventId) => page.row(eventId).querySelector<HTMLElement>('.admin-status .admin-pill')!,
        notesOf: (eventId) => [...page.row(eventId).querySelectorAll('.admin-note')].map((n) => text(n)),
        input: (id) => app.querySelector<HTMLInputElement>(`#${id}`)!,
        /** Waits until the running action is over (the page disables all buttons while busy). */
        async settled() {
            await flush();
            await vi.waitFor(() => {
                if (page.button('Neu laden').disabled) throw new Error('still busy');
            });
            await flush();
        },
    };
    await page.settled();
    return page;
}

function change(element: HTMLInputElement | HTMLSelectElement, value: string): void {
    element.value = value;
    element.dispatchEvent(new Event('change'));
}

function chooseFile(page: Page, content: string): void {
    const input = page.input('backup-file');
    const file = new File([content], 'backup.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
}

function catalogIds(kv: FakeKv): number[] {
    return ((kv.dump().catalog ?? []) as CatalogService[]).map((s) => s.eventId).sort((a, b) => a - b);
}

function storedRecordings(kv: FakeKv): RecordingEntry[] {
    return ((kv.dump().recordings ?? []) as RecordingEntry[]).slice().sort((a, b) => a.eventId - b.eventId);
}

function writes(kv: FakeKv): string[] {
    return kv.calls.filter((call) => !call.startsWith('GET '));
}

// Downloads: jsdom has no URL.createObjectURL; capture the Blob and the anchor's file name.
const downloads: Array<{ blob: Blob; name: string }> = [];
let lastBlob: Blob | null = null;

beforeAll(() => {
    Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: (blob: Blob) => {
            lastBlob = blob;
            return 'blob:test/backup';
        },
    });
    // Kept for the whole file: the page revokes the URL in a timer that can outlive a test.
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
});

beforeEach(() => {
    // The page keeps its last service list here; each test starts without one.
    sessionStorage.clear();
    localStorage.clear();
    downloads.length = 0;
    lastBlob = null;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        if (lastBlob) downloads.push({ blob: lastBlob, name: this.download });
    });
    fetchVideos.mockReset();
    fetchVideos.mockResolvedValue([]);
    vi.stubGlobal('fetch', () => {
        throw new Error('network access in a test');
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

// ---------------------------------------------------------------------------------------------
// 1. Loading
// ---------------------------------------------------------------------------------------------

describe('admin page: loading', () => {
    /**
     * Claim: After loading, the table lists exactly the services of the configured calendar that have an Ablaufplan, newest first.
     * Checks: the editor links in the table body are for 2075, 2070, 2064 in that order (not the other-calendar, canceled or agenda-less events), and the summary reports the one service without Ablaufplan.
     */
    it('lists the services of the calendar with an Ablaufplan, newest first', async () => {
        const page = await mountPage();
        expect(page.rowIds()).toEqual([NONE, OPEN, DONE]);
        expect(text(page.app.querySelector('.admin-table-head .admin-muted'))).toBe(
            'Mit Ablaufplan seit 01. November 2026; 1 ohne Ablaufplan fehlen im Katalog.',
        );
        expect(page.mainStatus()).toBe('');
    });

    /**
     * Claim: Each row shows the recording status: "Keine Aufnahme", "x von y Liedern markiert" or "Fertig", with a note when the sermon has no time mark.
     * Checks: the status pill text and tone class of each of the three rows, and the "Predigt ohne Zeitmarke" note only on the half-timed service.
     */
    it('shows a status pill per service (none / open / done)', async () => {
        const page = await mountPage();
        expect(text(page.pillOf(NONE))).toBe('Keine Aufnahme');
        expect(page.pillOf(NONE).classList).toContain('admin-pill-neutral');
        expect(text(page.pillOf(OPEN))).toBe('1 von 3 Liedern markiert');
        expect(page.pillOf(OPEN).classList).toContain('admin-pill-warning');
        expect(text(page.pillOf(DONE))).toBe('Fertig');
        expect(page.pillOf(DONE).classList).toContain('admin-pill-success');
        expect(page.notesOf(OPEN)).toContain('Predigt ohne Zeitmarke');
        expect(page.notesOf(DONE)).not.toContain('Predigt ohne Zeitmarke');
    });

    /**
     * Claim: With the sermon focus the pill counts the sermon, not the songs, and an unmarked
     * song gets no note.
     * Checks: pill text of the half-timed service (sermon 902 not marked) and of the done one,
     * and no note on the half-timed one.
     */
    it('counts the sermon in the sermon focus', async () => {
        const page = await mountPage(seededKv({ ...baseSettings, focus: 'sermons' }));
        expect(text(page.pillOf(OPEN))).toBe('Predigt nicht markiert');
        expect(text(page.pillOf(DONE))).toBe('Fertig');
        expect(page.notesOf(OPEN)).not.toContain('Predigt ohne Zeitmarke');
        expect(page.notesOf(OPEN).filter((note) => note.includes('Zeitmarke'))).toEqual([]);
    });

    /**
     * Claim: With both modes the status shows each mode while one is open, "Fertig" once all are,
     * and a service with an open mode counts as open.
     * Checks: pill texts and tones of the half-timed service and of the done one, no "Predigt ohne Zeitmarke"
     * note (the pill says it), and that the "Zeitmarken offen" filter lists the half-timed one.
     */
    it('shows the status of every enabled mode', async () => {
        const page = await mountPage(seededKv({ ...baseSettings, focus: 'songs', modes: ['songs', 'sermons'] }));
        const pills = (id: number) => [...page.row(id).querySelectorAll('.admin-status .admin-pill')];
        expect(pills(OPEN).map(text)).toEqual(['1 von 3 Liedern markiert', 'Predigt nicht markiert']);
        expect(pills(OPEN).every((pill) => pill.classList.contains('admin-pill-warning'))).toBe(true);
        expect(pills(DONE).map(text)).toEqual(['Fertig']);
        expect(page.notesOf(OPEN)).not.toContain('Predigt ohne Zeitmarke');
        [...page.app.querySelectorAll<HTMLButtonElement>('.admin-chip')]
            .find((chip) => text(chip).startsWith('Zeitmarken offen'))!
            .click();
        expect(page.rowIds()).toEqual([OPEN]);
    });

    /**
     * Claim: A mode that is done next to an open one shows as done.
     * Checks: pill texts and tones of a service whose songs are all marked and whose sermon isn't.
     */
    it('shows a finished mode next to an open one', async () => {
        const kv = fakeKv();
        kv.seed('settings', { ...baseSettings, focus: 'songs', modes: ['songs', 'sermons'] });
        kv.seed('recordings', { ...openRecording, timings: { 901: timing(10), 903: timing(300), 904: timing(400) } });
        const page = await mountPage(kv);
        const pills = [...page.row(OPEN).querySelectorAll('.admin-status .admin-pill')];
        expect(pills.map(text)).toEqual(['Lieder fertig', 'Predigt nicht markiert']);
        expect(pills[0].classList).toContain('admin-pill-success');
        expect(pills[1].classList).toContain('admin-pill-warning');
    });

    /**
     * Claim: A row shows the stored recording in its input, links to the video on YouTube and to the editor of that service.
     * Checks: input value, the YouTube link's href and hidden state for a row with and without recording, and the "Bearbeiten" link's href.
     */
    it('shows the stored recording, a YouTube link and the editor link per row', async () => {
        const page = await mountPage();
        const done = page.row(DONE);
        expect(done.querySelector<HTMLInputElement>('.admin-video input')!.value).toBe('aaaaaaaaaaa');
        const link = done.querySelector<HTMLAnchorElement>('.admin-video-link')!;
        expect(link.hidden).toBe(false);
        expect(link.getAttribute('href')).toBe('https://www.youtube.com/watch?v=aaaaaaaaaaa');
        const edit = [...done.querySelectorAll('a')].find((a) => text(a) === 'Bearbeiten');
        expect(edit?.getAttribute('href')).toBe(`editor.html#${DONE}`);

        const none = page.row(NONE);
        expect(none.querySelector<HTMLInputElement>('.admin-video input')!.value).toBe('');
        expect(none.querySelector<HTMLAnchorElement>('.admin-video-link')!.hidden).toBe(true);
    });

    /**
     * Claim: The stored settings (start date, calendars) are shown in the settings form after loading.
     * Checks: the values of the "Gottesdienste ab" and "Kalender" inputs.
     */
    it('fills the settings form from the store', async () => {
        const page = await mountPage(
            seededKv({ ...baseSettings, calendarNames: ['Gottesdienst', 'Abendgottesdienst'] }),
        );
        expect(page.input('from-date').value).toBe('2026-11-01');
        expect(page.input('calendars').value).toBe('Gottesdienst, Abendgottesdienst');
    });

    /**
     * Claim: On a fresh install (empty store) the page loads with the default settings (calendar "Gottesdienst", from 2026-01-01) and writes nothing.
     * Checks: the settings inputs show the defaults, the services are listed, and the KV saw no POST/PUT/DELETE.
     */
    it('loads with default settings on an empty store and writes nothing', async () => {
        const kv = fakeKv();
        const page = await mountPage(kv);
        expect(page.input('from-date').value).toBe('2026-01-01');
        expect(page.input('calendars').value).toBe('Gottesdienst');
        expect(page.rowIds()).toEqual([NONE, OPEN, DONE]);
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: When the extension is not installed under the configured key, the page says so and explains that it must be installed with this key.
     * Checks: the main status text contains the ModuleNotFoundError message and the installation hint; no services were requested from ChurchTools.
     */
    it('explains a missing extension module', async () => {
        const page = await mountPage(fakeKv('another-key'));
        expect(page.mainStatus()).toBe(
            'Die Erweiterung „lobpreis-jukebox“ ist in ChurchTools nicht installiert. ' +
                'Die Erweiterung muss mit diesem Schlüssel installiert sein (Entwicklung: VITE_KEY).',
        );
        expect(page.api.calls).toEqual([]);
    });

    /**
     * Claim: When ChurchTools refuses the request (HTTP 403), the page shows a load error instead of a table.
     * Checks: the main status reads "Laden fehlgeschlagen: HTTP 403" and the table holds only the message row "Gottesdienste konnten nicht geladen werden."
     */
    it('shows a load error when ChurchTools answers 403', async () => {
        const api = ctApi({
            '/calendars': () => {
                throw httpError(403);
            },
        });
        const page = await mountPage(seededKv(), api);
        expect(page.mainStatus()).toBe('Laden fehlgeschlagen: HTTP 403');
        expect(text(page.app.querySelector('tbody'))).toBe('Gottesdienste konnten nicht geladen werden.');
        expect(page.rowIds()).toEqual([]);
    });

    /**
     * Claim: When the configured calendar does not exist, the page names the missing calendar.
     * Checks: the main status text "Laden fehlgeschlagen: Kalender nicht gefunden: Gibtsnicht".
     */
    it('names a calendar that does not exist', async () => {
        const page = await mountPage(seededKv({ ...baseSettings, calendarNames: ['Gibtsnicht'] }));
        expect(page.mainStatus()).toBe('Laden fehlgeschlagen: Kalender nicht gefunden: Gibtsnicht');
    });

    /**
     * Claim: When no service in the range has an Ablaufplan, the table says so instead of staying empty.
     * Checks: the table body text is "Keine Gottesdienste mit Ablaufplan im Zeitraum." and there are no service rows.
     */
    it('says when there are no services in the range', async () => {
        const page = await mountPage(seededKv(), ctApi({ '/events': [] }));
        expect(text(page.app.querySelector('tbody'))).toBe('Keine Gottesdienste mit Ablaufplan im Zeitraum.');
        expect(page.rowIds()).toEqual([]);
    });

    /**
     * Claim: "Neu laden" reads ChurchTools again and shows services that appeared since the page was opened.
     * Checks: after the events route returns one more service and "Neu laden" is clicked, that service's row is present.
     */
    it('reloads services with "Neu laden"', async () => {
        let extra = false;
        const api = ctApi({
            '/events': () =>
                extra ? [...ctEvents(), { ...event, id: 2090, startDate: '2026-12-13T09:00:00Z' }] : ctEvents(),
            '/events/2090/agenda': agenda,
        });
        const page = await mountPage(seededKv(), api);
        expect(page.rowIds()).not.toContain(2090);
        extra = true;
        page.button('Neu laden').click();
        await page.settled();
        expect(page.rowIds()).toEqual([2090, NONE, OPEN, DONE]);
    });
});

// ---------------------------------------------------------------------------------------------
// 2. Publishing
// ---------------------------------------------------------------------------------------------

describe('admin page: publishing', () => {
    /**
     * Claim: Before publishing, the page shows how many services have unpublished changes and marks those rows.
     * Checks: the publish pill text/tone (3 new + 1 stale published service = 4), the primary style of the publish button, and the "Nicht veröffentlicht" note on each listed row.
     */
    it('shows the unpublished count before publishing', async () => {
        const kv = seededKv();
        kv.seed('catalog', { version: 2, eventId: 1999, date: '2026-01-04', segments: [] });
        const page = await mountPage(kv);
        expect(text(page.publishPill())).toBe('4 Gottesdienste mit unveröffentlichten Änderungen');
        expect(page.publishPill().classList).toContain('admin-pill-warning');
        expect(page.button('Katalog veröffentlichen').className).toContain('button-primary');
        for (const id of [NONE, OPEN, DONE]) expect(page.notesOf(id)).toContain('Nicht veröffentlicht');
    });

    /**
     * Claim: "Katalog veröffentlichen" writes one catalog entry per listed service into the store, removes services that are no longer listed, and reports the counts.
     * Checks: catalog event ids in the KV dump before/after (stale 1999 gone, other-calendar/canceled/agenda-less never written), the status text with the counts, and the pill "Alles veröffentlicht" with no row marked unpublished.
     */
    it('publishes exactly the listed services and removes stale ones', async () => {
        const kv = seededKv();
        kv.seed('catalog', { version: 2, eventId: 1999, date: '2026-01-04', segments: [] });
        const page = await mountPage(kv);
        expect(catalogIds(kv)).toEqual([1999]);

        page.button('Katalog veröffentlichen').click();
        await page.settled();

        expect(catalogIds(kv)).toEqual([DONE, OPEN, NONE]);
        expect(page.mainStatus()).toBe('Katalog veröffentlicht: 3 neu, 0 geändert, 0 unverändert, 1 entfernt.');
        expect(text(page.publishPill())).toBe('Alles veröffentlicht');
        expect(page.publishPill().classList).toContain('admin-pill-success');
        expect(page.button('Katalog veröffentlichen').className).toContain('button-secondary');
        for (const id of [NONE, OPEN, DONE]) expect(page.notesOf(id)).not.toContain('Nicht veröffentlicht');
    });

    /**
     * Claim: The published catalog carries each service's recording and time marks, and only first names of the team (no last names).
     * Checks: the stored catalog entry of the finished service has its youtubeVideoId and the timing of item 901; the service without recording has youtubeVideoId null; the serialized catalog contains no last name "Muster".
     */
    it('publishes recordings, time marks and first names only', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.button('Katalog veröffentlichen').click();
        await page.settled();

        const catalog = kv.dump().catalog as CatalogService[];
        const done = catalog.find((s) => s.eventId === DONE)!;
        expect(done.youtubeVideoId).toBe('aaaaaaaaaaa');
        expect(done.segments.find((s) => s.agendaItemId === 901)?.timing).toEqual(timing(10));
        expect(done.team.map((p) => p.firstName)).toEqual(['Anna', 'Miriam']);
        expect(catalog.find((s) => s.eventId === NONE)!.youtubeVideoId).toBeNull();
        expect(JSON.stringify(catalog)).not.toContain('Muster');
    });

    /**
     * Claim: Publishing again without changes rewrites nothing and reports all services as unchanged.
     * Checks: no POST/PUT/DELETE reached the KV during the second publish, and the status counts read "0 neu, 0 geändert, 3 unverändert, 0 entfernt".
     */
    it('republishing without changes writes nothing', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.button('Katalog veröffentlichen').click();
        await page.settled();
        const before = writes(kv).length;

        page.button('Katalog veröffentlichen').click();
        await page.settled();

        expect(writes(kv).length).toBe(before);
        expect(page.mainStatus()).toBe('Katalog veröffentlicht: 0 neu, 0 geändert, 3 unverändert, 0 entfernt.');
    });

    /**
     * Claim: Publishing uses the recordings as they are in the store at publish time, so time marks saved meanwhile (e.g. in the editor in another tab, or by another admin) are not reverted in the published catalog.
     * Checks: after the page loaded, the recording of 2070 is updated directly in the KV with a timing for item 903; after "Katalog veröffentlichen" the published catalog entry of 2070 contains that timing.
     */
    it('publishes time marks saved after the page was loaded', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const editor = await KvStore.open(kv.client, 'lobpreis-jukebox');
        const existing = (await readRecordings(editor)).get(OPEN)!;
        await saveRecording(
            editor,
            { ...openRecording, timings: { ...openRecording.timings, 903: timing(300) } },
            existing,
        );

        page.button('Katalog veröffentlichen').click();
        await page.settled();

        const published = (kv.dump().catalog as CatalogService[]).find((s) => s.eventId === OPEN)!;
        expect(published.segments.find((s) => s.agendaItemId === 903)?.timing).toEqual(timing(300));
    });

    /**
     * Claim: When the store refuses a write during publishing, the admin sees an error, not a success message.
     * Checks: the main status starts with "Veröffentlichen fehlgeschlagen:" and contains the store's error, and the pill still shows unpublished changes.
     */
    it('reports a failed publish', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        kv.failNextWrite(new Error('Speicher voll'));
        page.button('Katalog veröffentlichen').click();
        await page.settled();
        expect(page.mainStatus()).toBe('Veröffentlichen fehlgeschlagen: Speicher voll');
        expect(text(page.publishPill())).toContain('unveröffentlichten Änderungen');
    });

    /**
     * Claim: While an action runs, all action buttons are disabled so it cannot be started twice.
     * Checks: right after clicking publish all eight action buttons (publish, reload, settings, backup download, backup "Import ausführen", YouTube save, search, "Alle sicheren Vorschläge übernehmen"; of these "Import ausführen" and "Alle sicheren Vorschläge übernehmen" are hidden at that moment, which is asserted too) are disabled; after it finishes they are enabled again.
     */
    it('disables the action buttons while publishing', async () => {
        const page = await mountPage();
        const labels = [
            'Katalog veröffentlichen',
            'Neu laden',
            'Einstellungen speichern',
            'Sicherung herunterladen',
            'Import ausführen',
            'Speichern',
            'Aufnahmen suchen',
            'Alle sicheren Vorschläge übernehmen',
        ];
        expect(page.button('Import ausführen').hidden).toBe(true);
        expect(page.button('Alle sicheren Vorschläge übernehmen').hidden).toBe(true);
        page.button('Katalog veröffentlichen').click();
        for (const label of labels) expect(page.button(label).disabled, label).toBe(true);
        await page.settled();
        for (const label of labels) expect(page.button(label).disabled, label).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------
// 3. Recording per service, filters
// ---------------------------------------------------------------------------------------------

describe('admin page: entering a recording', () => {
    /**
     * Claim: Pasting a YouTube link into a service's row saves the video id for that service and marks it as unpublished.
     * Checks: the KV recording for 2075 has youtubeVideoId "dQw4w9WgXcQ" (keeping the other recordings), the row's input shows the bare id, the state says "Gespeichert", the pill changes to "0 von 3 Liedern markiert", the YouTube link points to the video, and the row is marked "Nicht veröffentlicht".
     */
    it('saves a pasted YouTube link for the service', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.button('Katalog veröffentlichen').click();
        await page.settled();

        const input = page.row(NONE).querySelector<HTMLInputElement>('.admin-video input')!;
        change(input, 'https://youtu.be/dQw4w9WgXcQ?t=5');
        await flush();

        const saved = storedRecordings(kv);
        expect(saved.map((r) => [r.eventId, r.youtubeVideoId])).toEqual([
            [DONE, 'aaaaaaaaaaa'],
            [OPEN, 'bbbbbbbbbbb'],
            [NONE, 'dQw4w9WgXcQ'],
        ]);
        expect(input.value).toBe('dQw4w9WgXcQ');
        expect(text(page.row(NONE).querySelector('.state'))).toBe('Gespeichert');
        expect(text(page.pillOf(NONE))).toBe('0 von 3 Liedern markiert');
        expect(page.row(NONE).querySelector('.admin-video-link')!.getAttribute('href')).toBe(
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        );
        expect(page.notesOf(NONE)).toContain('Nicht veröffentlicht');
        expect(text(page.publishPill())).toBe('1 Gottesdienst mit unveröffentlichten Änderungen');
    });

    /**
     * Claim: Text that is not a YouTube link is rejected in the row and nothing is saved.
     * Checks: the input gets aria-invalid="true", the state reads "Kein YouTube-Link", and the KV saw no write.
     */
    it('rejects text that is not a YouTube link', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const input = page.row(NONE).querySelector<HTMLInputElement>('.admin-video input')!;
        change(input, 'kein link');
        await flush();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(text(page.row(NONE).querySelector('.state'))).toBe('Kein YouTube-Link');
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: Clearing a row's input removes the recording of that service but keeps its time marks.
     * Checks: the stored entry for 2064 has youtubeVideoId null and still its four timings, and the pill turns to "Keine Aufnahme".
     */
    it('clearing the input removes the recording but keeps the time marks', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        change(page.row(DONE).querySelector<HTMLInputElement>('.admin-video input')!, '');
        await flush();
        const entry = storedRecordings(kv).find((r) => r.eventId === DONE)!;
        expect(entry.youtubeVideoId).toBeNull();
        expect(Object.keys(entry.timings).sort()).toEqual(['901', '902', '903', '904']);
        expect(text(page.pillOf(DONE))).toBe('Keine Aufnahme');
    });

    /**
     * Claim: When saving a recording fails, the row shows the error and the entry is not changed.
     * Checks: the row state starts with "Fehler:" and names the store error; the stored recordings are unchanged.
     */
    it('shows an error in the row when saving fails', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const before = storedRecordings(kv);
        kv.failNextWrite(httpError(403));
        change(page.row(NONE).querySelector<HTMLInputElement>('.admin-video input')!, 'dQw4w9WgXcQ');
        await flush();
        expect(text(page.row(NONE).querySelector('.state'))).toBe('Fehler: HTTP 403');
        expect(storedRecordings(kv)).toEqual(before);
    });

    /**
     * Claim: Entering a recording for a service whose entry was created elsewhere (editor in another tab) after this page loaded changes that entry instead of adding a second, empty one.
     * Checks: after another store client saves time marks for 2075, pasting a link in the 2075 row leaves exactly one KV recording for 2075, with the pasted video id and the time marks 901 and 903 saved elsewhere.
     */
    it('keeps time marks saved elsewhere for a service that had no entry at load', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const editor = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await saveRecording(editor, recording(NONE, 'ccccccccccc', { 901: timing(10), 903: timing(300) }));

        change(page.row(NONE).querySelector<HTMLInputElement>('.admin-video input')!, 'https://youtu.be/dQw4w9WgXcQ');
        await flush();

        const stored = storedRecordings(kv).filter((r) => r.eventId === NONE);
        expect(stored).toHaveLength(1);
        expect(stored[0].youtubeVideoId).toBe('dQw4w9WgXcQ');
        expect(stored[0].timings).toEqual({ 901: timing(10), 903: timing(300) });
    });

    /**
     * Claim: Changing the recording of a service keeps time marks that were saved elsewhere after this page loaded.
     * Checks: after another store client adds time mark 903 to the 2070 entry, pasting another link in the 2070 row stores the new video id together with both time marks 901 and 903.
     */
    it('keeps time marks saved elsewhere when the recording is changed', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const editor = await KvStore.open(kv.client, 'lobpreis-jukebox');
        const existing = (await readRecordings(editor)).get(OPEN)!;
        await saveRecording(
            editor,
            { ...openRecording, timings: { ...openRecording.timings, 903: timing(300) } },
            existing,
        );

        change(page.row(OPEN).querySelector<HTMLInputElement>('.admin-video input')!, 'dQw4w9WgXcQ');
        await flush();

        const stored = storedRecordings(kv).filter((r) => r.eventId === OPEN);
        expect(stored).toHaveLength(1);
        expect(stored[0].youtubeVideoId).toBe('dQw4w9WgXcQ');
        expect(stored[0].timings).toEqual({ 901: timing(10), 903: timing(300) });
    });
});

describe('admin page: filters', () => {
    /**
     * Claim: The filter chips show how many services are in each state, and choosing one shows only those services.
     * Checks: chip labels with counts (Alle 3, Ohne Aufnahme 1, Zeitmarken offen 1, Fertig 1); after clicking "Fertig" only the 2064 row is listed and that chip is aria-pressed; "Zeitmarken offen" shows only 2070; "Alle" shows all three again.
     */
    it('counts services per state and filters the table', async () => {
        const page = await mountPage();
        const chips = () => [...page.app.querySelectorAll<HTMLButtonElement>('.admin-chip')];
        expect(chips().map((c) => text(c))).toEqual(['Alle 3', 'Ohne Aufnahme 1', 'Zeitmarken offen 1', 'Fertig 1']);

        chips()[3].click();
        expect(page.rowIds()).toEqual([DONE]);
        expect(chips()[3].getAttribute('aria-pressed')).toBe('true');
        expect(chips()[0].getAttribute('aria-pressed')).toBe('false');

        chips()[2].click();
        expect(page.rowIds()).toEqual([OPEN]);

        chips()[0].click();
        expect(page.rowIds()).toEqual([NONE, OPEN, DONE]);
    });

    /**
     * Claim: A filter that matches nothing says so instead of showing an empty table.
     * Checks: with every service finished, choosing "Ohne Aufnahme" leaves only the message row "Keine Gottesdienste in dieser Auswahl."
     */
    it('says when a filter matches nothing', async () => {
        const kv = fakeKv();
        kv.seed('settings', baseSettings);
        for (const id of [DONE, OPEN, NONE])
            kv.seed('recordings', { ...doneRecording, eventId: id, youtubeVideoId: `${id}xxxxxxx` });
        const page = await mountPage(kv);
        [...page.app.querySelectorAll<HTMLButtonElement>('.admin-chip')][1].click();
        expect(text(page.app.querySelector('tbody'))).toBe('Keine Gottesdienste in dieser Auswahl.');
    });
});

// ---------------------------------------------------------------------------------------------
// 3b. Hiding services
// ---------------------------------------------------------------------------------------------

describe('admin page: hiding services', () => {
    const chips = (page: Page) => [...page.app.querySelectorAll<HTMLButtonElement>('.admin-chip')];
    const hideButton = (page: Page, eventId: number) =>
        page.row(eventId).querySelector<HTMLButtonElement>('.admin-hide')!;
    const chip = (page: Page, label: string) => chips(page).find((c) => text(c).startsWith(label))!;

    /**
     * Claim: Every row has an eye button next to "Bearbeiten" that says what it does, and there is no "Ausgeblendet" filter while nothing is hidden.
     * Checks: each of the three rows has a hide button with an svg icon; for 2075 it sits in the action cell with the edit link and its aria-label names the service date and "ausblenden"; the chips are the four usual ones.
     */
    it('offers a hide button per row', async () => {
        const page = await mountPage();
        for (const id of page.rowIds()) expect(hideButton(page, id).querySelector('svg')).not.toBeNull();
        expect(page.rowIds()).toHaveLength(3);
        const button = hideButton(page, NONE);
        expect(button.closest('.admin-action')?.querySelector('a')?.textContent).toBe('Bearbeiten');
        expect(button.getAttribute('aria-label')).toBe(
            'Gottesdienst vom 29. November 2026 ausblenden (z. B. ohne Aufnahme): nicht im Katalog, nicht gezählt',
        );
        expect(chips(page).map((c) => text(c))).toEqual([
            'Alle 3',
            'Ohne Aufnahme 1',
            'Zeitmarken offen 1',
            'Fertig 1',
        ]);
    });

    /**
     * Claim: Hiding a service without a stored entry stores one marked hidden (no recording), takes the row out of the list and the counts, and lists it dimmed under a new "Ausgeblendet" filter.
     * Checks: the stored entry for 2075 (hidden true, youtubeVideoId null, no timings), the rows and chip counts afterwards, the status line, and under "Ausgeblendet" the row with class is-hidden and the pill "Ausgeblendet".
     */
    it('hides a service from the list and the counts', async () => {
        const page = await mountPage();
        hideButton(page, NONE).click();
        await flush();
        await vi.waitFor(() => expect(page.rowIds()).toEqual([OPEN, DONE]));

        const stored = storedRecordings(page.kv).find((entry) => entry.eventId === NONE)!;
        expect(stored).toMatchObject({ eventId: NONE, hidden: true, youtubeVideoId: null });
        expect(stored.timings).toEqual({});
        expect(chips(page).map((c) => text(c))).toEqual([
            'Alle 2',
            'Ohne Aufnahme 0',
            'Zeitmarken offen 1',
            'Fertig 1',
            'Ausgeblendet 1',
        ]);
        expect(page.mainStatus()).toBe(
            '„Gottesdienst“ 29. November 2026 ausgeblendet. Wieder einblenden unter „Ausgeblendet“; für Hörer weg nach „Katalog veröffentlichen“.',
        );

        chip(page, 'Ausgeblendet').click();
        expect(page.rowIds()).toEqual([NONE]);
        expect(page.row(NONE).classList).toContain('is-hidden');
        expect(text(page.pillOf(NONE))).toBe('Ausgeblendet');
    });

    /**
     * Claim: Hiding keeps the service's recording and time marks.
     * Checks: after hiding 2064 the stored entry still has its video id and the four timings, plus hidden: true.
     */
    it('keeps recording and time marks of a hidden service', async () => {
        const page = await mountPage();
        hideButton(page, DONE).click();
        await vi.waitFor(() => expect(page.rowIds()).toEqual([NONE, OPEN]));
        const stored = storedRecordings(page.kv).find((entry) => entry.eventId === DONE)!;
        expect(stored.hidden).toBe(true);
        expect(stored.youtubeVideoId).toBe('aaaaaaaaaaa');
        expect(stored.timings).toEqual(doneRecording.timings);
    });

    /**
     * Claim: Showing a hidden service again puts it back in the list and the counts, and the "Ausgeblendet" filter goes away when nothing is hidden.
     * Checks: with 2070 stored as hidden, its row is only under "Ausgeblendet"; after its eye button there, the stored entry has no hidden field, the chips are the usual four with Alle 3, and "Alle" is selected again with all three rows.
     */
    it('shows a hidden service again', async () => {
        const kv = seededKv();
        kv.seed('recordings', { ...openRecording, hidden: true });
        const page = await mountPage(kv);
        expect(page.rowIds()).toEqual([NONE, DONE]);
        chip(page, 'Ausgeblendet').click();
        expect(page.rowIds()).toEqual([OPEN]);
        expect(hideButton(page, OPEN).getAttribute('aria-label')).toBe(
            'Gottesdienst vom 22. November 2026 wieder einblenden',
        );

        hideButton(page, OPEN).click();
        await vi.waitFor(() => expect(page.rowIds()).toEqual([NONE, OPEN, DONE]));
        expect('hidden' in storedRecordings(page.kv).find((entry) => entry.eventId === OPEN)!).toBe(false);
        expect(chips(page).map((c) => text(c))).toEqual([
            'Alle 3',
            'Ohne Aufnahme 1',
            'Zeitmarken offen 1',
            'Fertig 1',
        ]);
        expect(chips(page)[0].getAttribute('aria-pressed')).toBe('true');
    });

    /**
     * Claim: Publishing leaves hidden services out of the catalog, and removes a published service once it is hidden.
     * Checks: with 2075 hidden, publishing writes 2064 and 2070 only; after hiding 2070 too, the publish pill counts it as unpublished, and publishing again removes it (status "1 entfernt").
     */
    it('publishes without hidden services and removes newly hidden ones', async () => {
        const kv = seededKv();
        kv.seed('recordings', {
            version: 1,
            eventId: NONE,
            youtubeVideoId: null,
            timings: {},
            updatedAt: '',
            hidden: true,
        });
        const page = await mountPage(kv);
        page.button('Katalog veröffentlichen').click();
        await page.settled();
        expect(catalogIds(kv)).toEqual([DONE, OPEN]);
        expect(text(page.publishPill())).toBe('Alles veröffentlicht');

        hideButton(page, OPEN).click();
        await vi.waitFor(() => expect(page.rowIds()).toEqual([DONE]));
        expect(text(page.publishPill())).toBe('1 Gottesdienst mit unveröffentlichten Änderungen');

        page.button('Katalog veröffentlichen').click();
        await page.settled();
        expect(catalogIds(kv)).toEqual([DONE]);
        expect(page.mainStatus()).toBe('Katalog veröffentlicht: 0 neu, 0 geändert, 1 unverändert, 1 entfernt.');
        expect(text(page.publishPill())).toBe('Alles veröffentlicht');
    });

    /**
     * Claim: The recording search on YouTube skips hidden services; when only hidden ones lack a recording, YouTube is not asked.
     * Checks: with YouTube set up and 2075 (the only one without recording) hidden, fetchChannelVideos is never called on load and the search button reports that all services have a recording.
     */
    it('does not search recordings for hidden services', async () => {
        const kv = seededKv({ ...baseSettings, youtubeChannel: '@kanal', youtubeApiKey: 'AIzaTEST' });
        kv.seed('recordings', {
            version: 1,
            eventId: NONE,
            youtubeVideoId: null,
            timings: {},
            updatedAt: '',
            hidden: true,
        });
        const page = await mountPage(kv);
        expect(fetchVideos).not.toHaveBeenCalled();
        page.button('Aufnahmen suchen').click();
        await page.settled();
        expect(fetchVideos).not.toHaveBeenCalled();
        expect(page.sectionStatus('YouTube-Kanal')).toBe('Alle Gottesdienste haben schon eine Aufnahme.');
    });

    /**
     * Claim: A downloaded backup carries the hidden mark.
     * Checks: after hiding 2075, the exported JSON has the entry for 2075 with hidden: true.
     */
    it('puts the hidden mark into the backup', async () => {
        const page = await mountPage();
        hideButton(page, NONE).click();
        await vi.waitFor(() => expect(page.rowIds()).toEqual([OPEN, DONE]));
        page.button('Sicherung herunterladen').click();
        await page.settled();
        const backup = JSON.parse(await downloads[0].blob.text()) as JukeboxBackup;
        expect(backup.recordings.find((entry) => entry.eventId === NONE)?.hidden).toBe(true);
    });

    /**
     * Claim: The list kept from the last visit leaves out what was hidden then, before the store is read again.
     * Checks: after a first visit with 2070 hidden, a second mount shows only 2075 and 2064 at once (synchronously, while the table is still inert).
     */
    it('keeps hidden services out of the cached list', async () => {
        const kv = seededKv();
        kv.seed('recordings', { ...openRecording, hidden: true });
        await mountPage(kv);
        const app = document.createElement('div');
        document.body.replaceChildren(app);
        mountAdmin(app, {
            api: ctApi(),
            kv: kv.client,
            extensionKey: 'lobpreis-jukebox',
            jukeboxHref: 'index.html',
            diagnoseHref: 'diagnose.html',
            editorHref: (eventId) => `editor.html#${eventId}`,
        });
        const ids = [...app.querySelectorAll<HTMLAnchorElement>('tbody a[href^="editor.html#"]')].map((a) =>
            Number(a.getAttribute('href')!.split('#')[1]),
        );
        expect(app.querySelector('tbody')!.hasAttribute('inert')).toBe(true);
        expect(ids).toEqual([NONE, DONE]);
        await flush();
    });
});

// ---------------------------------------------------------------------------------------------
// 4. Settings
// ---------------------------------------------------------------------------------------------

describe('admin page: settings', () => {
    /**
     * Claim: "Einstellungen speichern" stores the start date and calendar list and reloads the services with them.
     * Checks: the single settings value in the KV equals the entered date and trimmed calendar names (API key and channel kept, and the time zone shown in the form, here the test machine's Europe/Berlin), the status "Einstellungen gespeichert.", the reload asked ChurchTools for events from the new date, and the service of the newly added calendar "Abendgottesdienst" (2071) is now listed.
     */
    it('saves start date and calendars and reloads with them', async () => {
        const kv = seededKv({ ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-secret' });
        const api = ctApi({ [`/events/${OTHER_CALENDAR}/agenda`]: agenda });
        const page = await mountPage(kv, api);
        api.calls.length = 0;

        page.input('from-date').value = '2026-10-04';
        page.input('calendars').value = ' Gottesdienst ,Abendgottesdienst, ';
        page.button('Einstellungen speichern').click();
        await page.settled();

        expect(kv.dump().settings).toEqual([
            {
                version: 1,
                fromDate: '2026-10-04',
                calendarNames: ['Gottesdienst', 'Abendgottesdienst'],
                youtubeChannel: '@gemeinde',
                youtubeApiKey: 'AIza-secret',
                focus: 'songs',
                timeZone: 'Europe/Berlin',
            },
        ]);
        expect(page.sectionStatus('Einstellungen')).toBe('Einstellungen gespeichert.');
        expect(api.calls.find((call) => call.uri === '/events')?.params?.from).toBe('2026-10-04');
        expect(page.rowIds()).toEqual([NONE, OPEN, DONE, OTHER_CALENDAR]);
    });

    /**
     * Claim: Letting listeners find only "Predigten" stores it and publishes it for listeners at once,
     * and the step list then speaks of sermons.
     * Checks: the stored settings' focus, the site info in the catalog category, the status
     * text, and the step label; a second save with the same choice writes no second site info.
     */
    it('saves a single mode and publishes it for listeners', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        expect(page.input('mode-songs').checked).toBe(true);
        expect(page.input('mode-sermons').checked).toBe(false);
        page.input('mode-songs').click();
        page.input('mode-sermons').click();
        page.button('Einstellungen speichern').click();
        await page.settled();

        expect((kv.dump().settings[0] as { focus: string }).focus).toBe('sermons');
        expect(kv.dump().catalog.filter((value) => (value as { type?: string }).type === 'site')).toEqual([
            { type: 'site', version: 1, focus: 'sermons' },
        ]);
        expect(page.sectionStatus('Einstellungen')).toBe('Einstellungen gespeichert. Hörer sehen jetzt Predigten.');
        expect(page.app.querySelector('.admin-steps')?.textContent).toContain('Predigten markieren');

        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(page.sectionStatus('Einstellungen')).toBe('Einstellungen gespeichert.');
        expect(kv.dump().catalog.filter((value) => (value as { type?: string }).type === 'site')).toHaveLength(1);
    });

    /**
     * Claim: Ticking both modes stores and publishes both with the chosen start mode, which can
     * only be chosen while there is more than one; unticking one goes back to the 1.0.0 form.
     * Checks: visibility of "Startet mit" (#start-mode), the settings and the site info after
     * each save, the status text and the step label.
     */
    it('saves several modes with a start mode', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const site = () => kv.dump().catalog.filter((value) => (value as { type?: string }).type === 'site');
        const start = page.app.querySelector<HTMLSelectElement>('#start-mode')!;
        expect(start.closest('label')!.hidden).toBe(true);
        page.input('mode-sermons').click();
        expect(start.closest('label')!.hidden).toBe(false);
        expect(start.value).toBe('songs');
        start.value = 'sermons';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(kv.dump().settings).toEqual([
            { ...baseSettings, focus: 'sermons', modes: ['songs', 'sermons'], timeZone: 'Europe/Berlin' },
        ]);
        expect(site()).toEqual([{ type: 'site', version: 1, focus: 'sermons', modes: ['songs', 'sermons'] }]);
        expect(page.sectionStatus('Einstellungen')).toBe(
            'Einstellungen gespeichert. Hörer sehen jetzt Lieder und Predigten.',
        );
        expect(page.app.querySelector('.admin-steps')?.textContent).toContain('Zeitmarken setzen');
        expect(start.value).toBe('sermons');

        page.input('mode-sermons').click();
        expect(start.closest('label')!.hidden).toBe(true);
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(kv.dump().settings).toEqual([{ ...baseSettings, focus: 'songs', timeZone: 'Europe/Berlin' }]);
        expect(site()).toEqual([{ type: 'site', version: 1, focus: 'songs' }]);
    });

    /**
     * Claim: Listeners must find something: saving with no mode ticked is refused.
     * Checks: the error text and that the stored settings are unchanged.
     */
    it('refuses to save without a mode', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.input('mode-songs').click();
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(page.sectionStatus('Einstellungen')).toContain('Bitte mindestens eines wählen');
        expect(kv.dump().settings).toEqual([baseSettings]);
    });

    /**
     * Claim: The Dienste for band and sermon are set in the Einstellungen; the defaults
     * ("Musik", "Predigt") are not stored, other names are, and the list is built with them.
     * Checks: the fields show the defaults, the stored settings after entering "Band" and
     * "Predigt", and that the band then comes from the Dienst "Band" (no one in the fixture, so
     * the done service lists no team in its catalog preview after publishing).
     */
    it('saves the Dienste for band and sermon', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        expect(page.input('music-services').value).toBe('Musik');
        expect(page.input('sermon-services').value).toBe('Predigt');
        page.input('music-services').value = ' Band , Musik ';
        page.input('sermon-services').value = 'Predigt';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(kv.dump().settings).toEqual([
            { ...baseSettings, focus: 'songs', timeZone: 'Europe/Berlin', musicServices: ['Band', 'Musik'] },
        ]);
        expect(page.input('music-services').value).toBe('Band, Musik');

        page.input('music-services').value = 'Band';
        page.button('Einstellungen speichern').click();
        await page.settled();
        page.button('Katalog veröffentlichen').click();
        await page.settled();
        const done = kv.dump().catalog.find((value) => (value as { eventId?: number }).eventId === DONE) as {
            team: unknown[];
        };
        expect(done.team).toEqual([]);
    });

    /**
     * Claim: Settings without a date or without any calendar are refused and nothing is stored.
     * Checks: with only blank calendar names, and then (calendars restored) with an empty start date, the settings status shows the validation message each time and the KV saw no write.
     */
    it('refuses settings without a date or without calendar', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const message =
            'Einstellungen speichern fehlgeschlagen: Bitte ein Datum und mindestens einen Kalender angeben.';

        page.input('calendars').value = ' , ';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(page.sectionStatus('Einstellungen')).toBe(message);
        expect(writes(kv)).toEqual([]);

        page.input('calendars').value = 'Gottesdienst';
        page.input('from-date').value = '';
        // Blank the status so the message below must come from this second attempt.
        page.section('Einstellungen').querySelector(':scope > .admin-log')!.textContent = '';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(page.sectionStatus('Einstellungen')).toBe(message);
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: On a fresh install, saving the settings creates the settings entry (there was none before).
     * Checks: the KV had no settings category before and exactly one settings value with the entered values (and the browser's time zone, Europe/Berlin in the tests) after.
     */
    it('creates the settings on a fresh install', async () => {
        const kv = fakeKv();
        const page = await mountPage(kv);
        expect(kv.dump().settings).toBeUndefined();
        page.input('from-date').value = '2026-11-01';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(kv.dump().settings).toEqual([
            {
                version: 1,
                fromDate: '2026-11-01',
                calendarNames: ['Gottesdienst'],
                focus: 'songs',
                timeZone: 'Europe/Berlin',
            },
        ]);
    });

    /**
     * Claim: The date of a service is its local date in the time zone from the Einstellungen, not in a fixed zone.
     * Checks: with the stored time zone "Pacific/Honolulu" the field shows it, and after publishing, the service that starts 2026-11-22 09:00 UTC (the evening of the 21st in Honolulu) is in the catalog with the date 2026-11-21.
     */
    it('dates services in the time zone of the settings', async () => {
        const kv = seededKv({ ...baseSettings, timeZone: 'Pacific/Honolulu' });
        const page = await mountPage(kv);
        expect(page.input('time-zone').value).toBe('Pacific/Honolulu');

        page.button('Katalog veröffentlichen').click();
        await page.settled();

        const published = (kv.dump().catalog as CatalogService[]).find((s) => s.eventId === OPEN)!;
        expect(published.date).toBe('2026-11-21');
    });

    /**
     * Claim: Without a stored time zone the form shows the browser's, and a name that is no time zone is refused.
     * Checks: the field shows "Europe/Berlin" (the zone the tests run in); saving "Mars/Olympus" shows "Zeitzone nicht erkannt" and writes nothing; saving "America/Chicago" stores it.
     */
    it('takes the browser time zone as default and refuses unknown zones', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        expect(page.input('time-zone').value).toBe('Europe/Berlin');

        const before = writes(kv).length;
        page.input('time-zone').value = 'Mars/Olympus';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect(page.sectionStatus('Einstellungen')).toContain('Zeitzone nicht erkannt');
        expect(writes(kv).length).toBe(before);

        page.input('time-zone').value = 'America/Chicago';
        page.button('Einstellungen speichern').click();
        await page.settled();
        expect((kv.dump().settings as JukeboxSettings[])[0].timeZone).toBe('America/Chicago');
    });
});

// ---------------------------------------------------------------------------------------------
// 5. Backup
// ---------------------------------------------------------------------------------------------

async function exportBackup(page: Page): Promise<{ backup: JukeboxBackup; raw: string; name: string }> {
    page.button('Sicherung herunterladen').click();
    await page.settled();
    expect(downloads).toHaveLength(1);
    const raw = await downloads[0].blob.text();
    return { backup: JSON.parse(raw) as JukeboxBackup, raw, name: downloads[0].name };
}

function backupFile(recordings: RecordingEntry[], settings: JukeboxSettings | null = baseSettings): string {
    const backup: JukeboxBackup = {
        format: 'jukebox-backup',
        version: 1,
        exportedAt: '2026-12-19T20:00:00.000Z',
        source: { host: 'gemeinde.church.tools', extensionKey: 'lobpreis-jukebox' },
        settings,
        recordings,
    };
    return JSON.stringify(backup);
}

describe('admin page: backup export', () => {
    /**
     * Claim: "Sicherung herunterladen" downloads one JSON file with all recordings and the settings, but without the YouTube API key.
     * Checks: one download named lobpreis-jukebox-backup-YYYY-MM-DD.json; its JSON has the backup format "jukebox-backup", both stored recordings (equal to the KV entries), the settings with calendar, date and channel; neither the key field nor the key value appear anywhere in the file; the status reports 2 services.
     */
    it('exports recordings and settings without the API key', async () => {
        const kv = seededKv({ ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-secret' });
        const page = await mountPage(kv);
        const { backup, raw, name } = await exportBackup(page);

        expect(name).toMatch(/^lobpreis-jukebox-backup-\d{4}-\d{2}-\d{2}\.json$/);
        expect(backup.format).toBe('jukebox-backup');
        expect(backup.version).toBe(1);
        expect(backup.source.extensionKey).toBe('lobpreis-jukebox');
        expect(backup.recordings).toEqual([doneRecording, openRecording]);
        expect(backup.settings).toEqual({ ...baseSettings, youtubeChannel: '@gemeinde' });
        expect(raw).not.toContain('youtubeApiKey');
        expect(raw).not.toContain('AIza-secret');
        expect(page.sectionStatus('Sicherung')).toBe('Sicherung heruntergeladen: 2 Gottesdienste.');
    });

    /**
     * Claim: The export contains recordings saved by someone else after the page was loaded (it re-reads the store).
     * Checks: a recording seeded into the KV after mounting is in the downloaded file.
     */
    it('exports recordings written after the page was loaded', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const late = recording(NONE, 'ccccccccccc', {});
        kv.seed('recordings', late);
        const { backup } = await exportBackup(page);
        expect(backup.recordings.map((r) => r.eventId)).toEqual([DONE, OPEN, NONE]);
        expect(backup.recordings[2]).toEqual(late);
    });
});

describe('admin page: backup import', () => {
    /**
     * Claim: A backup exported from one install restores all recordings and the settings into a fresh, empty install.
     * Checks: after choosing the exported file in a page on an empty KV, the plan text and "Import ausführen" button appear; after applying, the new KV's recordings equal the original ones, its settings equal the original settings (minus the key), and the status says the import is done.
     */
    it('restores an exported backup into an empty store', async () => {
        const source = await mountPage(
            seededKv({ ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-secret' }),
        );
        const { raw } = await exportBackup(source);

        const fresh = fakeKv();
        const page = await mountPage(fresh);
        chooseFile(page, raw);
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Import würde'));
        expect(page.sectionStatus('Sicherung')).toContain(
            '2 Gottesdienste. Import würde: 2 Gottesdienste neu, 0 überschrieben, 0 behalten, 0 gleich, Einstellungen werden übernommen.',
        );
        const apply = page.button('Import ausführen');
        expect(apply.hidden).toBe(false);

        apply.click();
        await page.settled();

        expect(storedRecordings(fresh)).toEqual([doneRecording, openRecording]);
        expect(fresh.dump().settings).toEqual([{ ...baseSettings, youtubeChannel: '@gemeinde' }]);
        expect(page.sectionStatus('Sicherung')).toBe(
            'Import fertig: 2 Gottesdienste neu, 0 überschrieben, 0 behalten, 0 gleich, Einstellungen werden übernommen. ' +
                'Jetzt „Katalog veröffentlichen“, damit Hörer es sehen.',
        );
        expect(apply.hidden).toBe(true);
        // The page reloaded with the imported data.
        expect(text(page.pillOf(DONE))).toBe('Fertig');
    });

    /**
     * Claim: In the default mode "Nur fehlende Gottesdienste ergänzen", an import adds services missing here and leaves existing ones and the settings untouched.
     * Checks: the plan text (1 neu, 1 behalten), after applying the KV entry for 2064 still has the local video id, 2075 was added from the file, there is still one entry per service, and the settings are unchanged.
     */
    it('keep mode only adds missing services', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const fromFile = [{ ...doneRecording, youtubeVideoId: 'fffffffffff' }, recording(NONE, 'ccccccccccc', {})];
        chooseFile(page, backupFile(fromFile, { ...baseSettings, fromDate: '2025-01-01' }));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Import würde'));
        expect(page.sectionStatus('Sicherung')).toContain(
            'Import würde: 1 Gottesdienste neu, 0 überschrieben, 1 behalten, 0 gleich.',
        );

        page.button('Import ausführen').click();
        await page.settled();

        expect(storedRecordings(kv).map((r) => [r.eventId, r.youtubeVideoId])).toEqual([
            [DONE, 'aaaaaaaaaaa'],
            [OPEN, 'bbbbbbbbbbb'],
            [NONE, 'ccccccccccc'],
        ]);
        expect(kv.dump().settings).toEqual([baseSettings]);
    });

    /**
     * Claim: Switching to "Gottesdienste aus der Datei überschreiben" makes the file win for the services it holds, replaces the settings but keeps the API key entered here, and leaves services not in the file alone.
     * Checks: the plan text updates on switching the mode (1 neu, 1 überschrieben, settings taken); after applying, 2064 has the file's video id (still a single entry), 2070 is untouched, 2075 added, and the stored settings are the file's with the local API key kept.
     */
    it('replace mode overwrites services from the file and keeps the local API key', async () => {
        const kv = seededKv({ ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-secret' });
        const page = await mountPage(kv);
        const fromFile = [{ ...doneRecording, youtubeVideoId: 'fffffffffff' }, recording(NONE, 'ccccccccccc', {})];
        const fileSettings: JukeboxSettings = { ...baseSettings, fromDate: '2026-10-01', youtubeChannel: '@neu' };
        chooseFile(page, backupFile(fromFile, fileSettings));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Import würde'));
        expect(page.sectionStatus('Sicherung')).toContain('1 Gottesdienste neu, 0 überschrieben, 1 behalten');

        change(page.app.querySelector<HTMLSelectElement>('#backup-mode')!, 'replace');
        expect(page.sectionStatus('Sicherung')).toContain(
            'Import würde: 1 Gottesdienste neu, 1 überschrieben, 0 behalten, 0 gleich, Einstellungen werden übernommen.',
        );

        page.button('Import ausführen').click();
        await page.settled();

        expect(storedRecordings(kv).map((r) => [r.eventId, r.youtubeVideoId])).toEqual([
            [DONE, 'fffffffffff'],
            [OPEN, 'bbbbbbbbbbb'],
            [NONE, 'ccccccccccc'],
        ]);
        expect(kv.dump().settings).toEqual([{ ...fileSettings, youtubeApiKey: 'AIza-secret' }]);
    });

    /**
     * Claim: Modes that come with an imported backup reach listeners with the next "Katalog veröffentlichen".
     * Checks: a file with both modes and the start mode sermons, replacing settings without modes: listeners get only songs after the import, and both modes starting with sermons after publishing.
     */
    it('publishes the modes of an imported backup', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const offer = async () => (await readListenerCatalog(await KvStore.open(kv.client, 'lobpreis-jukebox'))).offer;
        chooseFile(page, backupFile([], { ...baseSettings, focus: 'sermons', modes: ['songs', 'sermons'] }));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Import würde'));
        change(page.app.querySelector<HTMLSelectElement>('#backup-mode')!, 'replace');
        page.button('Import ausführen').click();
        await page.settled();
        expect(await offer()).toEqual({ modes: ['songs'], start: 'songs' });

        page.button('Katalog veröffentlichen').click();
        await page.settled();

        expect(await offer()).toEqual({ modes: ['songs', 'sermons'], start: 'sermons' });
    });

    /**
     * Claim: Importing a file whose content is already in the store offers nothing to do.
     * Checks: the plan text ends with "Nichts zu tun." and the "Import ausführen" button stays hidden.
     */
    it('offers nothing when the file matches the store', async () => {
        const page = await mountPage(seededKv());
        chooseFile(page, backupFile([doneRecording, openRecording]));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Import würde'));
        expect(page.sectionStatus('Sicherung')).toContain(
            '0 Gottesdienste neu, 0 überschrieben, 0 behalten, 2 gleich. Nichts zu tun.',
        );
        expect(page.button('Import ausführen').hidden).toBe(true);
    });

    /**
     * Claim: A file that is not JSON is rejected with a clear message and nothing is written.
     * Checks: starting from a chosen valid file (apply button visible), choosing the broken file shows "Die Datei ist kein gültiges JSON." and hides the apply button; clicking "Import ausführen" anyway reports that no file is chosen, and the KV saw no write.
     */
    it('rejects a file that is not JSON', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        chooseFile(page, backupFile([recording(NONE, 'ccccccccccc', {})]));
        await vi.waitFor(() => expect(page.button('Import ausführen').hidden).toBe(false));

        chooseFile(page, '{ das ist kaputt');
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toBe('Die Datei ist kein gültiges JSON.'));
        expect(page.button('Import ausführen').hidden).toBe(true);

        page.button('Import ausführen').click();
        await page.settled();
        expect(page.sectionStatus('Sicherung')).toBe(
            'Import fehlgeschlagen: Bitte zuerst eine Sicherungsdatei wählen.',
        );
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: A JSON file that is not a jukebox backup (foreign or damaged) is rejected with the reason and nothing is written.
     * Checks: each case starts from a chosen valid file (apply button visible); a foreign JSON object then makes the status name it as not a jukebox backup, a backup with a broken timing makes it name the field; each hides the apply button, clicking "Import ausführen" anyway reports that no file is chosen, and the KV saw no write.
     */
    it('rejects foreign or damaged backup files', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        const valid = backupFile([recording(NONE, 'ccccccccccc', {})]);
        const noFile = 'Import fehlgeschlagen: Bitte zuerst eine Sicherungsdatei wählen.';

        chooseFile(page, valid);
        await vi.waitFor(() => expect(page.button('Import ausführen').hidden).toBe(false));
        chooseFile(page, JSON.stringify({ songs: [1, 2, 3] }));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('Sicherung ungültig'));
        expect(page.sectionStatus('Sicherung')).toBe('Sicherung ungültig: das ist keine Sicherung dieser Erweiterung');
        expect(page.button('Import ausführen').hidden).toBe(true);
        page.button('Import ausführen').click();
        await page.settled();
        expect(page.sectionStatus('Sicherung')).toBe(noFile);
        expect(writes(kv)).toEqual([]);

        chooseFile(page, valid);
        await vi.waitFor(() => expect(page.button('Import ausführen').hidden).toBe(false));
        const damaged = JSON.parse(backupFile([doneRecording])) as JukeboxBackup;
        damaged.recordings[0].timings['901'] = { startSec: 50, endSec: 10, gainDb: 0 };
        chooseFile(page, JSON.stringify(damaged));
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toContain('timings.901'));
        expect(page.sectionStatus('Sicherung')).toBe(
            'Sicherung ungültig: recordings[0].timings.901: Ende liegt nicht nach dem Start',
        );
        expect(page.button('Import ausführen').hidden).toBe(true);
        page.button('Import ausführen').click();
        await page.settled();
        expect(page.sectionStatus('Sicherung')).toBe(noFile);
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: Choosing a broken file after a valid one withdraws the pending import, so the earlier file cannot be applied by mistake.
     * Checks: after a valid file the apply button is visible; after a broken file it is hidden again and the KV saw no write.
     */
    it('a broken file withdraws a previously chosen valid file', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        chooseFile(page, backupFile([recording(NONE, 'ccccccccccc', {})]));
        await vi.waitFor(() => expect(page.button('Import ausführen').hidden).toBe(false));
        chooseFile(page, 'nope');
        await vi.waitFor(() => expect(page.sectionStatus('Sicherung')).toBe('Die Datei ist kein gültiges JSON.'));
        expect(page.button('Import ausführen').hidden).toBe(true);
        expect(writes(kv)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// 6. YouTube recording search
// ---------------------------------------------------------------------------------------------

describe('admin page: YouTube recording search', () => {
    const ytSettings: JukeboxSettings = { ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-secret' };

    /**
     * Claim: Without channel and key the YouTube section is open, and with both it is collapsed and the fields are filled.
     * Checks: the details element's open state for both cases and the channel/key input values.
     */
    it('opens the YouTube section only while it is not set up', async () => {
        const unset = await mountPage(seededKv());
        expect(unset.section('YouTube-Kanal').open).toBe(true);
        expect(fetchVideos).not.toHaveBeenCalled();

        const set = await mountPage(seededKv(ytSettings));
        expect(set.section('YouTube-Kanal').open).toBe(false);
        expect(set.input('yt-channel').value).toBe('@gemeinde');
        expect(set.input('yt-key').value).toBe('AIza-secret');
    });

    /**
     * Claim: With channel and key set, loading the page searches the channel for services without recording and shows a suggestion in that row.
     * Checks: fetchChannelVideos was called with the stored key, channel and the oldest open service date; the 2075 row shows "Vorschlag:" with the video title and an "Übernehmen" button; the summary text; the "Alle sicheren Vorschläge übernehmen" button is visible.
     */
    it('suggests recordings on load', async () => {
        fetchVideos.mockResolvedValue([video({ videoId: 'vvvvvvvvvvv', title: 'Gottesdienst 29.11.' })]);
        const page = await mountPage(seededKv(ytSettings));
        await vi.waitFor(() => expect(page.youtubeStatus()).toContain('Videos im Kanal gelesen'));

        expect(fetchVideos).toHaveBeenCalledWith({ apiKey: 'AIza-secret', channel: '@gemeinde', since: '2026-11-29' });
        const hint = page.row(NONE).querySelector('.admin-suggestion');
        expect(text(hint)).toContain('Vorschlag: Gottesdienst 29.11.');
        expect(text(hint)).toContain('Livestream am selben Tag');
        expect(hint?.querySelector('a')?.getAttribute('href')).toBe('https://www.youtube.com/watch?v=vvvvvvvvvvv');
        expect(page.youtubeStatus()).toBe(
            '1 Videos im Kanal gelesen. 1 von 1 Gottesdiensten ohne Aufnahme haben einen Vorschlag (1 sicher).',
        );
        expect(page.button('Alle sicheren Vorschläge übernehmen').hidden).toBe(false);
        // Rows that already have a recording get no suggestion.
        expect(page.row(DONE).querySelector('.admin-suggestion')).toBeNull();
    });

    /**
     * Claim: "Übernehmen" on a suggestion saves that video as the service's recording.
     * Checks: the KV recording for 2075 has the suggested video id, and the row no longer shows a suggestion but the video in its input.
     */
    it('accepts a single suggestion', async () => {
        fetchVideos.mockResolvedValue([video({})]);
        const kv = seededKv(ytSettings);
        const page = await mountPage(kv);
        await vi.waitFor(() => expect(page.row(NONE).querySelector('.admin-accept')).not.toBeNull());

        page.row(NONE).querySelector<HTMLButtonElement>('.admin-accept')!.click();
        await vi.waitFor(() => expect(page.row(NONE).querySelector('.admin-suggestion')).toBeNull());

        expect(storedRecordings(kv).find((r) => r.eventId === NONE)?.youtubeVideoId).toBe('vvvvvvvvvvv');
        expect(page.row(NONE).querySelector<HTMLInputElement>('.admin-video input')!.value).toBe('vvvvvvvvvvv');
    });

    /**
     * Claim: "Alle sicheren Vorschläge übernehmen" saves only the high-confidence suggestions and reports how many.
     * Checks: with a sure (live stream) and an unsure (same-day upload, no "Gottesdienst" in title) suggestion, only the sure service gets a KV recording; the status names 1 accepted; the button hides.
     */
    it('accepts all sure suggestions, not the unsure ones', async () => {
        const kv = fakeKv();
        kv.seed('settings', ytSettings);
        kv.seed('recordings', doneRecording);
        fetchVideos.mockResolvedValue([
            video({ videoId: 'sure1111111', actualStartTime: '2026-11-29T09:01:00Z' }),
            video({
                videoId: 'unsure22222',
                title: 'Probe',
                actualStartTime: null,
                publishedAt: '2026-11-22T15:00:00Z',
            }),
        ]);
        const page = await mountPage(kv);
        await vi.waitFor(() => expect(page.youtubeStatus()).toContain('(1 sicher)'));
        expect(text(page.row(OPEN).querySelector('.admin-suggestion'))).toContain('unsicher');

        page.button('Alle sicheren Vorschläge übernehmen').click();
        await page.settled();

        expect(storedRecordings(kv).map((r) => [r.eventId, r.youtubeVideoId])).toEqual([
            [DONE, 'aaaaaaaaaaa'],
            [NONE, 'sure1111111'],
        ]);
        expect(page.youtubeStatus()).toMatch(/^1 Aufnahmen übernommen\./);
        expect(page.button('Alle sicheren Vorschläge übernehmen').hidden).toBe(true);
    });

    /**
     * Claim: "Alle sicheren Vorschläge übernehmen" works on the entries as they are stored now: time marks saved elsewhere after this page loaded stay, and a service that got a recording elsewhere keeps it.
     * Checks: with sure suggestions for 2075 and 2070, after another store client saves time marks without a video for 2075 and a video for 2070, accepting all leaves one KV recording per service; 2075 has the suggested video and the time mark 901, 2070 keeps the video entered elsewhere.
     */
    it('accepting all keeps what was saved elsewhere since the page loaded', async () => {
        const kv = fakeKv();
        kv.seed('settings', ytSettings);
        kv.seed('recordings', doneRecording);
        fetchVideos.mockResolvedValue([
            video({ videoId: 'sure1111111', actualStartTime: '2026-11-29T09:01:00Z' }),
            video({
                videoId: 'sure2222222',
                actualStartTime: '2026-11-22T09:01:00Z',
                publishedAt: '2026-11-22T08:50:00Z',
            }),
        ]);
        const page = await mountPage(kv);
        await vi.waitFor(() => expect(page.youtubeStatus()).toContain('(2 sicher)'));
        const editor = await KvStore.open(kv.client, 'lobpreis-jukebox');
        await saveRecording(editor, recording(NONE, null, { 901: timing(10) }));
        await saveRecording(editor, recording(OPEN, 'eeeeeeeeeee', {}));

        page.button('Alle sicheren Vorschläge übernehmen').click();
        await page.settled();

        const stored = storedRecordings(kv);
        expect(stored.map((r) => [r.eventId, r.youtubeVideoId])).toEqual([
            [DONE, 'aaaaaaaaaaa'],
            [OPEN, 'eeeeeeeeeee'],
            [NONE, 'sure1111111'],
        ]);
        expect(stored.find((r) => r.eventId === NONE)?.timings).toEqual({ 901: timing(10) });
    });

    /**
     * Claim: A failing YouTube search on load is reported, and the page stays usable.
     * Checks: the YouTube status reads "Aufnahmen suchen fehlgeschlagen: <error>", the services are still listed, and the main status shows no error.
     */
    it('reports a failing YouTube search on load', async () => {
        fetchVideos.mockRejectedValue(new Error('quotaExceeded'));
        const page = await mountPage(seededKv(ytSettings));
        await vi.waitFor(() => expect(page.youtubeStatus()).toBe('Aufnahmen suchen fehlgeschlagen: quotaExceeded'));
        expect(page.rowIds()).toEqual([NONE, OPEN, DONE]);
        expect(page.mainStatus()).toBe('');
    });

    /**
     * Claim: Saving channel and key stores them in the settings and starts a search right away.
     * Checks: the KV settings contain the trimmed channel and key (calendar settings kept), fetchChannelVideos was called with them, and the setup status starts with "Gespeichert." followed by the search result.
     */
    it('saves channel and key and searches', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.input('yt-channel').value = ' @gemeinde ';
        page.input('yt-key').value = ' AIza-new ';
        page.button('Speichern').click();
        await page.settled();

        expect(kv.dump().settings).toEqual([
            { ...baseSettings, youtubeChannel: '@gemeinde', youtubeApiKey: 'AIza-new' },
        ]);
        expect(fetchVideos).toHaveBeenCalledWith({ apiKey: 'AIza-new', channel: '@gemeinde', since: '2026-11-29' });
        expect(page.sectionStatus('YouTube-Kanal')).toBe(
            'Gespeichert. 0 Videos im Kanal gelesen. 0 von 1 Gottesdiensten ohne Aufnahme haben einen Vorschlag, 1 ohne Treffer (Link dort von Hand eintragen).',
        );
    });

    /**
     * Claim: Clearing the key removes it from the stored settings, and the admin is told the search still needs channel and key.
     * Checks: the KV settings have no youtubeApiKey but keep the channel, no search was made, and the status text.
     */
    it('removes the key when the field is cleared', async () => {
        const kv = seededKv(ytSettings);
        const page = await mountPage(kv);
        fetchVideos.mockClear();
        page.input('yt-key').value = '';
        page.button('Speichern').click();
        await page.settled();

        expect(kv.dump().settings).toEqual([{ ...baseSettings, youtubeChannel: '@gemeinde' }]);
        expect(fetchVideos).not.toHaveBeenCalled();
        expect(page.sectionStatus('YouTube-Kanal')).toBe(
            'Gespeichert. Für die Suche fehlen noch Kanal oder Schlüssel.',
        );
    });

    /**
     * Claim: An unrecognisable channel is refused and not stored.
     * Checks: the setup status shows the "Kanal nicht erkannt" message and the KV saw no write.
     */
    it('refuses an unrecognisable channel', async () => {
        const kv = seededKv();
        const page = await mountPage(kv);
        page.input('yt-channel').value = 'kein kanal!';
        page.button('Speichern').click();
        await page.settled();
        expect(page.sectionStatus('YouTube-Kanal')).toBe(
            'Speichern fehlgeschlagen: Kanal nicht erkannt. Erwartet @name, eine Kanal-ID (UC…) oder einen Kanal-Link.',
        );
        expect(writes(kv)).toEqual([]);
    });

    /**
     * Claim: "Aufnahmen suchen" without channel and key asks the admin to set them up instead of calling YouTube.
     * Checks: the setup status message and that fetchChannelVideos was not called.
     */
    it('asks for setup before searching', async () => {
        const page = await mountPage(seededKv());
        page.button('Aufnahmen suchen').click();
        await page.settled();
        expect(page.sectionStatus('YouTube-Kanal')).toBe(
            'Aufnahmen suchen fehlgeschlagen: Bitte zuerst Kanal und API-Schlüssel eintragen und speichern.',
        );
        expect(fetchVideos).not.toHaveBeenCalled();
    });

    /**
     * Claim: When every service already has a recording, the search does not call YouTube and says so.
     * Checks: fetchChannelVideos not called after clicking "Aufnahmen suchen", and the status "Alle Gottesdienste haben schon eine Aufnahme."
     */
    it('does not search when every service has a recording', async () => {
        const kv = fakeKv();
        kv.seed('settings', ytSettings);
        for (const id of [DONE, OPEN, NONE]) kv.seed('recordings', recording(id, `${id}xxxxxxx`, {}));
        const page = await mountPage(kv);
        page.button('Aufnahmen suchen').click();
        await page.settled();
        expect(fetchVideos).not.toHaveBeenCalled();
        expect(page.sectionStatus('YouTube-Kanal')).toBe('Alle Gottesdienste haben schon eine Aufnahme.');
    });
});

// ---------------------------------------------------------------------------------------------
// Cached list of the last visit
// ---------------------------------------------------------------------------------------------

describe('cached service list', () => {
    /**
     * Claim: The list kept for the next visit does not outlive the browser session and belongs to the logged-in person only.
     * Checks: after a visit as person 17 nothing is in localStorage (a copy left there by an older version is removed), the list is in sessionStorage under a key with that person's id, and a visit as person 18 does not start with the cached rows (the table shows "Lädt Gottesdienste …" right after mounting).
     */
    it('keeps the list in the session of the logged-in person only', async () => {
        localStorage.setItem('lobpreis-jukebox:admin-preview', '{"old":true}');
        await mountPage(seededKv(), ctApi(), 17);

        expect(localStorage.length).toBe(0);
        expect(Object.keys(sessionStorage)).toEqual(['lobpreis-jukebox:u17:admin-preview']);

        const app = document.createElement('div');
        document.body.replaceChildren(app);
        mountAdmin(app, {
            api: ctApi(),
            kv: seededKv().client,
            extensionKey: 'lobpreis-jukebox',
            jukeboxHref: 'index.html',
            diagnoseHref: 'diagnose.html',
            editorHref: (eventId) => `editor.html#${eventId}`,
            personId: 18,
        });
        expect(app.querySelectorAll('tbody a[href^="editor.html#"]').length).toBe(0);
        await flush();
    });

    /**
     * Claim: On the second visit the services of the last visit are shown at once, before ChurchTools has answered, and are replaced when the fresh list is there.
     * Checks: after a first full load, a second mount shows the same rows synchronously (read-only: the table body is inert) with a "wird aktualisiert" status; after loading the body is no longer inert and the rows are still there.
     */
    it('shows the last list immediately and refreshes it', async () => {
        const first = await mountPage();
        const ids = first.rowIds();
        expect(ids.length).toBeGreaterThan(0);

        const app = document.createElement('div');
        document.body.replaceChildren(app);
        mountAdmin(app, {
            api: first.api,
            kv: first.kv.client,
            extensionKey: 'lobpreis-jukebox',
            jukeboxHref: 'index.html',
            diagnoseHref: 'diagnose.html',
            editorHref: (eventId) => `editor.html#${eventId}`,
        });
        const shown = [...app.querySelectorAll<HTMLAnchorElement>('tbody a[href^="editor.html#"]')].map((a) =>
            Number(a.getAttribute('href')!.split('#')[1]),
        );
        expect(shown).toEqual(ids);
        expect(app.querySelector('tbody')!.hasAttribute('inert')).toBe(true);
        expect(text(app.querySelector('.admin-intro > .admin-log'))).toContain('wird aktualisiert');

        const reload = [...app.querySelectorAll('button')].find((b) => text(b) === 'Neu laden')!;
        await flush();
        await vi.waitFor(() => {
            if (reload.disabled) throw new Error('still busy');
        });
        expect(app.querySelector('tbody')!.hasAttribute('inert')).toBe(false);
        expect(
            [...app.querySelectorAll<HTMLAnchorElement>('tbody a[href^="editor.html#"]')].map((a) =>
                Number(a.getAttribute('href')!.split('#')[1]),
            ),
        ).toEqual(ids);
    });

    /**
     * Claim: Publishing and "Neu laden" read every Ablaufplan from ChurchTools again, also those an ordinary visit takes over from the last visit.
     * Checks: the first visit (nothing cached) asks for N Ablaufpläne; after it, "Katalog veröffentlichen" asks for the same N again, and so does "Neu laden".
     */
    it('reads every Ablaufplan again when publishing or reloading', async () => {
        const page = await mountPage();
        const agendaCalls = () => page.api.calls.filter((call) => call.uri.endsWith('/agenda')).length;
        const all = agendaCalls();
        expect(all).toBeGreaterThan(0);

        page.api.calls.length = 0;
        page.button('Katalog veröffentlichen').click();
        await page.settled();
        expect(agendaCalls()).toBe(all);

        page.api.calls.length = 0;
        page.button('Neu laden').click();
        await page.settled();
        expect(agendaCalls()).toBe(all);
    });

    /**
     * Claim: A list cached for another extension key is not shown.
     * Checks: after a full load under one key, a mount under another key starts with the loading state, not with rows.
     */
    it('does not show a list of another extension key', async () => {
        const first = await mountPage();
        const app = document.createElement('div');
        document.body.replaceChildren(app);
        mountAdmin(app, {
            api: first.api,
            kv: first.kv.client,
            extensionKey: 'jbox',
            jukeboxHref: 'index.html',
            diagnoseHref: 'diagnose.html',
            editorHref: (eventId) => `editor.html#${eventId}`,
        });
        expect(app.querySelectorAll('tbody a[href^="editor.html#"]').length).toBe(0);
        await flush();
    });
});
