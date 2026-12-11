import type { TimingsExport } from "../data/types";
import { normalizeGainDb } from "../lib/gain";

export const TIMINGS_COMMENT =
  "Hand-maintained song segment timings. Keys are agendaItemId. Optional gainDb (0 to -20) lowers a song's volume to even out loudness between services.";

export interface TimingDraft {
  youtubeVideoId: string;
  startSec: number | null;
  endSec: number | null;
  /** Loudness trim in dB (0 or negative); missing means 0. */
  gainDb?: number;
}

export function isCompleteDraft(
  draft: TimingDraft | null,
): draft is TimingDraft & { startSec: number; endSec: number } {
  return Boolean(
    draft &&
      draft.startSec !== null &&
      draft.endSec !== null &&
      draft.endSec > draft.startSec,
  );
}

/**
 * Range shown by the custom timeline. Only a complete, valid song range may
 * restrict it; with a single mark the whole recording must stay reachable,
 * otherwise the marks could not be corrected by seeking backwards.
 */
export function timelineRange(
  draft: TimingDraft | null,
  duration: number,
  mode: "song" | "full",
): { min: number; max: number; isSongRange: boolean } {
  if (mode === "song" && isCompleteDraft(draft)) {
    const min = Math.max(0, Math.min(draft.startSec, duration));
    const max = Math.max(min, Math.min(draft.endSec, duration));
    return { min, max, isSongRange: true };
  }
  return { min: 0, max: Math.max(0, duration), isSongRange: false };
}

/** Moves one mark; returns an error message if the result would be invalid. */
export function nudgeDraft(
  draft: TimingDraft,
  key: "startSec" | "endSec",
  offset: number,
): string | null {
  const current = draft[key];
  if (current === null) return "missing";
  const next = Math.max(0, current + offset);
  const other = key === "startSec" ? draft.endSec : draft.startSec;
  if (other !== null && (key === "startSec" ? next >= other : next <= other)) {
    return "order";
  }
  draft[key] = next;
  return null;
}

export function buildTimingExport(
  existing: TimingsExport,
  drafts: Iterable<[number, TimingDraft]>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    _comment: TIMINGS_COMMENT,
    ...existing,
  };

  for (const [agendaItemId, draft] of drafts) {
    if (draft.startSec === null && draft.endSec === null) continue;
    if (draft.startSec === null || draft.endSec === null) {
      throw new Error(`Song ${agendaItemId}: bitte Start und Ende markieren.`);
    }
    if (!draft.youtubeVideoId) {
      throw new Error(`Song ${agendaItemId}: bitte ein Video auswählen.`);
    }
    if (
      !Number.isFinite(draft.startSec) ||
      !Number.isFinite(draft.endSec) ||
      draft.startSec < 0 ||
      draft.endSec <= draft.startSec
    ) {
      throw new Error(`Song ${agendaItemId}: der Zeitbereich ist ungültig.`);
    }

    const gainDb = normalizeGainDb(draft.gainDb);
    result[String(agendaItemId)] = {
      youtubeVideoId: draft.youtubeVideoId,
      startSec: draft.startSec,
      endSec: draft.endSec,
      // No trim is the default, so it is left out of the file.
      ...(gainDb !== 0 ? { gainDb } : {}),
    };
  }

  return result;
}
