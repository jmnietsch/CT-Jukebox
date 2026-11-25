/** Names for YouTube IFrame API states and error codes (from the public IFrame API reference). */

const STATES: Record<number, string> = {
    [-1]: 'unstarted',
    0: 'ended',
    1: 'playing',
    2: 'paused',
    3: 'buffering',
    5: 'cued',
};

const ERRORS: Record<number, string> = {
    2: 'ungültiger Parameter (Video-ID?)',
    5: 'HTML5-Player-Fehler',
    100: 'Video nicht gefunden oder privat',
    101: 'Einbetten vom Eigentümer nicht erlaubt',
    150: 'Einbetten vom Eigentümer nicht erlaubt',
    153: 'Referrer/Origin fehlt oder wird abgelehnt',
};

export function stateName(state: number): string {
    return STATES[state] ?? `state ${state}`;
}

export function errorName(code: number): string {
    return ERRORS[code] ?? `unbekannter Fehler ${code}`;
}

/** States that prove the player actually got media. */
export function isPlaybackProof(state: number): boolean {
    return state === 1 || state === 3;
}

export const TEST_SEGMENT = {
    videoId: 'testVideo01',
    startSeconds: 1441,
    endSeconds: 1582,
    label: 'Awesome God, Gottesdienst 26.01.2025 (24:01–26:22)',
} as const;

export function embedUrl(host: 'www.youtube.com' | 'www.youtube-nocookie.com', origin: string): string {
    const params = new URLSearchParams({
        start: String(TEST_SEGMENT.startSeconds),
        end: String(TEST_SEGMENT.endSeconds),
        rel: '0',
        playsinline: '1',
        origin,
    });
    return `https://${host}/embed/${TEST_SEGMENT.videoId}?${params}`;
}
