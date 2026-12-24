// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogSegment, CatalogService } from '../catalog/types';
import { flush } from '../test-support/fakes';
import { report } from './report';
import { youtubePanel } from './youtubePanel';
import { testSegment, type TestSegment } from './youtubeStates';

function segment(agendaItemId: number, title: string, marks: [number, number] | null, kind = 'song'): CatalogSegment {
    return {
        agendaItemId,
        kind: kind as CatalogSegment['kind'],
        position: agendaItemId,
        timing: marks && { startSec: marks[0], endSec: marks[1], gainDb: 0 },
        title,
        songId: null,
        arrangementId: null,
        ccli: null,
        fromTextItem: false,
        tags: [],
    };
}

function service(date: string, youtubeVideoId: string | null, segments: CatalogSegment[]): CatalogService {
    return {
        version: 2,
        eventId: Number(date.replaceAll('-', '')),
        date,
        startDate: `${date}T09:00:00Z`,
        name: 'Gottesdienst',
        youtubeVideoId,
        team: [],
        segments,
        publishedAt: `${date}T12:00:00Z`,
    };
}

describe('testSegment', () => {
    /**
     * Claim: The playback test uses the newest published segment that has a video and marks, of any kind.
     * Checks: an older song, a newer service whose song is unmarked and whose sermon is marked, and a
     * newest service without a video give the sermon.
     */
    it('picks the newest playable segment', () => {
        const services = [
            service('2026-01-04', 'videoOld001', [segment(1, 'Altes Lied', [10, 20])]),
            service('2026-01-18', null, [segment(4, 'Ohne Video', [10, 20])]),
            service('2026-01-11', 'videoNew001', [
                segment(2, 'Offen', null),
                segment(3, 'Hoffnung', [30, 90], 'sermon'),
            ]),
        ];
        expect(testSegment(services)).toEqual({
            title: 'Hoffnung',
            videoId: 'videoNew001',
            startSeconds: 30,
            endSeconds: 90,
        });
    });

    /** Claim: With nothing playable there is no test segment. Checks: null for no service and for an unmarked song. */
    it('is null when nothing is playable', () => {
        expect(testSegment([])).toBeNull();
        expect(testSegment([service('2026-01-04', 'videoOld001', [segment(1, 'Offen', null)])])).toBeNull();
    });
});

describe('youtubePanel', () => {
    const SEGMENT: TestSegment = { title: 'Lied A', videoId: 'videoNew001', startSeconds: 30, endSeconds: 90 };
    const player = (panel: HTMLElement) => panel.querySelector<HTMLIFrameElement>('iframe#yt-api-player')!;
    const answer = (frame: HTMLIFrameElement, message: object) =>
        window.dispatchEvent(
            new MessageEvent('message', {
                source: frame.contentWindow,
                origin: 'https://www.youtube.com',
                data: JSON.stringify(message),
            }),
        );

    beforeEach(() => document.body.replaceChildren());
    afterEach(() => document.body.replaceChildren());

    /**
     * Claim: The test can pass inside ChurchTools: it loads no script from YouTube (their CSP blocks it),
     * and reports ok once the jukebox's player plays.
     * Checks: no script element is added; after the embed's onReady the play button works; buffering is not
     * enough; after the state "playing" the page and the copied report say "ok".
     */
    it('reports ok when the jukebox player plays', async () => {
        const panel = youtubePanel(SEGMENT);
        document.body.append(panel);
        await flush();
        expect(document.querySelector('script')).toBeNull();
        const play = [...panel.querySelectorAll('button')].find((b) => b.textContent === 'Segment abspielen')!;
        expect(play.disabled).toBe(true);
        answer(player(panel), { event: 'onReady' });
        expect(play.disabled).toBe(false);
        play.click();
        answer(player(panel), { event: 'onStateChange', info: 3 });
        expect(report.youtube.verdict).not.toBe('ok');
        answer(player(panel), { event: 'onStateChange', info: 1 });
        expect(panel.querySelector('.verdict')!.textContent).toContain('funktioniert');
        expect(report.youtube.verdict).toBe('ok');
        expect(report.youtube.log.join('\n')).toContain('loadVideoById(videoNew001, 30–90)');
    });

    /**
     * Claim: Without a published segment the panel says so instead of failing on a made-up video.
     * Checks: the message, the report's verdict, and that no iframe is created.
     */
    it('says when there is nothing to play', () => {
        const panel = youtubePanel(null);
        expect(panel.querySelector('.verdict')!.textContent).toContain('Kein veröffentlichter Abschnitt');
        expect(report.youtube.verdict).toBe('no-segment');
        expect(panel.querySelector('iframe')).toBeNull();
    });
});
