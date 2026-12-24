// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '../data/types';
import { countVersions, renderSongList, type SongListState } from './songList';

function song(partial: Partial<Song> & Pick<Song, 'agendaItemId' | 'title'>): Song {
    return {
        ccli: null,
        date: '2026-11-15',
        eventId: 1,
        team: ['Anna'],
        position: 1,
        youtubeVideoId: 'vid',
        startSec: 0,
        endSec: 100,
        gainDb: 0,
        ...partial,
    };
}

const A1 = song({ agendaItemId: 1, title: 'Way Maker', startSec: 10, endSec: 250 });
const A2 = song({
    agendaItemId: 2,
    title: 'FJ5, 126 - Ich folge dir',
    team: ['Anna', 'Gast'],
    startSec: 300,
    endSec: 400,
});
const B1 = song({ agendaItemId: 3, title: 'way maker', date: '2026-11-22', eventId: 2, team: [] });

function state(partial: Partial<SongListState> = {}): SongListState {
    const songs = partial.songs ?? [A1, A2, B1];
    return {
        songs,
        currentId: null,
        titleFilter: null,
        hasFilters: false,
        versionCounts: countVersions([A1, A2, B1]),
        ...partial,
    };
}

let list: HTMLUListElement;
beforeEach(() => {
    list = document.createElement('ul');
    document.body.replaceChildren(list);
});
const handlers = () => ({ onPlay: vi.fn(), onToggleVersions: vi.fn(), onReset: vi.fn() });

describe('countVersions', () => {
    /**
     * Claim: Titles that differ only in case, accents or ß count as the same song.
     * Checks: the map entries for "way maker" (2) and "großer gott"/"Grosser Gott" (2, key "grosser gott").
     */
    it('counts normalized titles together', () => {
        const counts = countVersions([
            A1,
            B1,
            song({ agendaItemId: 4, title: 'Großer Gott' }),
            song({ agendaItemId: 5, title: 'Grosser Gott ' }),
            song({ agendaItemId: 6, title: 'Allein' }),
        ]);
        expect([...counts.entries()]).toEqual([
            ['way maker', 2],
            ['grosser gott', 2],
            ['allein', 1],
        ]);
    });
});

describe('renderSongList', () => {
    /**
     * Claim: Rows are grouped by service with one header (date, team) per service, and a row only
     * repeats the team when it differs from the service's team.
     * Checks: sequence of li classes, header texts, and each row's .song-meta (the
     * differing team for A2, none for A1).
     */
    it('groups rows by service and only repeats a differing team', () => {
        renderSongList(list, state(), handlers());
        expect([...list.children].map((li) => li.className)).toEqual([
            'song-group',
            'song-row',
            'song-row',
            'song-group',
            'song-row',
        ]);
        expect([...list.querySelectorAll('.song-group')].map((h) => h.textContent)).toEqual([
            '15. November 2026Anna',
            '22. November 2026',
        ]);
        const rows = [...list.querySelectorAll('.song-row')];
        expect(rows[0].querySelector('.song-meta')).toBeNull();
        expect(rows[1].querySelector('.song-title')?.textContent).toBe('FJ5, 126 - Ich folge dir');
        expect(rows[1].querySelector('.song-meta')?.textContent).toBe('Anna, Gast');
        expect(list.classList.contains('is-grouped')).toBe(true);
    });

    /**
     * Claim: With a title filter active the list is not grouped and every row shows its own date
     * and team.
     * Checks: no .song-group, no is-grouped class, row meta texts.
     */
    it('shows dates per row when filtering by title', () => {
        renderSongList(list, state({ songs: [A1, B1], titleFilter: 'Way Maker' }), handlers());
        expect(list.querySelector('.song-group')).toBeNull();
        expect(list.classList.contains('is-grouped')).toBe(false);
        expect([...list.querySelectorAll('.song-meta')].map((m) => m.textContent)).toEqual([
            '15. November 2026 · Anna',
            '22. November 2026',
        ]);
    });

    /**
     * Claim: Clicking a playable row asks to play that song; the row shows the song's length and
     * the current song is marked.
     * Checks: onPlay called with A2, .song-duration "01:40", is-current class and aria-current on A2.
     */
    it('plays a clicked row and marks the current song', () => {
        const h = handlers();
        renderSongList(list, state({ currentId: 2 }), h);
        const button = list.querySelector<HTMLButtonElement>('[data-focus-key="play-2"]')!;
        button.click();
        expect(h.onPlay).toHaveBeenCalledExactlyOnceWith(A2);
        expect(button.querySelector('.song-duration')?.textContent).toBe('01:40');
        expect(button.getAttribute('aria-current')).toBe('true');
        expect(button.closest('li')?.classList.contains('is-current')).toBe(true);
        expect(list.querySelectorAll('.is-current')).toHaveLength(1);
    });

    /**
     * Claim: A song without valid marks (end not after start) cannot be played.
     * Checks: button disabled, is-unavailable class, "Keine Zeitmarke" text, and onPlay not called on click.
     */
    it('disables songs without valid marks', () => {
        const broken = song({ agendaItemId: 9, title: 'Kaputt', startSec: 50, endSec: 50 });
        const h = handlers();
        renderSongList(list, state({ songs: [broken] }), h);
        const button = list.querySelector<HTMLButtonElement>('.song-main')!;
        expect(button.disabled).toBe(true);
        expect(button.closest('li')?.classList.contains('is-unavailable')).toBe(true);
        expect(button.querySelector('.no-timing')?.textContent).toBe('Keine Zeitmarke');
        button.click();
        expect(h.onPlay).not.toHaveBeenCalled();
    });

    /**
     * Claim: The versions chip appears only for songs with more than one version, shows the count
     * and toggles the versions filter for that song.
     * Checks: chips only on A1 and B1 with text "2×", aria-pressed false, onToggleVersions(A1) on click,
     * and aria-pressed true when that title filter is active.
     */
    it('shows a versions chip for repeated songs', () => {
        const h = handlers();
        renderSongList(list, state(), h);
        const chips = [...list.querySelectorAll<HTMLButtonElement>('.song-versions')];
        expect(chips.map((c) => c.dataset.focusKey)).toEqual(['versions-1', 'versions-3']);
        expect(chips[0].textContent).toBe('2×');
        expect(chips[0].getAttribute('aria-pressed')).toBe('false');
        chips[0].click();
        expect(h.onToggleVersions).toHaveBeenCalledExactlyOnceWith(A1);
        renderSongList(list, state({ songs: [A1], titleFilter: 'Way Maker' }), h);
        expect(list.querySelector('.song-versions')?.getAttribute('aria-pressed')).toBe('true');
    });

    /**
     * Claim: An empty result says so, and offers a reset button only when filters are active.
     * Checks: .empty-state text, absence of reset without filters, presence and onReset call with filters.
     */
    it('shows an empty state with reset only when filtered', () => {
        const h = handlers();
        renderSongList(list, state({ songs: [] }), h);
        expect(list.querySelector('.empty-state p')?.textContent).toBe('Keine Lieder für diese Auswahl gefunden.');
        expect(list.querySelector('.filter-reset')).toBeNull();
        renderSongList(list, state({ songs: [], hasFilters: true }), h);
        list.querySelector<HTMLButtonElement>('.filter-reset')!.click();
        expect(h.onReset).toHaveBeenCalledTimes(1);
    });

    /**
     * Claim: Re-rendering keeps keyboard focus on the same control.
     * Checks: after focusing the play button of song 2 and re-rendering, document.activeElement is
     * the new button with the same focus key (a different element instance).
     */
    it('restores focus after re-rendering', () => {
        renderSongList(list, state(), handlers());
        const before = list.querySelector<HTMLButtonElement>('[data-focus-key="play-2"]')!;
        before.focus();
        renderSongList(list, state(), handlers());
        const active = document.activeElement as HTMLElement;
        expect(active).not.toBe(before);
        expect(active.dataset.focusKey).toBe('play-2');
    });
});
