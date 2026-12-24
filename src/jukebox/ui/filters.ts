import type { Song, SongFilters } from '../data/types';
import { $, textElement } from './dom';
import { displayName, escapeHtml, formatDate } from './format';
import { jukeboxMode, type JukeboxMode } from '../../modes';
import { t } from '../../i18n/i18n';

export interface FilterHandlers {
    onChange<Key extends keyof SongFilters>(key: Key, value: SongFilters[Key]): void;
    onReset(): void;
}

interface Option {
    value: string;
    text: string;
}

/**
 * Builds the filter bar once and updates it in place, so a focused dropdown
 * keeps focus while the rest of the page re-renders.
 */
export function createFilters(root: HTMLElement, handlers: FilterHandlers, words: JukeboxMode = jukeboxMode('songs')) {
    root.innerHTML = `
    <label class="filter-field">
      <span class="filter-label">${escapeHtml(t('Datum'))}</span>
      <select id="date-filter" class="field-control"></select>
    </label>
    <label id="team-field" class="filter-field">
      <span class="filter-label">${escapeHtml(words.teamLabel)}</span>
      <select id="team-filter" class="field-control"></select>
    </label>
    <div id="active-filters" class="active-filters"></div>
  `;
    const dateSelect = $('#date-filter', root) as HTMLSelectElement;
    const teamSelect = $('#team-filter', root) as HTMLSelectElement;
    const active = $('#active-filters', root);
    const teamField = $('#team-field', root);

    dateSelect.addEventListener('change', () => handlers.onChange('date', dateSelect.value || null));
    teamSelect.addEventListener('change', () => handlers.onChange('team', teamSelect.value || null));

    function setOptions(select: HTMLSelectElement, allLabel: string, options: Option[], selected: string | null): void {
        const key = options.map((option) => option.value).join('\n');
        if (select.dataset.options !== key) {
            select.dataset.options = key;
            select.replaceChildren(
                ...[{ value: '', text: allLabel }, ...options].map((option) => {
                    const element = document.createElement('option');
                    element.value = option.value;
                    element.textContent = option.text;
                    return element;
                }),
            );
        }
        select.value = selected ?? '';
    }

    return {
        update(songs: Song[], filters: SongFilters): void {
            const dates = [...new Set(songs.map((song) => song.date))].sort((a, b) => b.localeCompare(a));
            const teams = [...new Set(songs.flatMap((song) => song.team))].sort((a, b) => a.localeCompare(b, 'de'));
            setOptions(
                dateSelect,
                t('Alle Daten'),
                dates.map((date) => ({ value: date, text: formatDate(date) })),
                filters.date,
            );
            setOptions(
                teamSelect,
                words.teamAll,
                teams.map((team) => ({ value: team, text: team })),
                filters.team,
            );
            // Nothing to choose (e.g. sermons, which carry no team): no empty dropdown.
            teamField.hidden = teams.length === 0 && !filters.team;

            active.replaceChildren();
            if (filters.title) {
                const clear = textElement('button', `${words.one}: ${displayName(filters.title)} ×`, 'filter-chip');
                clear.type = 'button';
                clear.setAttribute(
                    'aria-label',
                    t('{one}-Filter {title} entfernen', { one: words.one, title: filters.title }),
                );
                clear.addEventListener('click', () => handlers.onChange('title', null));
                active.append(clear);
            }
            if (filters.date || filters.team || filters.title || filters.query) {
                const reset = textElement('button', t('Filter zurücksetzen'), 'filter-reset');
                reset.type = 'button';
                reset.addEventListener('click', handlers.onReset);
                active.append(reset);
            }
        },
    };
}
