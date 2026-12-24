// @vitest-environment jsdom
/**
 * Tests for the entry point (main.ts): who gets to see which page. The ChurchTools client is
 * replaced by the shared fakes. The jukebox itself is the real page (only its YouTube player is
 * faked); the Verwaltung and the editor have their own page tests, so here only the options
 * they are opened with are recorded.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { CatalogSegment, CatalogService } from './catalog/types';
import { fakeCtApi, fakeKv, flush, httpError, type FakeCtApi, type FakeKv } from './test-support/fakes';

const { backend, mountAdmin, mountEditor } = vi.hoisted(() => ({
    backend: { api: null as unknown as FakeCtApi, kv: null as unknown as FakeKv },
    mountAdmin: vi.fn(),
    mountEditor: vi.fn(),
}));

vi.mock('@churchtools/churchtools-client', () => ({
    churchtoolsClient: {
        setBaseUrl: () => undefined,
        get: (uri: string, params?: Record<string, unknown>) =>
            uri.startsWith('/custommodules') ? backend.kv.client.get(uri) : backend.api.get(uri, params),
    },
}));
vi.mock('./admin/adminPage', () => ({ mountAdmin }));
vi.mock('./admin/editorPage', () => ({ mountEditor }));
vi.mock('./jukebox/player/youtube', () => ({
    YouTubeController: class {
        duration = 0;
        setSong(): void {}
        destroy(): void {}
    },
}));

const KEY = 'jukebox';
/** Global permissions of someone who may read Ablaufpläne, and of someone who may not. */
const MAY_BUILD = { churchservice: { 'view agenda': [1] } };
const LISTENER = { churchservice: { 'view agenda': [] } };

function segment(agendaItemId: number, title: string, partial: Partial<CatalogSegment> = {}): CatalogSegment {
    return {
        agendaItemId,
        kind: 'song',
        position: agendaItemId,
        title,
        songId: null,
        arrangementId: null,
        ccli: null,
        fromTextItem: false,
        tags: [],
        timing: { startSec: 10, endSec: 200, gainDb: 0 },
        ...partial,
    };
}

function service(partial: Partial<CatalogService> = {}): CatalogService {
    return {
        version: 2,
        eventId: 1,
        date: '2026-11-15',
        startDate: '2026-11-15T09:00:00Z',
        name: 'Gottesdienst',
        youtubeVideoId: 'abcdefghijk',
        team: [{ personId: 11, firstName: 'Anna' }],
        segments: [segment(1, 'Ich folge dir')],
        publishedAt: '2026-11-16T10:00:00Z',
        ...partial,
    };
}

interface OpenOptions {
    /** Values in the published catalog. */
    published?: unknown[];
    kv?: FakeKv;
    routes?: Record<string, unknown>;
}

/** Opens the extension at `search` (e.g. "?view=admin") and waits until something is shown. */
async function open(search = '', { published = [service()], kv = fakeKv(KEY), routes }: OpenOptions = {}) {
    for (const value of published) kv.seed('catalog', value);
    backend.kv = kv;
    backend.api = fakeCtApi({ '/whoami': { id: 5 }, '/permissions/global': LISTENER, ...routes });
    window.history.replaceState(null, '', `/ccm/${KEY}/${search}`);
    const app = document.createElement('div');
    app.id = 'app';
    document.body.replaceChildren(app);
    await import('./main');
    await vi.waitFor(() => {
        if (!app.hasChildNodes() && !mountAdmin.mock.calls.length && !mountEditor.mock.calls.length) {
            throw new Error('nothing shown yet');
        }
    });
    await flush();
    return app;
}

const message = (app: HTMLElement) => app.querySelector('.error-message')?.textContent;
const listedTitles = (app: HTMLElement) =>
    [...app.querySelectorAll('#song-list .song-title')].map((title) => title.textContent);
const adminLink = (app: HTMLElement) => app.querySelector<HTMLAnchorElement>('#admin-link')!;

// The jukebox registers window listeners that are never removed; drop them after each test.
let addListener: MockInstance<typeof window.addEventListener>;

beforeEach(() => {
    // main.ts starts when it is imported, so every test needs a fresh copy.
    vi.resetModules();
    vi.stubEnv('VITE_KEY', KEY);
    vi.stubEnv('VITE_LANGUAGE', 'de');
    localStorage.clear();
    mountAdmin.mockReset();
    mountEditor.mockReset();
    addListener = vi.spyOn(window, 'addEventListener');
});

afterEach(() => {
    for (const [type, listener, options] of addListener.mock.calls) {
        if (listener) window.removeEventListener(type, listener, options);
    }
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    document.body.replaceChildren();
});

describe('start: login', () => {
    /**
     * Claim: Someone who is not logged in is asked to log in, on the jukebox, the Verwaltung and the editor, and nothing of the extension is read or opened.
     * Checks: ChurchTools' anonymous person (id -1) on the jukebox, the Verwaltung and the editor: the message, no request to the store, and no page opened.
     */
    it.each(['', '?view=admin', '?view=editor&event=2064'])(
        'asks an anonymous visitor to log in (%s)',
        async (search) => {
            const app = await open(search, { routes: { '/whoami': { id: -1 } } });

            expect(message(app)).toMatch(/^Bitte in ChurchTools anmelden, um „.+“ zu nutzen\.$/);
            expect(backend.kv.calls).toEqual([]);
            expect(app.querySelector('#song-list')).toBeNull();
            expect(mountAdmin).not.toHaveBeenCalled();
            expect(mountEditor).not.toHaveBeenCalled();
        },
    );
});

describe('start: the jukebox for listeners', () => {
    /**
     * Claim: Listeners only get segments they can play.
     * Checks: of four published songs, the list has only the one with a recording and time marks; the unmarked one, one with a reversed mark and one of a service without a recording are missing.
     */
    it('lists only playable songs', async () => {
        const app = await open('', {
            published: [
                service({
                    segments: [
                        segment(1, 'Ich folge dir'),
                        segment(2, 'Ohne Zeitmarke', { timing: null }),
                        segment(3, 'Verdrehte Marke', { timing: { startSec: 200, endSec: 10, gainDb: 0 } }),
                    ],
                }),
                service({ eventId: 2, youtubeVideoId: null, segments: [segment(4, 'Ohne Aufnahme')] }),
            ],
        });

        expect(listedTitles(app)).toEqual(['Ich folge dir']);
    });

    /**
     * Claim: Only the published modes are offered, starting with the published start mode; without published modes it is songs only.
     * Checks: a song and a sermon published: the list and the hidden switch without a site value, and with both modes and start sermons the switch's links and the sermon in the list.
     */
    it('offers the published modes', async () => {
        const both = service({
            segments: [segment(1, 'Ich folge dir'), segment(2, 'Hoffnung', { kind: 'sermon' })],
        });
        const songsOnly = await open('', { published: [both] });
        expect(listedTitles(songsOnly)).toEqual(['Ich folge dir']);
        expect(songsOnly.querySelector<HTMLElement>('#mode-switch')!.hidden).toBe(true);

        vi.resetModules();
        const site = { type: 'site', version: 1, focus: 'sermons', modes: ['songs', 'sermons'] };
        const withModes = await open('', { published: [both, site] });
        expect([...withModes.querySelectorAll('#mode-switch a')].map((link) => link.textContent)).toEqual([
            'Lieder',
            'Predigten',
        ]);
        expect(listedTitles(withModes)).toEqual(['Hoffnung']);
    });

    /**
     * Claim: The "Verwaltung" link is there for people who may read Ablaufpläne, and only for them; if the rights can't be read, there is no link but the jukebox still works.
     * Checks: the link's hidden state and target for "view agenda" with an entry, empty, missing, and for a 403 on the permissions; the song list in every case.
     */
    it.each([
        ['with the right to read Ablaufpläne', MAY_BUILD, true],
        ['with an empty right', LISTENER, false],
        ['without the churchservice module', {}, false],
        [
            'when the rights cannot be read',
            () => {
                throw httpError(403);
            },
            false,
        ],
    ])('Verwaltung link %s', async (_case, permissions, shown) => {
        const app = await open('', { routes: { '/permissions/global': permissions } });

        expect(listedTitles(app)).toEqual(['Ich folge dir']);
        expect(adminLink(app).hidden).toBe(!shown);
        expect(adminLink(app).getAttribute('href')).toBe(shown ? `/ccm/${KEY}/?view=admin` : null);
    });

    /**
     * Claim: With nothing published, listeners read that nothing is there yet, and people who can publish read what to do and get a link to the Verwaltung.
     * Checks: the empty card's text and link for both.
     */
    it('explains an empty catalog', async () => {
        const listener = await open('', { published: [] });
        const card = () => document.querySelector<HTMLElement>('.empty-catalog')!;
        expect(listener.contains(card())).toBe(true);
        expect(card().textContent).toContain('Hier erscheinen die Lieder, sobald');
        expect(card().querySelector('a')).toBeNull();

        vi.resetModules();
        await open('', { published: [], routes: { '/permissions/global': MAY_BUILD } });
        expect(card().textContent).toContain('in der Verwaltung den Katalog veröffentlichen');
        expect(card().querySelector('a')?.getAttribute('href')).toBe(`/ccm/${KEY}/?view=admin`);
    });
});

describe('start: Verwaltung and editor', () => {
    /**
     * Claim: ?view=admin opens the Verwaltung for the logged-in person, with links to the jukebox, the diagnostics and the editor of a service.
     * Checks: the options mountAdmin gets: person id, extension key and the three links.
     */
    it('opens the Verwaltung', async () => {
        await open('?view=admin');

        expect(mountAdmin).toHaveBeenCalledTimes(1);
        const options = mountAdmin.mock.calls[0][1];
        expect(options).toMatchObject({
            personId: 5,
            extensionKey: KEY,
            jukeboxHref: `/ccm/${KEY}/`,
            diagnoseHref: `/ccm/${KEY}/?view=diagnose`,
        });
        expect(options.editorHref(2064)).toBe(`/ccm/${KEY}/?view=editor&event=2064`);
        expect(mountEditor).not.toHaveBeenCalled();
    });

    /**
     * Claim: ?view=editor opens the editor for the service in the link, with ways back that drop the service.
     * Checks: the options mountEditor gets: event id 2064, extension key and both links.
     */
    it('opens the editor for the service in the link', async () => {
        await open('?view=editor&event=2064');

        expect(mountEditor).toHaveBeenCalledTimes(1);
        expect(mountEditor.mock.calls[0][1]).toMatchObject({
            eventId: 2064,
            extensionKey: KEY,
            adminHref: `/ccm/${KEY}/?view=admin`,
            jukeboxHref: `/ccm/${KEY}/`,
        });
        expect(mountAdmin).not.toHaveBeenCalled();
    });

    /**
     * Claim: An editor link without a usable service opens no editor and says where to go.
     * Checks: the message and that mountEditor isn't called, for no event, text, 0, a negative and a broken number.
     */
    it.each(['', '&event=abc', '&event=0', '&event=-3', '&event=1.5'])(
        'refuses an editor link without a service (%s)',
        async (event) => {
            const app = await open(`?view=editor${event}`);

            expect(message(app)).toBe('Kein Gottesdienst gewählt. Bitte aus der Verwaltung heraus öffnen.');
            expect(mountEditor).not.toHaveBeenCalled();
        },
    );
});

describe('start: errors', () => {
    beforeEach(() => {
        // main.ts also logs the error for the browser console.
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    /**
     * Claim: If the extension isn't installed under its key, the page says so.
     * Checks: the message with a store that only knows another key.
     */
    it('explains a missing extension', async () => {
        const app = await open('', { kv: fakeKv('something-else') });

        expect(message(app)).toBe(
            `Die Erweiterung „${KEY}“ ist in ChurchTools nicht installiert. ` +
                'Bitte die Erweiterung in ChurchTools installieren oder den Schlüssel prüfen.',
        );
    });

    /**
     * Claim: Missing rights to the extension's data are named as such; any other failure shows its error.
     * Checks: the messages when the store answers 403 and 500.
     */
    it.each([
        [403, 'Keine Berechtigung für die Daten der Erweiterung. Bitte die Rechte der Erweiterung prüfen.'],
        [500, 'Die Seite konnte nicht geladen werden: HTTP 500'],
    ])('explains HTTP %i', async (status, expected) => {
        const kv = fakeKv(KEY);
        kv.client.get = async () => {
            throw httpError(status);
        };
        const app = await open('', { kv });

        expect(message(app)).toBe(expected);
    });
});
