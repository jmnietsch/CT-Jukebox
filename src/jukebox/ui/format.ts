
import { locale } from "../../i18n/i18n";
export function formatDate(date: string): string {
  const value = new Date(`${date}T12:00:00`);
  return new Intl.DateTimeFormat(locale(), {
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
 * The title as listeners see it: exactly the name in ChurchTools' song database (or the
 * Ablaufpunkt), including a songbook prefix such as "FJ5, 126 - …". No church-specific
 * naming convention is parsed. `reference` stays for callers and is always null.
 */
export function displayName(raw: string): DisplayName {
  return { title: raw.normalize("NFC").trim(), reference: null };
}

/** Team names, or null when the service has none (nothing is shown then). */
export function teamText(team: string[]): string | null {
  return team.length > 0 ? team.join(", ") : null;
}

/** For text put into innerHTML templates (names from settings or ChurchTools). */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
