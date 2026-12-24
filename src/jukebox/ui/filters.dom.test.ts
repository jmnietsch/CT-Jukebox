// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song, SongFilters } from '../data/types';
import { createFilters } from './filters';

function song(agendaItemId: number, date: string, team: string[]): Song {
    return {
        agendaItemId,
        title: `Lied ${agendaItemId}`,
        ccli: null,
        date,
        eventId: agendaItemId,
        team,
        position: 1,
        youtubeVideoId: 'vid',
        startSec: 0,
        endSec: 10,
        gainDb: 0,
    };
}
const SONGS = [song(1, '2026-01-04', ['Zoe', 'Ärne']), song(2, '2026-03-01', ['Anna']), song(3, '2026-01-04', ['Zoe'])];
const NONE: SongFilters = { date: null, team: null, query: '', title: null };

let root: HTMLElement;
beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
});
const setup = () => {
    const handlers = { onChange: vi.fn(), onReset: vi.fn() };
    return { handlers, filters: createFilters(root, handlers) };
};
const options = (id: string) =>
    [...root.querySelectorAll<HTMLOptionElement>(`#${id} option`)].map((o) => [o.value, o.textContent]);

describe('createFilters', () => {
    /**
     * Claim: The date dropdown lists each date once, newest first, formatted in German; the team
     * dropdown lists each name once in German alphabetical order (Ä next to A).
     * Checks: value/text pairs of all options of #date-filter and #team-filter.
     */
    it('builds sorted, de-duplicated date and team options', () => {
        setup().filters.update(SONGS, NONE);
        expect(options('date-filter')).toEqual([
            ['', 'Alle Daten'],
            ['2026-03-01', '01. März 2026'],
            ['2026-01-04', '04. Januar 2026'],
        ]);
        expect(options('team-filter')).toEqual([
            ['', 'Alle Teams'],
            ['Anna', 'Anna'],
            ['Ärne', 'Ärne'],
            ['Zoe', 'Zoe'],
        ]);
    });

    /**
     * Claim: Choosing a date or team reports it, and choosing "Alle …" reports null.
     * Checks: onChange arguments after change events on both dropdowns.
     */
    it('reports dropdown changes, empty choice as null', () => {
        const { handlers, filters } = setup();
        filters.update(SONGS, NONE);
        const date = root.querySelector<HTMLSelectElement>('#date-filter')!;
        const team = root.querySelector<HTMLSelectElement>('#team-filter')!;
        date.value = '2026-01-04';
        date.dispatchEvent(new Event('change'));
        team.value = 'Zoe';
        team.dispatchEvent(new Event('change'));
        date.value = '';
        date.dispatchEvent(new Event('change'));
        expect(handlers.onChange.mock.calls).toEqual([
            ['date', '2026-01-04'],
            ['team', 'Zoe'],
            ['date', null],
        ]);
    });

    /**
     * Claim: The dropdowns show the active filter values.
     * Checks: select values after update with date and team set.
     */
    it('shows the selected filters', () => {
        setup().filters.update(SONGS, { ...NONE, date: '2026-01-04', team: 'Anna' });
        expect(root.querySelector<HTMLSelectElement>('#date-filter')!.value).toBe('2026-01-04');
        expect(root.querySelector<HTMLSelectElement>('#team-filter')!.value).toBe('Anna');
    });

    /**
     * Claim: Updating with the same songs keeps the existing option elements (so an open,
     * focused dropdown is not rebuilt), while a different song set rebuilds them.
     * Checks: identity of the first date option across updates.
     */
    it('does not rebuild options when they are unchanged', () => {
        const { filters } = setup();
        filters.update(SONGS, NONE);
        const first = root.querySelector('#date-filter option');
        filters.update(SONGS, { ...NONE, query: 'x' });
        expect(root.querySelector('#date-filter option')).toBe(first);
        filters.update(SONGS.slice(0, 1), NONE); // only one date left
        expect(root.querySelector('#date-filter option')).not.toBe(first);
    });

    /**
     * Claim: Without active filters there is no reset button; with any single filter (date,
     * team, song title or only a search query) "Filter zurücksetzen" appears and calls onReset.
     * Checks: #active-filters is empty for no filters; a .filter-reset exists for each of
     * {date}, {team}, {title} and {query} set alone; reset text and onReset after click.
     */
    it('offers reset only when a filter is active', () => {
        const { handlers, filters } = setup();
        filters.update(SONGS, NONE);
        expect(root.querySelector('#active-filters')!.children).toHaveLength(0);
        const single: Array<Partial<SongFilters>> = [
            { date: '2026-01-04' },
            { team: 'Zoe' },
            { title: 'Lied 1' },
            { query: 'gott' },
        ];
        for (const filter of single) {
            filters.update(SONGS, { ...NONE, ...filter });
            expect(root.querySelector('#active-filters .filter-reset'), JSON.stringify(filter)).not.toBeNull();
        }
        filters.update(SONGS, { ...NONE, query: 'gott' });
        const reset = root.querySelector<HTMLButtonElement>('#active-filters .filter-reset')!;
        expect(reset.textContent).toBe('Filter zurücksetzen');
        reset.click();
        expect(handlers.onReset).toHaveBeenCalledTimes(1);
    });

    /**
     * Claim: An active song (versions) filter shows a chip with the display title that clears
     * the filter.
     * Checks: chip text (title exactly as stored), and onChange("title", null) on click.
     */
    it('shows a removable chip for the song filter', () => {
        const { handlers, filters } = setup();
        filters.update(SONGS, { ...NONE, title: 'FJ1, 039 - Du bist heilig' });
        const chip = root.querySelector<HTMLButtonElement>('#active-filters .filter-chip')!;
        expect(chip.textContent).toBe('Lied: FJ1, 039 - Du bist heilig ×');
        chip.click();
        expect(handlers.onChange).toHaveBeenCalledExactlyOnceWith('title', null);
    });
});
