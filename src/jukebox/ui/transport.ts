import type { Song } from '../data/types';
import type { PlayerProgress } from '../player/youtube';
import { $ } from './dom';
import { formatDuration } from './format';
import { icon } from './icons';
import { jukeboxMode, type JukeboxMode } from '../../modes';
import { escapeHtml } from './format';
import { t } from '../../i18n/i18n';

export interface TransportHandlers {
    onPrevious(): void;
    onNext(): void;
    onPlayPause(): void;
    onMute(): void;
    onVolume(volume: number): void;
    onShuffle(): void;
    onAutoplay(): void;
    onSeek(seconds: number): void;
}

/** Song-scoped playback controls: seek row on top, buttons below. */
export function createTransport(
    root: HTMLElement,
    handlers: TransportHandlers,
    words: JukeboxMode = jukeboxMode('songs'),
) {
    const w = (text: string) => escapeHtml(text);
    root.innerHTML = `
    <div class="seek-row">
      <span id="song-time" class="song-time">00:00</span>
      <input id="song-seek" class="song-seek" type="range" min="0" max="1" step="0.1" value="0" aria-label="${w(words.seekLabel)}" disabled />
      <span id="song-length" class="song-time">00:00</span>
    </div>
    <div class="transport-buttons">
      <div class="button-group" role="group" aria-label="${w(t('Wiedergabe'))}">
        <button id="previous-button" class="button button-secondary button-icon" type="button" aria-label="${w(words.previous)}" title="${w(words.previous)} (P)">${icon('previous')}</button>
        <button id="play-toggle" class="button button-primary button-icon button-play" type="button" aria-label="${w(t('Abspielen'))}" title="${w(t('Abspielen (Leertaste)'))}" disabled></button>
        <button id="next-button" class="button button-secondary button-icon" type="button" aria-label="${w(words.next)}" title="${w(words.next)} (N)">${icon('next')}</button>
      </div>
      <div class="button-group" role="group" aria-label="${w(t('Optionen'))}">
        <button id="shuffle-button" class="button button-secondary button-icon button-toggle" type="button" aria-pressed="false" aria-label="${w(t('Zufällige Reihenfolge'))}" title="${w(t('Zufällige Reihenfolge'))}">${icon('shuffle')}</button>
        <button id="autoplay-button" class="button button-secondary button-toggle" type="button" aria-pressed="false" title="${w(words.autoplayTitle)}">Autoplay</button>
        <div class="volume-control">
          <button id="mute-toggle" class="button button-secondary button-icon" type="button" aria-pressed="false" aria-label="${w(t('Ton aus'))}" title="${w(t('Ton aus (M)'))}" disabled>${icon('volume')}</button>
          <input id="volume-slider" class="volume-slider" type="range" min="0" max="100" step="1" value="100" aria-label="${w(t('Lautstärke'))}" disabled />
        </div>
      </div>
    </div>
    <p id="up-next" class="up-next"></p>
    <p class="shortcut-hint">${w(t('Leertaste ▶ · ←/→ 5 s · N/P {step} · M Ton · / Suche', { step: words.shortcutStep }))}</p>
  `;

    const seek = $('#song-seek', root) as HTMLInputElement;
    const playButton = $('#play-toggle', root) as HTMLButtonElement;
    const muteButton = $('#mute-toggle', root) as HTMLButtonElement;
    const volumeSlider = $('#volume-slider', root) as HTMLInputElement;
    const shuffleButton = $('#shuffle-button', root);
    const autoplayButton = $('#autoplay-button', root);
    const timeLabel = $('#song-time', root);
    const lengthLabel = $('#song-length', root);
    let isScrubbing = false;

    function setPlaying(playing: boolean): void {
        const label = playing ? t('Pausieren') : t('Abspielen');
        playButton.innerHTML = icon(playing ? 'pause' : 'play');
        playButton.setAttribute('aria-label', label);
        playButton.title = t('{label} (Leertaste)', { label });
    }

    function setMuted(muted: boolean): void {
        const label = muted ? t('Ton an') : t('Ton aus');
        muteButton.innerHTML = icon(muted ? 'muted' : 'volume');
        muteButton.setAttribute('aria-label', label);
        muteButton.title = `${label} (M)`;
        muteButton.setAttribute('aria-pressed', String(muted));
    }

    setPlaying(false);
    setMuted(false);

    seek.addEventListener('input', () => {
        isScrubbing = true;
        timeLabel.textContent = formatDuration(Number(seek.value) - Number(seek.min));
    });
    seek.addEventListener('change', () => {
        handlers.onSeek(Number(seek.value));
        isScrubbing = false;
    });
    $('#previous-button', root).addEventListener('click', handlers.onPrevious);
    $('#next-button', root).addEventListener('click', handlers.onNext);
    playButton.addEventListener('click', handlers.onPlayPause);
    muteButton.addEventListener('click', handlers.onMute);
    volumeSlider.addEventListener('input', () => handlers.onVolume(Number(volumeSlider.value)));
    shuffleButton.addEventListener('click', handlers.onShuffle);
    autoplayButton.addEventListener('click', handlers.onAutoplay);

    return {
        updateProgress(song: Song | null, progress: PlayerProgress): void {
            const hasSegment = song?.startSec != null && song.endSec != null;
            playButton.disabled = !hasSegment;
            muteButton.disabled = !hasSegment;
            volumeSlider.disabled = !hasSegment;
            seek.disabled = !hasSegment;
            setPlaying(progress.playing);
            const silent = progress.muted || progress.volume === 0;
            setMuted(silent);
            // Don't fight the user's hand while the slider is being used.
            if (document.activeElement !== volumeSlider) {
                volumeSlider.value = String(silent ? 0 : progress.volume);
            }
            if (!hasSegment) return;

            const start = song.startSec!;
            const end = song.endSec!;
            seek.min = String(start);
            seek.max = String(end);
            lengthLabel.textContent = formatDuration(end - start);
            if (!isScrubbing) {
                const position = Math.min(end, Math.max(start, progress.time));
                seek.value = String(position);
                timeLabel.textContent = formatDuration(position - start);
            }
        },
        setShuffle(value: boolean): void {
            shuffleButton.setAttribute('aria-pressed', String(value));
        },
        setAutoplay(value: boolean): void {
            autoplayButton.setAttribute('aria-pressed', String(value));
        },
        setUpNext(text: string): void {
            $('#up-next', root).textContent = text;
        },
    };
}
