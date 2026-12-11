/**
 * Song names in our database follow "<Buch>, <NNN> - <Titel>", e.g. "FJ5, 126 - Ich folge dir",
 * with an optional language marker "FJ4, 018 (dt) - Führ mich an dein Kreuz". Agenda item
 * titles use the same shape without leading zeros and with a variant letter ("FJ5, 38b - …").
 * Songs outside the books have no prefix. Adjust this file if your
 * song names follow another convention.
 */
export interface ParsedSongName {
    book: string | null;
    /** Without leading zeros, with variant letter if present ("38b"). */
    number: string | null;
    language: 'dt' | 'en' | null;
    title: string;
}

const BOOKS = '(FJ[1-6]|Rot|Grün)';
const PREFIX = new RegExp(`^${BOOKS},\\s*0*(\\d+[a-z]?)\\s*(?:\\((dt|en)\\))?\\s*-\\s*(.+)$`, 'u');

export function parseSongName(raw: string): ParsedSongName {
    // "Grün" can be stored with a decomposed ü; compare in NFC.
    const name = raw.normalize('NFC').trim();
    const match = PREFIX.exec(name);
    if (!match) return { book: null, number: null, language: null, title: name };
    return {
        book: match[1],
        number: match[2],
        language: (match[3] as 'dt' | 'en' | undefined) ?? null,
        title: match[4].trim(),
    };
}

/** Text items of older agendas that are really songs ("Lied: …", "FJ5, 126 - …"). */
export function looksLikeSongTitle(raw: string): boolean {
    const title = raw.normalize('NFC').trim();
    return /^Lied\b/iu.test(title) || PREFIX.test(title) || /^(FJ[1-6]|Rot|Grün)\b/u.test(title);
}

/** "Lied: Way Maker" → "Way Maker"; other titles unchanged. */
export function stripSongLabel(raw: string): string {
    return raw.replace(/^Lied\s*:?\s*/iu, '').trim();
}
