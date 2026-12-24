import type { Song } from '../data/types';
import { isPlayable } from '../lib/songs';
import { $ } from './dom';
import { displayName, escapeHtml, formatDuration } from './format';
import { jukeboxMode, type JukeboxMode } from '../../modes';
import { t } from '../../i18n/i18n';

/** Overview of the service video; each song segment selects that song when clicked. */
export function createTimeline(
    root: HTMLElement,
    onSelect: (song: Song) => void,
    words: JukeboxMode = jukeboxMode('songs'),
) {
    root.innerHTML = `
    <div class="timeline-heading-row">
      <h2 id="timeline-heading">${escapeHtml(words.inService)}</h2>
      <p id="timeline-range" class="timeline-range"></p>
    </div>
    <div id="timeline" class="timeline-track" role="group"></div>
    <div class="timeline-ends"><span>00:00</span><span id="video-duration"></span></div>
  `;
    root.setAttribute('aria-labelledby', 'timeline-heading');
    const track = $('#timeline', root);
    const range = $('#timeline-range', root);
    const durationLabel = $('#video-duration', root);

    return {
        render(songs: Song[], current: Song | null, playerDuration: number): void {
            track.replaceChildren();
            range.textContent = '';
            durationLabel.textContent = '';
            if (!current) return;

            const sameVideo = songs
                .filter((song) => song.eventId === current.eventId)
                .filter(isPlayable)
                .filter((song) => song.youtubeVideoId === current.youtubeVideoId)
                .sort((a, b) => (a.startSec ?? 0) - (b.startSec ?? 0));
            const index = sameVideo.findIndex((song) => song.agendaItemId === current.agendaItemId);
            range.textContent =
                index >= 0 && current.startSec !== null && current.endSec !== null
                    ? t('{one} {index} von {count} · {start}–{end}', {
                          one: words.one,
                          index: index + 1,
                          count: sameVideo.length,
                          start: formatDuration(current.startSec),
                          end: formatDuration(current.endSec),
                      })
                    : t('Noch keine Zeitmarke');
            const duration = playerDuration || Math.max(...sameVideo.map((song) => song.endSec ?? 0), 0);
            durationLabel.textContent = duration > 0 ? formatDuration(duration) : '';
            if (duration <= 0) return;

            for (const song of sameVideo) {
                const startSec = song.startSec ?? 0;
                const endSec = song.endSec ?? startSec;
                const isCurrent = song.agendaItemId === current.agendaItemId;
                const label = `${displayName(song.title)} · ${formatDuration(startSec)}–${formatDuration(endSec)}`;
                const segment = document.createElement('button');
                segment.type = 'button';
                segment.className = isCurrent ? 'timeline-segment is-current' : 'timeline-segment';
                segment.style.left = `${Math.max(0, (startSec / duration) * 100)}%`;
                segment.style.width = `${Math.max(0.35, ((endSec - startSec) / duration) * 100)}%`;
                segment.title = label;
                segment.setAttribute('aria-label', label);
                if (isCurrent) segment.setAttribute('aria-current', 'true');
                segment.addEventListener('click', () => onSelect(song));
                track.append(segment);
            }
            track.setAttribute(
                'aria-label',
                t('{positions} im Video von 00:00 bis {end}', {
                    positions: words.positions,
                    end: formatDuration(duration),
                }),
            );
        },
    };
}
