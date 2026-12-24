const SONG_LABEL = /^Lied\b/iu;

/** Text items of older agendas that are really songs ("Lied: Way Maker"). */
export function looksLikeSongTitle(raw: string): boolean {
    return SONG_LABEL.test(raw.trim());
}

/** "Lied: Way Maker" → "Way Maker"; other titles unchanged. */
export function stripSongLabel(raw: string): string {
    return raw.replace(/^Lied\s*:?\s*/iu, '').trim();
}
