// @vitest-environment jsdom
/**
 * Page tests for the listener page (mountJukebox). The YouTube player is replaced by a
 * recording fake (youtube.com is unreachable in tests); everything else is the real page code
 * rendering into jsdom.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from './data/types';
import type { PlayerProgress } from './player/youtube';

const { FakeController, instances } = vi.hoisted(() => {
    class FakeController {
        /** Every call except setSong, as "name" or "name:arg". */
        calls: string[] = [];
        /** setSong calls: which song (agendaItemId) and whether it should start playing. */
        songs: Array<{ id: number | null; play: boolean }> = [];
        duration = 0;
        readonly container: HTMLElement;
        readonly onEnded: () => void;
        readonly onDuration: (duration: number) => void;
        readonly onError: (message: string) => void;
        readonly onProgress: (progress: PlayerProgress) => void;
        constructor(
            container: HTMLElement,
            onEnded: () => void,
            onDuration: (duration: number) => void,
            onError: (message: string) => void,
            onProgress: (progress: PlayerProgress) => void,
        ) {
            this.container = container;
            this.onEnded = onEnded;
            this.onDuration = onDuration;
            this.onError = onError;
            this.onProgress = onProgress;
            instances.push(this);
        }
        setSong(song: Song | null, autoplay = false): void {
            this.songs.push({ id: song?.agendaItemId ?? null, play: autoplay });
        }
        play(): void {
            this.calls.push('play');
        }
        pause(): void {
            this.calls.push('pause');
        }
        seekTo(seconds: number): void {
            this.calls.push(`seekTo:${seconds}`);
        }
        toggleMute(): void {
            this.calls.push('toggleMute');
        }
        setVolume(volume: number): void {
            this.calls.push(`setVolume:${volume}`);
        }
        destroy(): void {
            this.calls.push('destroy');
        }
    }
    const instances: FakeController[] = [];
    return { FakeController, instances };
});

vi.mock('./player/youtube', () => ({ YouTubeController: FakeController }));

import { jukeboxMode } from '../modes';
import { mountJukebox, type JukeboxOptions } from './app';

function song(partial: Partial<Song> & Pick<Song, 'agendaItemId' | 'title'>): Song {
    return {
        ccli: null,
        date: '2026-11-15',
        eventId: 1,
        team: ['Anna', 'Ben'],
        position: 1,
        youtubeVideoId: 'vidA',
        startSec: 0,
        endSec: 100,
        gainDb: 0,
        ...partial,
    };
}

/** Two services; "Way Maker" was sung in both, one song of service A has no timing yet. */
const SONGS: Song[] = [
    song({ agendaItemId: 101, title: 'Way Maker', position: 1, startSec: 60, endSec: 300 }),
    song({ agendaItemId: 102, title: 'FJ1, 039 - Du bist heilig', position: 2, startSec: 400, endSec: 650 }),
    song({ agendaItemId: 103, title: 'Ohne Zeitmarke', position: 3, startSec: null, endSec: null }),
    song({
        agendaItemId: 201,
        title: 'Way Maker',
        date: '2026-11-22',
        eventId: 2,
        team: ['Clara'],
        youtubeVideoId: 'vidB',
        position: 1,
        startSec: 30,
        endSec: 280,
    }),
    song({
        agendaItemId: 202,
        title: 'Großer Gott',
        date: '2026-11-22',
        eventId: 2,
        team: ['Clara'],
        youtubeVideoId: 'vidB',
        position: 2,
        startSec: 300,
        endSec: 500,
    }),
];

const progress = (time: number, playing: boolean): PlayerProgress => ({ time, playing, muted: false, volume: 100 });

// The page registers window listeners (keys, popstate) on every mount; remove them after each
// test so earlier mounts cannot react to later events.
const added: Array<[string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]> = [];
const originalAdd = window.addEventListener.bind(window);

beforeEach(() => {
    instances.length = 0;
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    window.history.replaceState(null, '', '/');
    // jsdom has no scrollIntoView; the page calls it after choosing a song in the list.
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(window, 'addEventListener').mockImplementation(((
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
    ) => {
        added.push([type, listener, options]);
        originalAdd(type, listener, options);
    }) as typeof window.addEventListener);
});

afterEach(() => {
    for (const [type, listener, options] of added) window.removeEventListener(type, listener, options);
    added.length = 0;
    vi.restoreAllMocks();
});

function mount(options: Partial<JukeboxOptions> = {}) {
    const app = document.createElement('div');
    document.body.replaceChildren(app);
    mountJukebox(app, { songs: SONGS, homeHref: '/home', emptyMessage: 'Noch nichts veröffentlicht.', ...options });
    return { app, player: instances[instances.length - 1] };
}

const q = <T extends HTMLElement = HTMLElement>(app: HTMLElement, selector: string): T => {
    const element = app.querySelector<T>(selector);
    if (!element) throw new Error(`missing ${selector}`);
    return element;
};
const rowTitles = (app: HTMLElement) =>
    [...app.querySelectorAll('#song-list .song-row .song-title')].map((e) => e.textContent);
/** Row buttons are named by their visible text; find them by their title. */
const rowButton = (app: HTMLElement, rawTitle: string, index = 0) =>
    [...app.querySelectorAll<HTMLButtonElement>('#song-list button.song-main')].filter(
        (button) => button.querySelector('.song-title')?.textContent === rawTitle,
    )[index];
const playButton = (app: HTMLElement, rawTitle: string, index = 0) => {
    const button = rowButton(app, rawTitle, index);
    return button && !button.disabled ? button : undefined!;
};
const currentTitle = (app: HTMLElement) => q(app, '#current-title').textContent;
const lastSong = (player: InstanceType<typeof FakeController>) => player.songs[player.songs.length - 1];
const key = (k: string, target: EventTarget = window) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
function typeSearch(app: HTMLElement, text: string): void {
    const input = q<HTMLInputElement>(app, '#song-search');
    input.value = text;
    input.dispatchEvent(new Event('input'));
}
function choose(app: HTMLElement, selector: string, value: string): void {
    const select = q<HTMLSelectElement>(app, selector);
    select.value = value;
    select.dispatchEvent(new Event('change'));
}

describe('mountJukebox: rendering', () => {
    /**
     * Claim: Every given song appears in the list, grouped under one header per service, and the
     * result counter shows how many songs are listed.
     * Checks: titles of all .song-row entries (exactly as stored), the
     * number of .song-group headers and their date/team text, and #result-count.
     */
    it('lists all songs grouped by service with a result count', () => {
        const { app } = mount();
        expect(rowTitles(app)).toEqual([
            'Way Maker',
            'FJ1, 039 - Du bist heilig',
            'Ohne Zeitmarke',
            'Way Maker',
            'Großer Gott',
        ]);
        const headers = [...app.querySelectorAll('#song-list .song-group')].map((e) => e.textContent);
        expect(headers).toEqual(['15. November 2026Anna, Ben', '22. November 2026Clara']);
        expect(q(app, '#result-count').textContent).toBe('5');
        expect(q(app, '#list-heading').textContent).toBe('Alle Lieder');
    });

    /**
     * Claim: A song without a time mark is shown but cannot be played.
     * Checks: its row button is disabled, has no aria-label (the visible text names it) and shows
     * "Keine Zeitmarke" instead of a duration; a timed song shows its duration and a screen-reader
     * "abspielen" instead.
     */
    it('shows untimed songs as not playable', () => {
        const { app } = mount();
        const untimed = rowButton(app, 'Ohne Zeitmarke');
        expect(untimed.disabled).toBe(true);
        expect(untimed.hasAttribute('aria-label')).toBe(false);
        expect(playButton(app, 'Way Maker').querySelector('.sr-only')?.textContent).toBe(' – abspielen');
        expect(untimed.querySelector('.no-timing')?.textContent).toBe('Keine Zeitmarke');
        expect(playButton(app, 'Way Maker').querySelector('.song-duration')?.textContent).toBe('04:00');
    });

    /**
     * Claim: With no songs the page shows the configured empty message instead of the player,
     * and without adminHref it offers no admin link.
     * Checks: .empty-catalog heading and paragraph text, absence of #player, of a "Zur
     * Verwaltung" link, and that no player was created.
     */
    it('shows the empty message when there are no songs', () => {
        const { app } = mount({ songs: [] });
        const card = q(app, '.empty-catalog');
        expect(card.querySelector('h2')?.textContent).toBe('Noch keine Lieder');
        expect(card.querySelector('p')?.textContent).toBe('Noch nichts veröffentlicht.');
        expect(card.querySelector('a')).toBeNull();
        expect(app.querySelector('#player')).toBeNull();
        expect(instances).toHaveLength(0);
    });

    /**
     * Claim: In the empty state, people allowed to build the catalog get a link to the admin view.
     * Checks: the empty card contains an "Zur Verwaltung" link whose href is adminHref.
     */
    it('offers the admin link in the empty state when adminHref is set', () => {
        const { app } = mount({ songs: [], adminHref: '/admin' });
        const link = q<HTMLAnchorElement>(app, '.empty-catalog a');
        expect(link.textContent).toBe('Zur Verwaltung');
        expect(link.getAttribute('href')).toBe('/admin');
    });

    /**
     * Claim: The header's "Verwaltung" link is hidden without adminHref and visible with it.
     * Checks: #admin-link hidden flag and href in two mounts.
     */
    it('shows the header admin link only when adminHref is set', () => {
        const without = mount().app;
        expect(q<HTMLAnchorElement>(without, '#admin-link').hidden).toBe(true);
        const withLink = mount({ adminHref: '/admin' }).app;
        expect(q<HTMLAnchorElement>(withLink, '#admin-link').hidden).toBe(false);
        expect(q<HTMLAnchorElement>(withLink, '#admin-link').getAttribute('href')).toBe('/admin');
    });

    /**
     * Claim: The brand in the header links to homeHref.
     * Checks: href attribute of .brand.
     */
    it('links the brand to homeHref', () => {
        const { app } = mount();
        expect(q(app, '.brand').getAttribute('href')).toBe('/home');
    });
});

describe('mountJukebox: initial selection and URL state', () => {
    /**
     * Claim: Without a song in the URL, the first song with time marks is selected (cued, not
     * playing) and written to the URL; a leading song without time marks is passed over.
     * Checks: with SONGS, the player's only setSong call (id 101, play false), #current-title,
     * the is-current row, and location.hash "#song=101"; in a second mount whose first song is
     * the untimed 103 (order 103, 101, 102), again setSong(101, false) and "#song=101".
     */
    it('selects the first song with time marks and writes it to the hash', () => {
        const { app, player } = mount();
        expect(player.songs).toEqual([{ id: 101, play: false }]);
        expect(currentTitle(app)).toBe('Way Maker');
        expect(q(app, '.song-row.is-current .song-title').textContent).toBe('Way Maker');
        expect(window.location.hash).toBe('#song=101');

        window.history.replaceState(null, '', '/');
        const untimedFirst = mount({ songs: [SONGS[2], SONGS[0], SONGS[1]] });
        expect(untimedFirst.player.songs).toEqual([{ id: 101, play: false }]);
        expect(currentTitle(untimedFirst.app)).toBe('Way Maker');
        expect(window.location.hash).toBe('#song=101');
    });

    /**
     * Claim: A song id in the URL hash is restored as the selected song on page load.
     * Checks: setSong called with 202, the title shown, and the hash kept.
     */
    it('restores the selected song from the hash', () => {
        window.history.replaceState(null, '', '/#song=202');
        const { app, player } = mount();
        expect(player.songs).toEqual([{ id: 202, play: false }]);
        expect(currentTitle(app)).toBe('Großer Gott');
        expect(window.location.hash).toBe('#song=202');
    });

    /**
     * Claim: An unknown song id in the hash falls back to the first song with time marks (passing
     * over a leading untimed song) and the URL is corrected.
     * Checks: with #song=999 and songs ordered 103 (untimed), 101, 102: setSong(101, false) and
     * location.hash "#song=101".
     */
    it('falls back to the first song with time marks for an unknown id', () => {
        window.history.replaceState(null, '', '/#song=999');
        const { player } = mount({ songs: [SONGS[2], SONGS[0], SONGS[1]] });
        expect(player.songs).toEqual([{ id: 101, play: false }]);
        expect(window.location.hash).toBe('#song=101');
    });

    /**
     * Claim: Filters and search text in the URL are restored on page load.
     * Checks: listed rows (only the 22 Nov service matching "gott"), the date dropdown value and
     * the search box value.
     */
    it('restores date filter and search query from the hash', () => {
        window.history.replaceState(null, '', '/#date=2026-11-22&q=gott');
        const { app } = mount();
        expect(rowTitles(app)).toEqual(['Großer Gott']);
        expect(q<HTMLSelectElement>(app, '#date-filter').value).toBe('2026-11-22');
        expect(q<HTMLInputElement>(app, '#song-search').value).toBe('gott');
    });

    /**
     * Claim: Browser back/forward (popstate) re-applies the song from the URL.
     * Checks: after changing the hash and dispatching popstate, the player got setSong(201,
     * cued), and the title/meta show the 22 Nov service.
     */
    it('follows the hash on popstate', () => {
        const { app, player } = mount();
        window.history.replaceState(null, '', '/#song=201');
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect(lastSong(player)).toEqual({ id: 201, play: false });
        expect(currentTitle(app)).toBe('Way Maker');
        expect(q(app, '#current-meta').textContent).toBe('Gottesdienst 22. November 2026 · Team: Clara');
    });
});

describe('mountJukebox: choosing and playing songs', () => {
    /**
     * Claim: Clicking a song in the list starts playing exactly that song and shows it as the
     * current song, with service date, team and tab title.
     * Checks: last setSong (102, play true), #current-title, #current-meta text, the
     * is-current row, document.title, and that the URL was pushed (history entry) with #song=102.
     */
    it('plays the clicked song and shows it as current', () => {
        const { app, player } = mount();
        const push = vi.spyOn(window.history, 'pushState');
        playButton(app, 'FJ1, 039 - Du bist heilig').click();
        expect(lastSong(player)).toEqual({ id: 102, play: true });
        expect(currentTitle(app)).toBe('FJ1, 039 - Du bist heilig');
        expect(q(app, '#current-meta').textContent).toBe('Gottesdienst 15. November 2026 · Team: Anna, Ben');
        expect(q(app, '.song-row.is-current .song-title').textContent).toBe('FJ1, 039 - Du bist heilig');
        expect(document.title).toContain('FJ1, 039 - Du bist heilig');
        expect(push).toHaveBeenCalledTimes(1);
        expect(window.location.hash).toBe('#song=102');
    });

    /**
     * Claim: "Next" moves to the next playable song (skipping untimed ones) and keeps it cued
     * while nothing is playing.
     * Checks: setSong ids/play flags after two clicks on #next-button (102 then 201, both
     * play false; 103 without timing is skipped) and the title shown.
     */
    it('next skips untimed songs and does not start playback when paused', () => {
        const { app, player } = mount();
        q(app, '#next-button').click();
        expect(lastSong(player)).toEqual({ id: 102, play: false });
        q(app, '#next-button').click();
        expect(lastSong(player)).toEqual({ id: 201, play: false });
        expect(currentTitle(app)).toBe('Way Maker');
        expect(q(app, '#current-meta').textContent).toContain('22. November 2026');
    });

    /**
     * Claim: While a song is playing, "next" starts the next song playing right away.
     * Checks: after a playing progress report, #next-button leads to setSong(102, true).
     */
    it('next keeps playing when a song is playing', () => {
        const { app, player } = mount();
        player.onProgress(progress(70, true));
        q(app, '#next-button').click();
        expect(lastSong(player)).toEqual({ id: 102, play: true });
    });

    /**
     * Claim: "Previous" on the first song wraps around to the last playable song.
     * Checks: setSong(202, false) after clicking #previous-button from song 101.
     */
    it('previous wraps to the last song', () => {
        const { app, player } = mount();
        q(app, '#previous-button').click();
        expect(lastSong(player)).toEqual({ id: 202, play: false });
        expect(currentTitle(app)).toBe('Großer Gott');
    });

    /**
     * Claim: "Next" and "previous" stay within the filtered list.
     * Checks: with the 22 Nov date filter, next from 201 goes to 202 and next again wraps to
     * 201; previous from 201 wraps to 202 (the last song of the filtered list, not the 15 Nov
     * songs before it in the full list).
     */
    it('next/previous respect the active filter', () => {
        window.history.replaceState(null, '', '/#song=201&date=2026-11-22');
        const { app, player } = mount();
        q(app, '#next-button').click();
        expect(lastSong(player).id).toBe(202);
        q(app, '#next-button').click();
        expect(lastSong(player).id).toBe(201);
        q(app, '#previous-button').click();
        expect(lastSong(player).id).toBe(202);
    });

    /**
     * Claim: The "up next" line names the song that will follow.
     * Checks: #up-next text after mount ("Als Nächstes: FJ1, 039 - Du bist heilig").
     */
    it('shows the next song', () => {
        const { app } = mount();
        expect(q(app, '#up-next').textContent).toBe('Als Nächstes: FJ1, 039 - Du bist heilig');
    });

    /**
     * Claim: The play button plays when paused and pauses while playing; progress reports
     * update the "now playing" label.
     * Checks: player calls after clicking #play-toggle in both states, and #now-label text.
     */
    it('play button toggles between play and pause', () => {
        const { app, player } = mount();
        player.onProgress(progress(60, false));
        q(app, '#play-toggle').click();
        expect(player.calls).toEqual(['play']);
        expect(q(app, '#now-label').textContent).toBe('Ausgewählt');
        player.onProgress(progress(61, true));
        expect(q(app, '#now-label').textContent).toBe('Jetzt läuft');
        q(app, '#play-toggle').click();
        expect(player.calls).toEqual(['play', 'pause']);
    });

    /**
     * Claim: The transport shows the position within the current song, not within the video.
     * Checks: after progress at video second 90 of song 101 (60–300), #song-time is "00:30" and
     * #song-length "04:00".
     */
    it('shows song-relative progress', () => {
        const { app, player } = mount();
        player.onProgress(progress(90, true));
        expect(q(app, '#song-time').textContent).toBe('00:30');
        expect(q(app, '#song-length').textContent).toBe('04:00');
    });

    /**
     * Claim: Volume slider, mute button and seek slider are passed to the player.
     * Checks: player calls setVolume:40, toggleMute and seekTo:120 after the matching DOM
     * events.
     */
    it('forwards volume, mute and seek to the player', () => {
        const { app, player } = mount();
        player.onProgress(progress(60, false)); // enables the controls
        const volume = q<HTMLInputElement>(app, '#volume-slider');
        volume.value = '40';
        volume.dispatchEvent(new Event('input'));
        q(app, '#mute-toggle').click();
        const seek = q<HTMLInputElement>(app, '#song-seek');
        seek.value = '120';
        seek.dispatchEvent(new Event('change'));
        expect(player.calls).toEqual(['setVolume:40', 'toggleMute', 'seekTo:120']);
    });

    /**
     * Claim: When a song ends and autoplay is off, playback stops there (no next song).
     * Checks: no further setSong call and the title unchanged after onEnded.
     */
    it('stops at the end of a song when autoplay is off', () => {
        const { app, player } = mount();
        player.onEnded();
        expect(player.songs).toHaveLength(1);
        expect(currentTitle(app)).toBe('Way Maker');
    });

    /**
     * Claim: With autoplay switched on, the next song starts automatically when one ends; the
     * choice is shown, announced in "up next" and remembered in localStorage.
     * Checks: #autoplay-button aria-pressed, #up-next prefix, localStorage "autoplay", and
     * setSong(102, true) after onEnded.
     */
    it('autoplay advances to the next song at the end and is remembered', () => {
        const { app, player } = mount();
        q(app, '#autoplay-button').click();
        expect(q(app, '#autoplay-button').getAttribute('aria-pressed')).toBe('true');
        expect(q(app, '#up-next').textContent).toBe('Danach automatisch: FJ1, 039 - Du bist heilig');
        expect(localStorage.getItem('autoplay')).toBe('true');
        player.onEnded();
        expect(lastSong(player)).toEqual({ id: 102, play: true });
    });

    /**
     * Claim: A stored autoplay choice is active again after reloading the page.
     * Checks: with localStorage autoplay=true before mount, the button is pressed and "next"
     * starts the next song playing even though nothing is playing.
     */
    it('restores autoplay from localStorage', () => {
        localStorage.setItem('autoplay', 'true');
        const { app, player } = mount();
        expect(q(app, '#autoplay-button').getAttribute('aria-pressed')).toBe('true');
        q(app, '#next-button').click();
        expect(lastSong(player)).toEqual({ id: 102, play: true });
    });

    /**
     * Claim: The shuffle button toggles shuffle mode and shows its state.
     * Checks: aria-pressed of #shuffle-button before and after clicks.
     */
    it('toggles shuffle', () => {
        const { app } = mount();
        const shuffle = q(app, '#shuffle-button');
        expect(shuffle.getAttribute('aria-pressed')).toBe('false');
        shuffle.click();
        expect(shuffle.getAttribute('aria-pressed')).toBe('true');
        shuffle.click();
        expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    });

    /**
     * Claim: Player errors are shown to the listener.
     * Checks: #player-message text after the player reports an error.
     */
    it('shows player errors', () => {
        const { app, player } = mount();
        player.onError('YouTube-Fehler 150. Bitte Video-ID prüfen.');
        expect(q(app, '#player-message').textContent).toBe('YouTube-Fehler 150. Bitte Video-ID prüfen.');
    });

    /**
     * Claim: Leaving the page releases the player.
     * Checks: player calls contain "destroy" after a beforeunload event.
     */
    it('destroys the player on beforeunload', () => {
        const { player } = mount();
        window.dispatchEvent(new Event('beforeunload'));
        expect(player.calls).toEqual(['destroy']);
    });
});

describe('mountJukebox: search and filters', () => {
    /**
     * Claim: Typing in the search box narrows the list to matching titles and stores the query
     * in the URL.
     * Checks: listed titles, #result-count, and q=heilig in location.hash.
     */
    it('search filters by title and updates the hash', () => {
        const { app } = mount();
        typeSearch(app, 'heilig');
        expect(rowTitles(app)).toEqual(['FJ1, 039 - Du bist heilig']);
        expect(q(app, '#result-count').textContent).toBe('1');
        expect(new URLSearchParams(window.location.hash.slice(1)).get('q')).toBe('heilig');
    });

    /**
     * Claim: Search also matches team names and ignores case, umlauts and ß.
     * Checks: "clara" lists both 22 Nov songs; "GROSSER" finds "Großer Gott"; "GRÖSSER" (umlaut
     * in the query) also finds "Großer Gott".
     */
    it('search matches team names and ignores case, umlauts and ß', () => {
        const { app } = mount();
        typeSearch(app, 'clara');
        expect(rowTitles(app)).toEqual(['Way Maker', 'Großer Gott']);
        typeSearch(app, 'GROSSER');
        expect(rowTitles(app)).toEqual(['Großer Gott']);
        typeSearch(app, 'GRÖSSER');
        expect(rowTitles(app)).toEqual(['Großer Gott']);
    });

    /**
     * Claim: A search without results says so and offers a reset that brings all songs back.
     * Checks: .empty-state text, then after clicking its reset button all 5 rows, an empty
     * search box and no q in the hash.
     */
    it('empty search result offers a reset', () => {
        const { app } = mount();
        typeSearch(app, 'zzz');
        expect(rowTitles(app)).toEqual([]);
        expect(q(app, '#song-list .empty-state p').textContent).toBe('Keine Lieder für diese Auswahl gefunden.');
        q(app, '#song-list .empty-state .filter-reset').click();
        expect(rowTitles(app)).toHaveLength(5);
        expect(q<HTMLInputElement>(app, '#song-search').value).toBe('');
        expect(window.location.hash).toBe('#song=101');
    });

    /**
     * Claim: The date dropdown offers each service date (newest first) and narrows the list to
     * that service.
     * Checks: option values of #date-filter, rows after choosing 2026-11-22, and date in hash.
     */
    it('date filter lists dates newest first and narrows the list', () => {
        const { app } = mount();
        const options = [...q<HTMLSelectElement>(app, '#date-filter').options].map((o) => o.value);
        expect(options).toEqual(['', '2026-11-22', '2026-11-15']);
        choose(app, '#date-filter', '2026-11-22');
        expect(rowTitles(app)).toEqual(['Way Maker', 'Großer Gott']);
        expect(new URLSearchParams(window.location.hash.slice(1)).get('date')).toBe('2026-11-22');
    });

    /**
     * Claim: The team dropdown narrows the list to services with that team member, and the
     * "Filter zurücksetzen" button clears it.
     * Checks: team options, rows after choosing "Anna", then all 5 rows and empty dropdown value
     * after clicking the reset button in #active-filters.
     */
    it('team filter narrows the list and reset clears it', () => {
        const { app } = mount();
        const options = [...q<HTMLSelectElement>(app, '#team-filter').options].map((o) => o.value);
        expect(options).toEqual(['', 'Anna', 'Ben', 'Clara']);
        choose(app, '#team-filter', 'Anna');
        expect(rowTitles(app)).toEqual(['Way Maker', 'FJ1, 039 - Du bist heilig', 'Ohne Zeitmarke']);
        q(app, '#active-filters .filter-reset').click();
        expect(rowTitles(app)).toHaveLength(5);
        expect(q<HTMLSelectElement>(app, '#team-filter').value).toBe('');
    });

    /**
     * Claim: Songs sung in several services show a version count; clicking it lists only that
     * song's versions (each with its date), and clicking again shows all songs.
     * Checks: "2×" chips exist only on the two Way Maker rows; after a click the rows, heading,
     * absence of group headers, per-row date meta and title in the hash; after a second click all
     * 5 rows and the default heading.
     */
    it('version chip toggles the list of all versions of a song', () => {
        const { app } = mount();
        const chips = [...app.querySelectorAll<HTMLButtonElement>('#song-list .song-versions')];
        expect(chips.map((c) => c.closest('.song-row')?.querySelector('.song-title')?.textContent)).toEqual([
            'Way Maker',
            'Way Maker',
        ]);
        expect(chips.map((c) => c.textContent)).toEqual(['2×', '2×']);
        chips[0].click();
        expect(rowTitles(app)).toEqual(['Way Maker', 'Way Maker']);
        expect(q(app, '#list-heading').textContent).toBe('Alle Versionen: Way Maker');
        expect(app.querySelector('#song-list .song-group')).toBeNull();
        const metas = [...app.querySelectorAll('#song-list .song-meta')].map((e) => e.textContent);
        expect(metas).toEqual(['15. November 2026 · Anna, Ben', '22. November 2026 · Clara']);
        expect(new URLSearchParams(window.location.hash.slice(1)).get('title')).toBe('Way Maker');
        q<HTMLButtonElement>(app, '#song-list .song-versions').click();
        expect(rowTitles(app)).toHaveLength(5);
        expect(q(app, '#list-heading').textContent).toBe('Alle Lieder');
    });

    /**
     * Claim: The "Lied: …" chip of an active versions filter removes that filter.
     * Checks: chip text, and all 5 rows plus no title in the hash after clicking it.
     */
    it('song chip removes the versions filter', () => {
        window.history.replaceState(null, '', '/#title=Way%20Maker');
        const { app } = mount();
        const chip = q(app, '#active-filters .filter-chip');
        expect(chip.textContent).toBe('Lied: Way Maker ×');
        expect(rowTitles(app)).toHaveLength(2);
        chip.click();
        expect(rowTitles(app)).toHaveLength(5);
        expect(new URLSearchParams(window.location.hash.slice(1)).has('title')).toBe(false);
    });
});

describe('mountJukebox: timeline', () => {
    /**
     * Claim: The timeline shows the timed songs of the current service video and where the
     * current one sits.
     * Checks: number of .timeline-segment buttons (untimed 103 excluded), #timeline-range text,
     * the is-current segment's label, and #video-duration derived from the last end mark.
     */
    it("renders the current service's songs as segments", () => {
        const { app } = mount();
        const segments = [...app.querySelectorAll<HTMLButtonElement>('#timeline .timeline-segment')];
        expect(segments.map((s) => s.getAttribute('aria-label'))).toEqual([
            'Way Maker · 01:00–05:00',
            'FJ1, 039 - Du bist heilig · 06:40–10:50',
        ]);
        expect(q(app, '#timeline-range').textContent).toBe('Lied 1 von 2 · 01:00–05:00');
        expect(q(app, '#timeline .is-current').getAttribute('aria-label')).toBe('Way Maker · 01:00–05:00');
        expect(q(app, '#video-duration').textContent).toBe('10:50');
    });

    /**
     * Claim: Clicking another song on the timeline selects it (cued while paused); clicking the
     * current one does nothing.
     * Checks: setSong calls after clicking the current segment (none) and the second segment
     * (102, play false) and the title shown.
     */
    it('selects a song by clicking its segment', () => {
        const { app, player } = mount();
        q(app, '#timeline .timeline-segment.is-current').click();
        expect(player.songs).toHaveLength(1);
        app.querySelectorAll<HTMLButtonElement>('#timeline .timeline-segment')[1].click();
        expect(lastSong(player)).toEqual({ id: 102, play: false });
        expect(currentTitle(app)).toBe('FJ1, 039 - Du bist heilig');
    });

    /**
     * Claim: Once the player knows the real video length, the timeline uses it.
     * Checks: #video-duration after the player reports a duration of 1200 s.
     */
    it("uses the player's video duration once known", () => {
        const { app, player } = mount();
        player.duration = 1200;
        player.onDuration(1200);
        expect(q(app, '#video-duration').textContent).toBe('20:00');
    });
});

describe('mountJukebox: keyboard shortcuts and theme', () => {
    /**
     * Claim: Space plays when paused and pauses when playing.
     * Checks: player calls after pressing space in both states.
     */
    it('space toggles play/pause', () => {
        const { player } = mount();
        key(' ');
        player.onProgress(progress(70, true));
        key(' ');
        expect(player.calls).toEqual(['play', 'pause']);
    });

    /**
     * Claim: Arrow keys seek 5 seconds back/forward from the current position.
     * Checks: seekTo arguments after progress at 100 s and ArrowRight / ArrowLeft.
     */
    it('arrow keys seek by 5 seconds', () => {
        const { player } = mount();
        player.onProgress(progress(100, true));
        key('ArrowRight');
        key('ArrowLeft');
        expect(player.calls).toEqual(['seekTo:105', 'seekTo:95']);
    });

    /**
     * Claim: N and P switch to the next / previous song, M toggles mute.
     * Checks: setSong ids after N (102) and P (101), and the toggleMute call after M.
     */
    it('N, P and M switch songs and mute', () => {
        const { player } = mount();
        key('n');
        expect(lastSong(player).id).toBe(102);
        key('p');
        expect(lastSong(player).id).toBe(101);
        key('m');
        expect(player.calls).toEqual(['toggleMute']);
    });

    /**
     * Claim: "/" focuses the search box, and letters typed into it do not trigger shortcuts.
     * Checks: document.activeElement after "/", and that "n" pressed in the search box causes no
     * new setSong call.
     */
    it('slash focuses search and typing there is not a shortcut', () => {
        const { app, player } = mount();
        const search = q<HTMLInputElement>(app, '#song-search');
        key('/');
        expect(document.activeElement).toBe(search);
        key('n', search);
        expect(player.songs).toHaveLength(1);
    });

    /**
     * Claim: The theme button applies the stored theme and cycles Hell -> Dunkel -> System,
     * saving each choice.
     * Checks: <html data-theme>, the button's aria-label and localStorage "theme" after each
     * click, starting from a stored "light".
     */
    it('theme toggle cycles and persists', () => {
        localStorage.setItem('theme', 'light');
        const { app } = mount();
        const button = q(app, '#theme-toggle');
        expect(document.documentElement.dataset.theme).toBe('light');
        expect(button.getAttribute('aria-label')).toBe('Darstellung: Hell');
        button.click();
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(button.getAttribute('aria-label')).toBe('Darstellung: Dunkel');
        expect(localStorage.getItem('theme')).toBe('dark');
        button.click();
        expect(document.documentElement.dataset.theme).toBeUndefined();
        expect(localStorage.getItem('theme')).toBe('system');
        expect(button.getAttribute('aria-label')).toBe('Darstellung: System');
    });
});

describe('mountJukebox: name and main focus', () => {
    /**
     * Claim: The header shows the extension's name as ChurchTools has it, also when that name
     * arrives after the page was drawn.
     * Checks: .brand text and aria-label after setAppName("Predigtarchiv").
     */
    it("shows the extension's name from ChurchTools in the header", async () => {
        const { setAppName } = await import('../utils/appName');
        const { app } = mount();
        setAppName('Predigtarchiv');
        expect(q(app, '.brand').textContent).toBe('Predigtarchiv');
        expect(q(app, '.brand').getAttribute('aria-label')).toBe('Predigtarchiv Startseite');
    });

    /**
     * Claim: With only the sermon mode the page speaks of sermons, not songs, and its people filter
     * is about the preacher; without any preacher there is no empty filter.
     * Checks: list heading, search placeholder, previous/next labels, timeline heading, the
     * filter label "Predigt von" and the meta line of the current sermon, empty list text after
     * a search without hits; in a second mount without preachers the team field is hidden.
     */
    it('words the page for sermons in the sermon mode', async () => {
        const sermons = [
            song({
                agendaItemId: 301,
                title: 'Predigt: Gnade',
                kind: 'sermon',
                team: ['Paul'],
                startSec: 900,
                endSec: 2700,
            }),
            song({
                agendaItemId: 302,
                title: 'Predigt: Hoffnung',
                kind: 'sermon',
                team: [],
                date: '2026-11-22',
                eventId: 2,
                startSec: 800,
                endSec: 2500,
            }),
        ];
        const { app } = mount({ songs: sermons, modes: [jukeboxMode('sermons')] });
        expect(q(app, '#list-heading').textContent).toBe('Alle Predigten');
        expect(q<HTMLInputElement>(app, '#song-search').placeholder).toBe('Predigt oder Name suchen');
        expect(q(app, '#previous-button').getAttribute('aria-label')).toBe('Vorherige Predigt');
        expect(q(app, '#next-button').getAttribute('aria-label')).toBe('Nächste Predigt');
        expect(q(app, '#timeline-heading').textContent).toBe('Predigt in diesem Gottesdienst');
        expect(q(app, '#timeline-range').textContent).toMatch(/^Predigt 1 von 1 · /);
        expect(q(app, '#team-field').hidden).toBe(false);
        expect(q(app, '#team-field .filter-label').textContent).toBe('Predigt von');
        choose(app, '#team-filter', 'Paul');
        expect(rowTitles(app)).toEqual(['Predigt: Gnade']);
        playButton(app, 'Predigt: Gnade').click();
        expect(q(app, '#current-meta').textContent).toBe('Gottesdienst 15. November 2026 · Predigt von: Paul');
        typeSearch(app, 'gibt es nicht');
        expect(q(app, '#song-list .empty-state').textContent).toContain('Keine Predigten für diese Auswahl gefunden.');
        window.history.replaceState(null, '', '/');
        const without = mount({
            songs: sermons.map((entry) => ({ ...entry, team: [] })),
            modes: [jukeboxMode('sermons')],
        }).app;
        expect(q(without, '#team-field').hidden).toBe(true);
    });

    /**
     * Claim: With only the sermon mode and nothing published, the empty card says so for sermons.
     * Checks: .empty-catalog heading.
     */
    it('shows the sermon empty state', () => {
        const { app } = mount({ songs: [], modes: [jukeboxMode('sermons')] });
        expect(q(app, '.empty-catalog h2').textContent).toBe('Noch keine Predigten');
    });
});

describe('mountJukebox: switching modes', () => {
    const SERMONS: Song[] = [
        song({ agendaItemId: 301, title: 'Gnade', kind: 'sermon', team: ['Paul'], startSec: 900, endSec: 2700 }),
        song({
            agendaItemId: 302,
            title: 'Hoffnung',
            kind: 'sermon',
            team: ['Ruth'],
            date: '2026-11-22',
            eventId: 2,
            youtubeVideoId: 'vidB',
            startSec: 800,
            endSec: 2500,
        }),
    ];
    const BOTH = { songs: [...SONGS, ...SERMONS], modes: [jukeboxMode('songs'), jukeboxMode('sermons')] };
    const link = (app: HTMLElement, id: string) => q<HTMLAnchorElement>(app, `.mode-link[data-mode="${id}"]`);
    const current = (app: HTMLElement) => q(app, '.mode-link[aria-current="true"]').dataset.mode;
    const hash = () => Object.fromEntries(new URLSearchParams(window.location.hash.slice(1)));

    /**
     * Claim: With one mode the page has no switch, and its links carry no mode, as before modes.
     * Checks: #mode-switch is hidden and empty, and the hash holds only the song; with only the
     * songs enabled the sermons in the data are not listed.
     */
    it('shows no switch with a single mode', () => {
        const { app } = mount({ songs: BOTH.songs });
        expect(q(app, '#mode-switch').hidden).toBe(true);
        expect(app.querySelectorAll('.mode-link')).toHaveLength(0);
        expect(hash()).toEqual({ song: '101' });
        expect(rowTitles(app)).not.toContain('Gnade');
    });

    /**
     * Claim: With two modes, the switch changes list, wording and URL, and selects the sermon of
     * the service the current song is from, without playing it; filters are cleared.
     * Checks: titles, search placeholder, current link, hash, search text and the player's last
     * setSong after playing a song of service 2 (reported as playing) with search, date and team
     * filters active and clicking "Predigten".
     */
    it('switches to the sermon of the same service', () => {
        const { app, player } = mount(BOTH);
        expect(current(app)).toBe('songs');
        typeSearch(app, 'großer');
        choose(app, '#date-filter', '2026-11-22');
        choose(app, '#team-filter', 'Clara');
        playButton(app, 'Großer Gott').click();
        player.onProgress(progress(310, true));
        link(app, 'sermons').click();
        expect(current(app)).toBe('sermons');
        expect(app.querySelectorAll('.mode-link[aria-current]')).toHaveLength(1);
        expect(rowTitles(app)).toEqual(['Gnade', 'Hoffnung']);
        expect(currentTitle(app)).toBe('Hoffnung');
        expect(q<HTMLInputElement>(app, '#song-search').placeholder).toBe('Predigt oder Name suchen');
        expect(q<HTMLInputElement>(app, '#song-search').value).toBe('');
        expect(q(app, '#next-button').getAttribute('aria-label')).toBe('Nächste Predigt');
        expect(hash()).toEqual({ mode: 'sermons', song: '302' });
        expect(player.songs.at(-1)).toEqual({ id: 302, play: false });
    });

    /**
     * Claim: After a switch the rebuilt controls work on the new mode, and autoplay stays on.
     * Checks: autoplay button state, "Danach automatisch", and the song the player gets from the
     * next button and at the end of the segment; the people filter is the preachers' and filters.
     */
    it('keeps the controls working after a switch', () => {
        const { app, player } = mount(BOTH);
        q(app, '#autoplay-button').click();
        link(app, 'sermons').click();
        expect(q(app, '#autoplay-button').getAttribute('aria-pressed')).toBe('true');
        expect(q(app, '#up-next').textContent).toBe('Danach automatisch: Hoffnung');
        q(app, '#next-button').click();
        expect(player.songs.at(-1)).toEqual({ id: 302, play: true });
        player.onEnded();
        expect(player.songs.at(-1)).toEqual({ id: 301, play: true });
        expect(q(app, '#team-field .filter-label').textContent).toBe('Predigt von');
        choose(app, '#team-filter', 'Ruth');
        expect(rowTitles(app)).toEqual(['Hoffnung']);
    });

    /**
     * Claim: A link can open a mode directly, with or without a song.
     * Checks: current mode and title after mounting with #mode=sermons and with a song, and the
     * href of the switch's own links.
     */
    it('opens the mode in the link', () => {
        window.history.replaceState(null, '', '/#mode=sermons');
        const first = mount(BOTH).app;
        expect(current(first)).toBe('sermons');
        expect(currentTitle(first)).toBe('Gnade');
        expect(link(first, 'songs').getAttribute('href')).toBe('#mode=songs');
        window.history.replaceState(null, '', '/#mode=sermons&song=302');
        expect(currentTitle(mount(BOTH).app)).toBe('Hoffnung');
    });

    /**
     * Claim: Links from before there were modes open the linked segment in its mode, and a link to
     * a mode that is not offered opens the start mode without that link's filters.
     * Checks: mode and title for "#song=302"; mode and row count for "#mode=readings&team=Nobody".
     */
    it('handles links without a usable mode', () => {
        window.history.replaceState(null, '', '/#song=302');
        const old = mount(BOTH).app;
        expect(current(old)).toBe('sermons');
        expect(currentTitle(old)).toBe('Hoffnung');
        window.history.replaceState(null, '', '/#mode=readings&team=Nobody');
        const unknown = mount(BOTH).app;
        expect(current(unknown)).toBe('songs');
        expect(rowTitles(unknown)).toHaveLength(SONGS.length);
    });

    /**
     * Claim: The browser's back button returns to the previous mode and song.
     * Checks: a switch adds a history entry; after the earlier hash is restored and popstate
     * fires, mode, title and list are those of the songs again.
     */
    it('goes back to the previous mode', () => {
        const { app } = mount(BOTH);
        playButton(app, 'Großer Gott').click();
        const before = window.location.hash;
        const entries = window.history.length;
        link(app, 'sermons').click();
        expect(window.history.length).toBe(entries + 1);
        window.history.replaceState(null, '', `/${before}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect(current(app)).toBe('songs');
        expect(currentTitle(app)).toBe('Großer Gott');
        expect(rowTitles(app)).toHaveLength(SONGS.length);
    });

    /**
     * Claim: Without a link the page opens in the start mode; a mode with nothing to play is not
     * offered, and the page then opens in the one that has something.
     * Checks: current mode with startMode "sermons"; with no sermons at all, no switch and songs.
     */
    it('starts with the start mode, unless it is empty', () => {
        expect(current(mount({ ...BOTH, startMode: 'sermons' }).app)).toBe('sermons');
        window.history.replaceState(null, '', '/');
        const { app } = mount({ ...BOTH, songs: SONGS, startMode: 'sermons' });
        expect(q(app, '#mode-switch').hidden).toBe(true);
        expect(q(app, '#list-heading').textContent).toBe('Alle Lieder');
    });

    /**
     * Claim: A click with Ctrl, Cmd, Shift or Alt is left to the browser (new tab), not a switch.
     * Checks: the click is not prevented and the mode stays.
     */
    it('leaves modified clicks to the browser', () => {
        const { app } = mount(BOTH);
        for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
            const click = new MouseEvent('click', { bubbles: true, cancelable: true, [key]: true });
            expect(link(app, 'sermons').dispatchEvent(click)).toBe(true);
            expect(current(app)).toBe('songs');
        }
    });
});

describe('mountJukebox: English', () => {
    /**
     * Claim: With English chosen at start, the listener page is in English.
     * Checks: list heading, search placeholder, previous button label and the date format.
     */
    it('renders in English', async () => {
        const { setLanguage } = await import('../i18n/i18n');
        setLanguage('en');
        try {
            const { app } = mount({ modes: [jukeboxMode('songs')] });
            expect(q(app, '#list-heading').textContent).toBe('All Songs');
            expect(q<HTMLInputElement>(app, '#song-search').placeholder).toBe('Search song or team');
            expect(q(app, '#previous-button').getAttribute('aria-label')).toBe('Previous song');
            expect(q(app, '#current-meta').textContent).toContain('Service 15 November 2026');
        } finally {
            setLanguage('de');
        }
    });
});
