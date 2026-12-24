import { t } from '../i18n/i18n';
/**
 * Lists a channel's videos with the YouTube Data API v3, from the admin's browser.
 *
 * ChurchTools' CSP allows any connect-src, and googleapis.com answers with CORS headers, so a
 * plain fetch works. youtube.com itself (RSS feed, pages) has no CORS and can't be read.
 * The key lives in the jukebox settings (admins only) and should be restricted to the
 * ChurchTools domains (HTTP referrer) and to the YouTube Data API.
 *
 * Quota: 1 unit per call; a normal lookup costs 3–5 units of the 10,000 per day.
 */

export const API_URL = 'https://www.googleapis.com/youtube/v3';

export interface ChannelVideo {
    videoId: string;
    title: string;
    description: string;
    /** When the video was published (for streams: usually when the stream was scheduled or started). */
    publishedAt: string;
    /** Live streams only: when the stream really started. Best signal for the service time. */
    actualStartTime: string | null;
    scheduledStartTime: string | null;
    durationSec: number;
    embeddable: boolean;
    privacyStatus: string;
    /** "none", "live" (streaming now) or "upcoming". */
    liveBroadcastContent: string;
}

export class YouTubeApiError extends Error {
    readonly status: number;
    readonly reason: string;

    constructor(message: string, status: number, reason: string) {
        super(message);
        this.name = 'YouTubeApiError';
        this.status = status;
        this.reason = reason;
    }
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface FetchVideosOptions {
    apiKey: string;
    /** Handle (@name), channel id (UC…) or a channel URL. */
    channel: string;
    /** Only videos published on or after this date (YYYY-MM-DD) are needed. */
    since: string;
    fetch?: FetchLike;
    /** Safety cap on playlist pages (50 videos each). */
    maxPages?: number;
}

export interface ChannelRef {
    id?: string;
    handle?: string;
}

/** Reads what an admin types for the channel: @handle, UC… id, or a youtube.com URL. */
export function parseChannel(input: string): ChannelRef | null {
    let text = input.trim();
    if (!text) return null;
    if (/youtube\.com/i.test(text)) {
        try {
            const url = new URL(text.includes('://') ? text : `https://${text}`);
            const [first, second] = url.pathname.split('/').filter(Boolean);
            if (first?.startsWith('@')) text = first;
            else if (first === 'channel' && second) text = second;
            else return null;
        } catch {
            return null;
        }
    }
    if (/^UC[A-Za-z0-9_-]{22}$/.test(text)) return { id: text };
    const handle = text.replace(/^@/, '');
    if (/^[A-Za-z0-9._-]{3,100}$/.test(handle)) return { handle: `@${handle}` };
    return null;
}

/** ISO 8601 duration ("PT1H13M40S") to whole seconds; 0 for anything unreadable. */
export function parseIsoDuration(value: string | undefined): number {
    const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value ?? '');
    if (!match) return 0;
    const [, d, h, m, s] = match;
    return Math.floor(Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0));
}

function errorFrom(status: number, payload: unknown): YouTubeApiError {
    const error = (payload as { error?: { message?: string; errors?: { reason?: string }[] } } | null)?.error;
    const reason = error?.errors?.[0]?.reason ?? '';
    const message = error?.message ?? `HTTP ${status}`;
    let german = `YouTube-API: ${message}`;
    if (reason === 'quotaExceeded') german = t('YouTube-API: Tageskontingent aufgebraucht, morgen wieder.');
    else if (/referer|referrer/i.test(message) || (reason === 'forbidden' && /blocked/i.test(message))) {
        german = t(
            'YouTube-API: Der Schlüssel ist für diese Seite ({host}) nicht freigegeben. In der Google Cloud Console unter „Websites“ die ChurchTools-Adresse ergänzen.',
            { host: globalThis.location?.host ?? '?' },
        );
    } else if (reason === 'keyInvalid' || /API key not valid/i.test(message)) {
        german = t('YouTube-API: Der API-Schlüssel ist ungültig.');
    } else if (reason === 'accessNotConfigured' || /has not been used|is disabled/i.test(message)) {
        german = t('YouTube-API: Im Google-Cloud-Projekt ist die „YouTube Data API v3“ nicht aktiviert.');
    }
    return new YouTubeApiError(german, status, reason);
}

async function call(
    fetchFn: FetchLike,
    apiKey: string,
    endpoint: string,
    params: Record<string, string>,
): Promise<Record<string, unknown>> {
    const query = new URLSearchParams({ ...params, key: apiKey });
    const response = await fetchFn(`${API_URL}/${endpoint}?${query.toString()}`);
    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) throw errorFrom(response.status, payload);
    return (payload ?? {}) as Record<string, unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Item = Record<string, any>;

function toVideo(item: Item): ChannelVideo {
    const snippet = item.snippet ?? {};
    const live = item.liveStreamingDetails ?? {};
    const status = item.status ?? {};
    return {
        videoId: String(item.id),
        title: String(snippet.title ?? ''),
        description: String(snippet.description ?? ''),
        publishedAt: String(snippet.publishedAt ?? ''),
        actualStartTime: live.actualStartTime ?? null,
        scheduledStartTime: live.scheduledStartTime ?? null,
        durationSec: parseIsoDuration(item.contentDetails?.duration),
        embeddable: status.embeddable === true,
        privacyStatus: String(status.privacyStatus ?? ''),
        liveBroadcastContent: String(snippet.liveBroadcastContent ?? 'none'),
    };
}

/** Days before `since` we still read, because a stream's publishedAt can be its scheduling time. */
const LOOKBACK_DAYS = 30;

/**
 * The channel's uploads since `since`, newest first. Walks the uploads playlist page by page
 * and stops once a whole page is older than `since` minus a margin.
 */
export async function fetchChannelVideos(options: FetchVideosOptions): Promise<ChannelVideo[]> {
    const fetchFn: FetchLike = options.fetch ?? ((url) => fetch(url));
    const ref = parseChannel(options.channel);
    if (!ref)
        throw new Error(
            t('Kanal „{channel}“ nicht erkannt (erwartet @name, UC… oder einen Kanal-Link).', {
                channel: options.channel,
            }),
        );
    if (!options.apiKey.trim()) throw new Error(t('Kein YouTube-API-Schlüssel eingetragen.'));
    const key = options.apiKey.trim();

    const channels = await call(fetchFn, key, 'channels', {
        part: 'contentDetails',
        ...(ref.id ? { id: ref.id } : { forHandle: ref.handle ?? '' }),
    });
    const channel = (channels.items as Item[] | undefined)?.[0];
    const uploads = channel?.contentDetails?.relatedPlaylists?.uploads as string | undefined;
    if (!uploads) throw new Error(t('YouTube-Kanal „{channel}“ nicht gefunden.', { channel: options.channel }));

    const cutoff = new Date(`${options.since}T00:00:00Z`).getTime() - LOOKBACK_DAYS * 86400_000;
    const ids: string[] = [];
    let pageToken = '';
    for (let page = 0; page < (options.maxPages ?? 20); page++) {
        const result = await call(fetchFn, key, 'playlistItems', {
            part: 'contentDetails',
            playlistId: uploads,
            maxResults: '50',
            ...(pageToken ? { pageToken } : {}),
        });
        const items = (result.items as Item[] | undefined) ?? [];
        let anyRecent = false;
        for (const item of items) {
            const id = item.contentDetails?.videoId as string | undefined;
            const published = Date.parse(item.contentDetails?.videoPublishedAt ?? '');
            if (!id) continue;
            if (Number.isNaN(published) || published >= cutoff) {
                anyRecent = true;
                if (!ids.includes(id)) ids.push(id);
            }
        }
        pageToken = typeof result.nextPageToken === 'string' ? result.nextPageToken : '';
        if (!pageToken || !anyRecent) break;
    }

    const videos: ChannelVideo[] = [];
    for (let offset = 0; offset < ids.length; offset += 50) {
        const result = await call(fetchFn, key, 'videos', {
            part: 'snippet,contentDetails,liveStreamingDetails,status',
            id: ids.slice(offset, offset + 50).join(','),
            maxResults: '50',
        });
        for (const item of (result.items as Item[] | undefined) ?? []) videos.push(toVideo(item));
    }
    return videos;
}

/** Details of one video (live start, description for chapters, length). 1 quota unit. */
export async function fetchVideo(apiKey: string, videoId: string, fetchFn?: FetchLike): Promise<ChannelVideo | null> {
    const result = await call(fetchFn ?? ((url) => fetch(url)), apiKey.trim(), 'videos', {
        part: 'snippet,contentDetails,liveStreamingDetails,status',
        id: videoId,
    });
    const item = (result.items as Item[] | undefined)?.[0];
    return item ? toVideo(item) : null;
}
