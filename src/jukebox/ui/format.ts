import { parseSongName } from "../../catalog/songName";

export function formatDate(date: string): string {
  const value = new Date(`${date}T12:00:00`);
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(value);
}

export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}


/** Songbook reference shown next to the plain title, e.g. "FJ1, 39" or "FJ4, 18 (dt)". */
export interface DisplayName {
  title: string;
  reference: string | null;
}

/**
 * Splits a stored song title for display only. Search, filters and URLs keep using the full
 * stored title.
 */
export function displayName(raw: string): DisplayName {
  const parsed = parseSongName(raw);
  if (!parsed.book || !parsed.number) return { title: parsed.title, reference: null };
  const language = parsed.language ? ` (${parsed.language})` : "";
  return { title: parsed.title, reference: `${parsed.book}, ${parsed.number}${language}` };
}

/** Team names, or null when the service has none (nothing is shown then). */
export function teamText(team: string[]): string | null {
  return team.length > 0 ? team.join(", ") : null;
}

/** For text put into innerHTML templates (names from settings or ChurchTools). */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
