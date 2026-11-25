/** The spike's KV payload. Field names avoid `id` and `dataCategoryId` (KV metadata). */
export interface SpikeCounter {
    kind: 'spike-counter';
    counter: number;
    updatedBy: string;
    updatedAt: string;
}

export const SPIKE_KIND = 'spike-counter';

export function defaultCounter(): SpikeCounter {
    return { kind: SPIKE_KIND, counter: 0, updatedBy: '', updatedAt: '' };
}

/** Parses a stored JSON string; anything unexpected falls back to defaults. */
export function parseCounter(raw: unknown): SpikeCounter | null {
    if (typeof raw !== 'string') return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const p = parsed as Record<string, unknown>;
    if (p.kind !== SPIKE_KIND) return null;
    return {
        kind: SPIKE_KIND,
        counter: typeof p.counter === 'number' && Number.isFinite(p.counter) ? p.counter : 0,
        updatedBy: typeof p.updatedBy === 'string' ? p.updatedBy : '',
        updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : '',
    };
}

export function incrementCounter(current: SpikeCounter, by: string, now = new Date()): SpikeCounter {
    return { kind: SPIKE_KIND, counter: current.counter + 1, updatedBy: by, updatedAt: now.toISOString() };
}
