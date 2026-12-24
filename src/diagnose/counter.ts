/**
 * What the storage test writes. Field names avoid `id` and `dataCategoryId` (KV metadata).
 * The stored values keep the name "spike" so existing installations reuse their test entry.
 */
export interface TestCounter {
    kind: 'spike-counter';
    counter: number;
    updatedBy: string;
    updatedAt: string;
}

export const TEST_KIND = 'spike-counter';

export function defaultCounter(): TestCounter {
    return { kind: TEST_KIND, counter: 0, updatedBy: '', updatedAt: '' };
}

/** Parses a stored JSON string; anything unexpected falls back to defaults. */
export function parseCounter(raw: unknown): TestCounter | null {
    if (typeof raw !== 'string') return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const p = parsed as Record<string, unknown>;
    if (p.kind !== TEST_KIND) return null;
    return {
        kind: TEST_KIND,
        counter: typeof p.counter === 'number' && Number.isFinite(p.counter) ? p.counter : 0,
        updatedBy: typeof p.updatedBy === 'string' ? p.updatedBy : '',
        updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : '',
    };
}

export function incrementCounter(current: TestCounter, by: string, now = new Date()): TestCounter {
    return { kind: TEST_KIND, counter: current.counter + 1, updatedBy: by, updatedAt: now.toISOString() };
}
