import { describe, expect, it } from 'vitest';
import { fetchChannelVideos, parseChannel, parseIsoDuration, type ChannelVideo, type FetchLike } from './dataApi';
import { suggestRecordings, titleDates } from './match';

function video(partial: Partial<ChannelVideo> & { videoId: string }): ChannelVideo {
    return {
        title: 'Gottesdienst',
        description: '',
        publishedAt: '2026-01-25T08:00:00Z',
        actualStartTime: null,
        scheduledStartTime: null,
        durationSec: 5400,
        embeddable: true,
        privacyStatus: 'public',
        liveBroadcastContent: 'none',
        ...partial,
    };
}

const sunday = { eventId: 10, date: '2026-01-25', startDate: '2026-01-25T09:00:00Z' };

describe('parseChannel', () => {
    it('reads handles, ids and URLs', () => {
        expect(parseChannel('@example-church')).toEqual({ handle: '@example-church' });
        expect(parseChannel('example-church')).toEqual({ handle: '@example-church' });
        expect(parseChannel('https://www.youtube.com/@example-church/streams')).toEqual({ handle: '@example-church' });
        expect(parseChannel('UCabcdefghijklmnopqrstuv')).toEqual({ id: 'UCabcdefghijklmnopqrstuv' });
        expect(parseChannel('youtube.com/channel/UCabcdefghijklmnopqrstuv')).toEqual({
            id: 'UCabcdefghijklmnopqrstuv',
        });
        expect(parseChannel('https://www.youtube.com/watch?v=abc')).toBeNull();
        expect(parseChannel('')).toBeNull();
    });
});

describe('parseIsoDuration', () => {
    it('converts', () => {
        expect(parseIsoDuration('PT1H13M40S')).toBe(4420);
        expect(parseIsoDuration('PT45M')).toBe(2700);
        expect(parseIsoDuration('P0D')).toBe(0);
        expect(parseIsoDuration(undefined)).toBe(0);
    });
});

describe('titleDates', () => {
    it('finds German dates', () => {
        expect(titleDates('Gottesdienst 25.01.2026 - Ein neuer Anfang')).toEqual(['2026-01-25']);
        expect(titleDates('Gottesdienst 1.2.26')).toEqual(['2026-02-01']);
        expect(titleDates('Version 1.2.3')).toEqual([]);
    });
});

describe('suggestRecordings', () => {
    it('prefers the live stream that started closest to the service', () => {
        const videos = [
            video({ videoId: 'late', actualStartTime: '2026-01-25T17:00:00Z', publishedAt: '2026-01-20T10:00:00Z' }),
            video({ videoId: 'live', actualStartTime: '2026-01-25T08:55:00Z', publishedAt: '2026-01-20T10:00:00Z' }),
        ];
        const result = suggestRecordings([sunday], videos);
        expect(result.get(10)).toMatchObject({ videoId: 'live', matchedBy: 'liveStart', confidence: 'high' });
    });

    it('gives morning and evening services their own stream', () => {
        const evening = { eventId: 11, date: '2026-01-25', startDate: '2026-01-25T17:00:00Z' };
        const videos = [
            video({ videoId: 'am', actualStartTime: '2026-01-25T08:58:00Z' }),
            video({ videoId: 'pm', actualStartTime: '2026-01-25T16:59:00Z' }),
        ];
        const result = suggestRecordings([sunday, evening], videos);
        expect(result.get(10)?.videoId).toBe('am');
        expect(result.get(11)?.videoId).toBe('pm');
    });

    it('uses the date in the title when the upload is from another day', () => {
        const videos = [
            video({
                videoId: 'titled',
                title: 'Gottesdienst 25.01.2026 - Aufbruch',
                publishedAt: '2026-01-27T10:00:00Z',
            }),
        ];
        expect(suggestRecordings([sunday], videos).get(10)).toMatchObject({
            videoId: 'titled',
            matchedBy: 'titleDate',
            confidence: 'high',
        });
    });

    it('rates same-day uploads by title', () => {
        expect(suggestRecordings([sunday], [video({ videoId: 'a' })]).get(10)?.confidence).toBe('medium');
        expect(suggestRecordings([sunday], [video({ videoId: 'b', title: 'Konzert' })]).get(10)?.confidence).toBe(
            'low',
        );
    });

    it('skips short, private, non-embeddable, upcoming and taken videos', () => {
        const videos = [
            video({ videoId: 'short', durationSec: 600 }),
            video({ videoId: 'priv', privacyStatus: 'unlisted' }),
            video({ videoId: 'noembed', embeddable: false }),
            video({ videoId: 'soon', liveBroadcastContent: 'upcoming' }),
            video({ videoId: 'taken' }),
        ];
        expect(suggestRecordings([sunday], videos, new Set(['taken'])).size).toBe(0);
    });

    it('does not match a stream from another day by its publish date', () => {
        const videos = [
            video({ videoId: 'x', actualStartTime: '2026-02-01T09:00:00Z', publishedAt: '2026-01-25T08:00:00Z' }),
        ];
        expect(suggestRecordings([sunday], videos).size).toBe(0);
    });
});

describe('fetchChannelVideos', () => {
    it('walks the uploads playlist and reads video details', async () => {
        const calls: string[] = [];
        const answers: Record<string, unknown> = {
            channels: { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UUx' } } }] },
            playlistItems: {
                items: [
                    { contentDetails: { videoId: 'v1', videoPublishedAt: '2026-03-01T09:00:00Z' } },
                    { contentDetails: { videoId: 'v0', videoPublishedAt: '2025-01-01T09:00:00Z' } },
                ],
                nextPageToken: 'next',
            },
            videos: {
                items: [
                    {
                        id: 'v1',
                        snippet: {
                            title: 'Gottesdienst 01.03.2026',
                            publishedAt: '2026-03-01T09:00:00Z',
                            liveBroadcastContent: 'none',
                        },
                        contentDetails: { duration: 'PT1H30M' },
                        liveStreamingDetails: { actualStartTime: '2026-03-01T09:01:00Z' },
                        status: { embeddable: true, privacyStatus: 'public' },
                    },
                ],
            },
        };
        const fetchFn: FetchLike = async (url) => {
            calls.push(url);
            const parsed = new URL(url);
            const endpoint = parsed.pathname.split('/').pop() ?? '';
            const answer = parsed.searchParams.get('pageToken')
                ? {
                      items: [{ contentDetails: { videoId: 'v-old', videoPublishedAt: '2024-06-01T09:00:00Z' } }],
                      nextPageToken: 'more',
                  }
                : answers[endpoint];
            return { ok: true, status: 200, json: async () => answer };
        };
        const videos = await fetchChannelVideos({
            apiKey: 'k',
            channel: '@example',
            since: '2026-01-01',
            fetch: fetchFn,
        });
        expect(videos).toEqual([
            expect.objectContaining({
                videoId: 'v1',
                durationSec: 5400,
                actualStartTime: '2026-03-01T09:01:00Z',
                embeddable: true,
            }),
        ]);
        expect(calls[0]).toContain('forHandle=%40example');
        expect(calls[3]).toContain('id=v1');
        // Second playlist page is fetched, then the walk stops because it is all old.
        expect(calls.filter((url) => url.includes('playlistItems'))).toHaveLength(2);
    });

    it('turns API errors into German hints', async () => {
        const fetchFn: FetchLike = async () => ({
            ok: false,
            status: 403,
            json: async () => ({
                error: { message: 'Requests from referer https://x/ are blocked.', errors: [{ reason: 'forbidden' }] },
            }),
        });
        await expect(
            fetchChannelVideos({ apiKey: 'k', channel: '@example', since: '2026-01-01', fetch: fetchFn }),
        ).rejects.toThrow(/nicht freigegeben/);
    });
});
