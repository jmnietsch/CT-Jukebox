import type { CatalogService } from '../catalog/types';
import { catalogToSongs } from '../catalog/toJukebox';
import { isPlayable } from '../jukebox/lib/songs';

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

/** Only "playing" proves the player got media: it also reports buffering when the stream is blocked. */
export function isPlaybackProof(state: number): boolean {
    return state === 1;
}

/** The published segment the playback test uses. */
export interface TestSegment {
    title: string;
    videoId: string;
    startSeconds: number;
    endSeconds: number;
}

/** The newest published segment that can be played, of any kind; null when there is none. */
export function testSegment(services: CatalogService[]): TestSegment | null {
    const segment = catalogToSongs(services, ['song', 'instrumental', 'presentation', 'sermon', 'reading']).find(
        isPlayable,
    );
    if (!segment) return null;
    return {
        title: segment.title,
        videoId: segment.youtubeVideoId,
        startSeconds: segment.startSec,
        endSeconds: segment.endSec,
    };
}

export function embedUrl(
    host: 'www.youtube.com' | 'www.youtube-nocookie.com',
    origin: string,
    segment: TestSegment,
): string {
    const params = new URLSearchParams({
        // The embed only takes whole seconds.
        start: String(Math.floor(segment.startSeconds)),
        end: String(Math.ceil(segment.endSeconds)),
        rel: '0',
        playsinline: '1',
        origin,
    });
    return `https://${host}/embed/${encodeURIComponent(segment.videoId)}?${params}`;
}
