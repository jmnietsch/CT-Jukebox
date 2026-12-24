import { locale } from '../../i18n/i18n';

/**
 * Per-song loudness trim. The YouTube embed only accepts a volume of 0-100, so a
 * song can be made quieter but never louder than the player's full volume. The
 * trim is therefore stored as a gain in dB that is never above 0.
 */
export const MIN_GAIN_DB = -20;
export const MAX_GAIN_DB = 0;

/** Clamps to the usable range and rounds to 0.5 dB; non-numbers mean "no trim". */
export function normalizeGainDb(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
    const rounded = Math.round(value * 2) / 2;
    const clamped = Math.min(MAX_GAIN_DB, Math.max(MIN_GAIN_DB, rounded));
    // Avoid -0, which would show up as "-0" in the UI and JSON.
    return clamped === 0 ? 0 : clamped;
}

export function gainToFactor(gainDb: number): number {
    return 10 ** (normalizeGainDb(gainDb) / 20);
}

/** Player volume (0-100) for the volume the listener chose and the song's trim. */
export function effectiveVolume(userVolume: number, gainDb: number): number {
    const wanted = Math.min(100, Math.max(0, userVolume));
    if (wanted === 0) return 0;
    // The player only knows whole percent; never round an audible volume down to silence.
    return Math.max(1, Math.round(wanted * gainToFactor(gainDb)));
}

export function formatGainDb(gainDb: number): string {
    const value = normalizeGainDb(gainDb);
    if (value === 0) return '0 dB';
    return `−${Math.abs(value).toLocaleString(locale(), { minimumFractionDigits: 1 })} dB`;
}
