import { browserTimeZone } from '../catalog/build';
import type { ChannelVideo } from './dataApi';

/**
 * Suggests the recording for each service, with the rules of
 * the prototype's `tools/youtube match`: only public, embeddable videos of at least 45 min;
 * same day as the service; closest start time wins, "Gottesdienst" in the title breaks ties.
 * New here: a date in the title ("Gottesdienst 25.01.2026 - …") also counts as that day.
 * Each video goes to at most one service. The admin confirms every suggestion.
 */

export interface ServiceRef {
    eventId: number;
    /** Local date YYYY-MM-DD. */
    date: string;
    /** ISO start time. */
    startDate: string;
}

export type MatchedBy = 'liveStart' | 'titleDate' | 'publishedAt';
export type Confidence = 'high' | 'medium' | 'low';

export interface RecordingSuggestion {
    eventId: number;
    videoId: string;
    title: string;
    matchedBy: MatchedBy;
    confidence: Confidence;
    /** Video time used for the match (ISO). */
    videoTime: string;
}

export interface MatchOptions {
    timeZone?: string;
    minimumDurationMin?: number;
}

export function localDate(iso: string, timeZone: string = browserTimeZone()): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
        new Date(iso),
    );
}

/** Dates written in a title as d.m.yyyy or d.m.yy, as YYYY-MM-DD. */
export function titleDates(title: string): string[] {
    const dates: string[] = [];
    for (const match of title.matchAll(/(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)/g)) {
        const [, d, m, y] = match;
        const year = y.length === 2 ? `20${y}` : y;
        const day = Number(d);
        const month = Number(m);
        if (day < 1 || day > 31 || month < 1 || month > 12) continue;
        dates.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
    return dates;
}

export function isCandidate(video: ChannelVideo, minimumDurationMin = 45): boolean {
    return (
        video.durationSec >= minimumDurationMin * 60 &&
        video.embeddable &&
        video.privacyStatus === 'public' &&
        video.liveBroadcastContent !== 'live' &&
        video.liveBroadcastContent !== 'upcoming'
    );
}

const RANK: Record<MatchedBy, number> = { liveStart: 0, titleDate: 1, publishedAt: 2 };

function isGottesdienst(title: string): boolean {
    return /gottesdienst/i.test(title);
}

function confidenceOf(matchedBy: MatchedBy, title: string): Confidence {
    if (matchedBy === 'liveStart' || matchedBy === 'titleDate') return 'high';
    return isGottesdienst(title) ? 'medium' : 'low';
}

/**
 * Suggestions for the given services. `taken` holds video ids already assigned to some
 * service; they are never suggested again.
 */
export function suggestRecordings(
    services: ServiceRef[],
    videos: ChannelVideo[],
    taken: Set<string> = new Set(),
    options: MatchOptions = {},
): Map<number, RecordingSuggestion> {
    const zone = options.timeZone ?? browserTimeZone();
    const candidates = videos.filter(
        (video) => isCandidate(video, options.minimumDurationMin) && !taken.has(video.videoId),
    );

    interface Pair {
        service: ServiceRef;
        video: ChannelVideo;
        matchedBy: MatchedBy;
        videoTime: string;
        distance: number;
    }
    const pairs: Pair[] = [];
    for (const service of services) {
        const serviceTime = Date.parse(service.startDate);
        for (const video of candidates) {
            const sameDay = (iso: string | null): boolean => !!iso && localDate(iso, zone) === service.date;
            let matchedBy: MatchedBy | null = null;
            let videoTime = video.actualStartTime ?? video.publishedAt;
            if (video.actualStartTime && sameDay(video.actualStartTime)) matchedBy = 'liveStart';
            else if (titleDates(video.title).includes(service.date)) {
                matchedBy = 'titleDate';
                videoTime = video.actualStartTime ?? video.scheduledStartTime ?? video.publishedAt;
            } else if (!video.actualStartTime && sameDay(video.publishedAt)) matchedBy = 'publishedAt';
            if (!matchedBy) continue;
            const distance = Math.abs(Date.parse(videoTime) - serviceTime);
            pairs.push({
                service,
                video,
                matchedBy,
                videoTime,
                distance: Number.isNaN(distance) ? Infinity : distance,
            });
        }
    }

    pairs.sort(
        (a, b) =>
            RANK[a.matchedBy] - RANK[b.matchedBy] ||
            a.distance - b.distance ||
            Number(!isGottesdienst(a.video.title)) - Number(!isGottesdienst(b.video.title)) ||
            a.service.eventId - b.service.eventId,
    );

    const result = new Map<number, RecordingSuggestion>();
    const used = new Set<string>();
    for (const pair of pairs) {
        if (result.has(pair.service.eventId) || used.has(pair.video.videoId)) continue;
        used.add(pair.video.videoId);
        result.set(pair.service.eventId, {
            eventId: pair.service.eventId,
            videoId: pair.video.videoId,
            title: pair.video.title,
            matchedBy: pair.matchedBy,
            confidence: confidenceOf(pair.matchedBy, pair.video.title),
            videoTime: pair.videoTime,
        });
    }
    return result;
}

export const MATCHED_BY_LABELS: Record<MatchedBy, string> = {
    liveStart: 'Livestream am selben Tag',
    titleDate: 'Datum im Titel',
    publishedAt: 'am selben Tag hochgeladen',
};

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
    high: 'sicher',
    medium: 'wahrscheinlich',
    low: 'unsicher',
};
