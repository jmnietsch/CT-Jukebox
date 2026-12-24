import type { Song, SongFilters } from '../data/types';

export function normalizeText(value: string): string {
    return value
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLocaleLowerCase('de')
        .replace(/ß/g, 'ss')
        .trim();
}

export function filterSongs(songs: Song[], filters: SongFilters): Song[] {
    const query = normalizeText(filters.query);
    const title = filters.title ? normalizeText(filters.title) : null;

    return songs.filter((song) => {
        if (filters.date && song.date !== filters.date) return false;
        if (filters.team && !song.team.includes(filters.team)) return false;
        if (title && normalizeText(song.title) !== title) return false;
        if (!query) return true;

        const searchable = normalizeText([song.title, song.date, ...song.team, song.ccli ?? ''].join(' '));
        return searchable.includes(query);
    });
}

/** A song can only be played once it has a video and valid start/end marks. */
export function isPlayable(song: Song): song is Song & { youtubeVideoId: string; startSec: number; endSec: number } {
    return Boolean(
        song.youtubeVideoId && song.startSec !== null && song.endSec !== null && song.endSec > song.startSec,
    );
}

/** Walks the list in the given direction (wrapping) to the next playable song. */
function stepToPlayable(currentAgendaItemId: number | null, songs: Song[], direction: 1 | -1): Song | null {
    const length = songs.length;
    if (length === 0) return null;
    const currentIndex = songs.findIndex((song) => song.agendaItemId === currentAgendaItemId);
    // Unknown current song: start just before the first / after the last entry.
    const origin = currentIndex === -1 ? (direction === 1 ? -1 : length) : currentIndex;
    for (let step = 1; step <= length; step += 1) {
        const candidate = songs[(((origin + direction * step) % length) + length) % length];
        if (isPlayable(candidate)) return candidate;
    }
    return null;
}

export function nextSong(
    currentAgendaItemId: number | null,
    songs: Song[],
    shuffle: boolean,
    random: () => number = Math.random,
): Song | null {
    if (shuffle) {
        const playable = songs.filter(isPlayable);
        const candidates = playable.filter((song) => song.agendaItemId !== currentAgendaItemId);
        if (candidates.length === 0) return playable[0] ?? null;
        return candidates[Math.floor(random() * candidates.length)];
    }
    return stepToPlayable(currentAgendaItemId, songs, 1);
}

export function previousSong(currentAgendaItemId: number | null, songs: Song[]): Song | null {
    return stepToPlayable(currentAgendaItemId, songs, -1);
}
