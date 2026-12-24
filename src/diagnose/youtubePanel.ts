import { embedVerdict, type EmbedVerdict, type ViolationRecord } from './csp';
import { badge, h, logList, replace, section, table, type Status } from './dom';
import { onViolation, violations } from './earlyCsp';
import { report } from './report';
import { loadYouTubeApi, type YTPlayer } from './youtubeApi';
import { embedUrl, errorName, isPlaybackProof, stateName, TEST_SEGMENT } from './youtubeStates';

const VERDICT_TEXT: Record<EmbedVerdict, [Status, string]> = {
    ok: ['ok', 'YouTube-Einbettung funktioniert (Player hat Medien abgespielt).'],
    'script-blocked': ['fail', 'Blockiert: CSP script-src verhindert die IFrame-API.'],
    'frame-blocked': ['fail', 'Blockiert: CSP frame-src/child-src verhindert YouTube-iframes.'],
    'youtube-error': ['fail', 'Der Player meldet einen YouTube-Fehler (siehe Log).'],
    pending: ['wait', 'Noch kein Ergebnis. „Segment abspielen“ klicken.'],
    unclear: ['warn', 'Unklar: Player bereit, aber noch keine Wiedergabe. Abspielen klicken oder DevTools prüfen.'],
};

export function youtubePanel(): HTMLElement {
    const { root, body } = section(
        'youtube',
        '1. YouTube-Einbettung',
        `Testvideo ${TEST_SEGMENT.videoId}. ` +
            'A nutzt die IFrame-API, B und C sind reine iframes ohne Skript. ' +
            'Geht A nicht, aber B, ist script-src das Problem. Gehen alle nicht, frame-src.',
    );
    const verdictEl = h('p', { class: 'verdict' });
    const log = logList();
    const violationsEl = h('div');
    const obs = { apiReady: false, apiPlayed: false, apiErrorCode: null as number | null, plainIframeLoaded: false };

    function update() {
        const all = violations();
        const verdict = embedVerdict({ ...obs, violations: all });
        const [status, text] = VERDICT_TEXT[verdict];
        replace(verdictEl, badge(status, verdict), ' ', text);
        report.youtube = { verdict, log: log.lines };
        report.violations = all.map(({ time, directive, blockedUri, source, via }) => ({
            time,
            directive,
            blockedUri,
            source,
            via,
        }));
        replace(violationsEl, renderViolations(all));
    }
    onViolation(update);

    // A: IFrame API player.
    const playerHost = h('div', { class: 'player' }, h('div', { id: 'yt-api-player' }));
    let player: YTPlayer | null = null;
    let poll = 0;
    const playBtn = h('button', { type: 'button', class: 'primary', disabled: true }, 'Segment abspielen');
    const muteBtn = h('button', { type: 'button', disabled: true }, 'Ton an/aus');
    let muted = false;

    playBtn.addEventListener('click', () => {
        if (!player) return;
        log.add(`loadVideoById(${TEST_SEGMENT.videoId}, ${TEST_SEGMENT.startSeconds}–${TEST_SEGMENT.endSeconds})`);
        player.loadVideoById({ ...TEST_SEGMENT });
        window.clearInterval(poll);
        poll = window.setInterval(() => {
            if (!player) return;
            const t = player.getCurrentTime();
            if (t >= TEST_SEGMENT.endSeconds - 0.25 && player.getPlayerState() === 1) {
                player.pauseVideo();
                log.add(`Ende erreicht bei ${t.toFixed(1)} s (per Intervall erzwungen)`, 'ok');
                window.clearInterval(poll);
            }
        }, 500);
    });
    muteBtn.addEventListener('click', () => {
        if (!player) return;
        muted = !muted;
        if (muted) player.mute();
        else player.unMute();
    });

    log.add(`Lade https://www.youtube.com/iframe_api, origin=${window.location.origin}`);
    loadYouTubeApi()
        .then((YT) => {
            log.add('iframe_api geladen, erzeuge Player', 'ok');
            player = new YT.Player(document.getElementById('yt-api-player')!, {
                width: '100%',
                height: '100%',
                playerVars: { origin: window.location.origin, playsinline: 1, rel: 0 },
                events: {
                    onReady: () => {
                        obs.apiReady = true;
                        playBtn.disabled = false;
                        muteBtn.disabled = false;
                        log.add('onReady', 'ok');
                        update();
                    },
                    onStateChange: (e) => {
                        log.add(`state ${e.data} (${stateName(e.data)}) t=${player?.getCurrentTime().toFixed(1)}`);
                        if (isPlaybackProof(e.data)) obs.apiPlayed = true;
                        update();
                    },
                    onError: (e) => {
                        obs.apiErrorCode = e.data;
                        log.add(`onError ${e.data}: ${errorName(e.data)}`, 'fail');
                        update();
                    },
                },
            });
        })
        .catch((error: Error) => {
            log.add(error.message, 'fail');
            update();
        });

    // B and C: plain iframes, no script.
    const plain = (label: string, host: 'www.youtube.com' | 'www.youtube-nocookie.com') => {
        const src = embedUrl(host, window.location.origin);
        const frame = h('iframe', {
            src,
            title: `YouTube ${label}`,
            allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
            referrerpolicy: 'strict-origin-when-cross-origin',
            allowfullscreen: true,
        });
        frame.addEventListener('load', () => {
            obs.plainIframeLoaded = true;
            log.add(`${label}: iframe load-Event (heißt nicht sicher „nicht blockiert“, siehe CSP-Liste)`);
            update();
        });
        return h('figure', {}, h('div', { class: 'player' }, frame), h('figcaption', {}, `${label}: ${src}`));
    };

    body.append(
        verdictEl,
        h('h3', {}, 'A: IFrame Player API'),
        playerHost,
        h('div', { class: 'row' }, playBtn, muteBtn),
        h(
            'div',
            { class: 'grid2' },
            h('div', {}, h('h3', {}, 'B: youtube.com/embed'), plain('B', 'www.youtube.com')),
            h('div', {}, h('h3', {}, 'C: youtube-nocookie.com/embed'), plain('C', 'www.youtube-nocookie.com')),
        ),
        h('h3', {}, 'CSP-Verstöße (live)'),
        violationsEl,
        h('h3', {}, 'Player-Log'),
        log.el,
    );
    update();
    return root;
}

function renderViolations(all: ViolationRecord[]): Node {
    if (all.length === 0) {
        return h('p', {}, badge('ok', 'keine'), ' Bisher keine securitypolicyviolation-Events auf dieser Seite.');
    }
    return table(
        ['Zeit', 'Direktive', 'Blockierte URI', 'Quelle', 'Art', 'via'],
        all.map((v) => [v.time, v.directive, v.blockedUri, v.source, v.disposition, v.via]),
    );
}
