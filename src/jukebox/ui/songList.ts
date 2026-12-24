import type { Song } from '../data/types';
import { jukeboxMode, type JukeboxMode } from '../../modes';
import { isPlayable, normalizeText } from '../lib/songs';
import { textElement } from './dom';
import { displayName, formatDate, formatDuration, teamText } from './format';
import { t } from '../../i18n/i18n';

export interface SongListHandlers {
    onPlay(song: Song): void;
    onToggleVersions(song: Song): void;
    onReset(): void;
}

export interface SongListState {
    songs: Song[];
    currentId: number | null;
    titleFilter: string | null;
    hasFilters: boolean;
    /** Number of services per song (keyed by normalizeText(title)), over all songs. */
    versionCounts: Map<string, number>;
    /** Wording of the current mode; songs when left out. */
    words?: JukeboxMode;
}

/** Counts in how many entries each song title occurs, for the versions chip. */
export function countVersions(songs: Song[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const song of songs) {
        const key = normalizeText(song.title);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
}

/** Header of one service: date, then the team in muted text. */
function groupHeader(song: Song): HTMLLIElement {
    const header = document.createElement('li');
    header.className = 'song-group';
    header.append(textElement('span', formatDate(song.date), 'song-group-date'));
    const team = teamText(song.team);
    if (team) header.append(textElement('span', team, 'song-group-team'));
    return header;
}

/**
 * Re-renders the list; keyboard focus is restored to the same control afterwards.
 * Rows are grouped by service; with the versions filter active (one song, many services)
 * every row carries its own date instead.
 */
export function renderSongList(list: HTMLElement, state: SongListState, handlers: SongListHandlers): void {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focusKey : undefined;
    list.replaceChildren();
    list.classList.toggle('is-grouped', !state.titleFilter);

    if (state.songs.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty-state';
        empty.append(textElement('p', (state.words ?? jukeboxMode('songs')).noneFound));
        if (state.hasFilters) {
            const reset = textElement('button', t('Filter zurücksetzen'), 'filter-reset');
            reset.type = 'button';
            reset.addEventListener('click', handlers.onReset);
            empty.append(reset);
        }
        list.append(empty);
        return;
    }

    const grouped = !state.titleFilter;
    let groupEvent: number | null = null;
    let groupTeam: string | null = null;

    for (const song of state.songs) {
        if (grouped && song.eventId !== groupEvent) {
            groupEvent = song.eventId;
            groupTeam = teamText(song.team);
            list.append(groupHeader(song));
        }

        const isCurrent = song.agendaItemId === state.currentId;
        const playable = isPlayable(song);
        const row = document.createElement('li');
        row.className = ['song-row', isCurrent ? 'is-current' : '', playable ? '' : 'is-unavailable']
            .filter(Boolean)
            .join(' ');

        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'song-main';
        main.dataset.focusKey = `play-${song.agendaItemId}`;
        main.disabled = !playable;
        if (isCurrent) main.setAttribute('aria-current', 'true');
        // No aria-label: the visible text (title, date, team, duration) is the accessible name, so
        // voice control ("click <title>") works; the action is added for screen readers only.

        const text = document.createElement('span');
        text.className = 'song-text';
        text.append(textElement('span', displayName(song.title), 'song-title'));

        // Grouped rows only repeat the team when it differs from the service's team.
        const team = teamText(song.team);
        const meta = grouped
            ? team !== groupTeam
                ? team
                : null
            : [formatDate(song.date), team].filter(Boolean).join(' · ');
        if (meta) text.append(textElement('span', meta, 'song-meta'));
        main.append(text);
        if (playable) {
            main.append(textElement('span', formatDuration(song.endSec - song.startSec), 'song-duration'));
            main.append(textElement('span', ` – ${t('abspielen')}`, 'sr-only'));
            main.addEventListener('click', () => handlers.onPlay(song));
        } else {
            main.append(textElement('span', t('Keine Zeitmarke'), 'no-timing'));
        }
        row.append(main);

        const isActive = state.titleFilter === song.title;
        const count = state.versionCounts.get(normalizeText(song.title)) ?? 1;
        if (count > 1 || isActive) {
            const versions = textElement('button', `${count}×`, 'song-versions');
            versions.type = 'button';
            versions.dataset.focusKey = `versions-${song.agendaItemId}`;
            versions.setAttribute('aria-pressed', String(isActive));
            const label = isActive
                ? (state.words ?? jukeboxMode('songs')).showAll
                : t('Alle {count} Versionen anzeigen', { count });
            versions.setAttribute('aria-label', `${label}: ${song.title}`);
            versions.title = label;
            versions.addEventListener('click', () => handlers.onToggleVersions(song));
            row.append(versions);
        }

        list.append(row);
    }

    if (focused) {
        list.querySelector<HTMLElement>(`[data-focus-key="${focused}"]`)?.focus({ preventScroll: true });
    }
}
