import type { UrlState } from '../data/types';

export const DEFAULT_URL_STATE: UrlState = {
    mode: null,
    song: null,
    date: null,
    team: null,
    query: '',
    title: null,
};

export function parseUrlState(hash: string): UrlState {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const songValue = Number(params.get('song'));
    // Hand-added segments have negative ids (catalog/types.ts manualSegmentId).
    const song = Number.isSafeInteger(songValue) && songValue !== 0 ? songValue : null;

    return {
        mode: params.get('mode') || null,
        song,
        date: params.get('date') || null,
        team: params.get('team') || null,
        query: params.get('q') || '',
        title: params.get('title') || null,
    };
}

export function serializeUrlState(state: UrlState): string {
    const params = new URLSearchParams();
    if (state.mode) params.set('mode', state.mode);
    if (state.song) params.set('song', String(state.song));
    if (state.date) params.set('date', state.date);
    if (state.team) params.set('team', state.team);
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.title) params.set('title', state.title);
    return params.size > 0 ? `#${params.toString()}` : '';
}
