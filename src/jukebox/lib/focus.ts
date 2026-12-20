import { t } from "../../i18n/i18n";
import type { SegmentKind } from '../../catalog/types';
import type { Focus } from '../../store/settings';

/**
 * How the listener page speaks about what it plays, per main focus (Einstellungen →
 * Schwerpunkt). The song wording is the page's original wording.
 */
export interface FocusWords {
  /** Segment kinds listeners see. */
  kinds: readonly SegmentKind[];
  /** "Lied" / "Predigt", in running text and chips. */
  one: string;
  /** "Lieder" / "Predigten". */
  many: string;
  current: string;
  noneSelected: string;
  noneYet: string;
  noneFound: string;
  searchLabel: string;
  searchPlaceholder: string;
  previous: string;
  next: string;
  autoplayTitle: string;
  seekLabel: string;
  shortcutStep: string;
  inService: string;
  positions: string;
  list: string;
  showAll: string;
  /** Filter label and "all" option for the people, and their label in the meta line. */
  teamLabel: string;
  teamAll: string;
  teamPrefix: string;
}

export const SONG_WORDS: FocusWords = {
  kinds: ["song"],
  one: "Lied",
  many: "Lieder",
  current: "Aktueller Song",
  noneSelected: "Kein Song ausgewählt",
  noneYet: "Noch keine Lieder",
  noneFound: "Keine Lieder für diese Auswahl gefunden.",
  searchLabel: "Lieder suchen",
  searchPlaceholder: "Lied oder Team suchen",
  previous: "Vorheriger Song",
  next: "Nächster Song",
  autoplayTitle: "Autoplay: nächsten Song automatisch starten",
  seekLabel: "Position im Song",
  shortcutStep: "Song",
  inService: "Lieder in diesem Gottesdienst",
  positions: "Songpositionen",
  list: "Liederliste und Filter",
  showAll: "Wieder alle Lieder anzeigen",
  teamLabel: "Team (Vornamen)",
  teamAll: "Alle Teams",
  teamPrefix: "Team",
};

export const SERMON_WORDS: FocusWords = {
  kinds: ["sermon"],
  one: "Predigt",
  many: "Predigten",
  current: "Aktuelle Predigt",
  noneSelected: "Keine Predigt ausgewählt",
  noneYet: "Noch keine Predigten",
  noneFound: "Keine Predigten für diese Auswahl gefunden.",
  searchLabel: "Predigten suchen",
  searchPlaceholder: "Predigt oder Name suchen",
  previous: "Vorherige Predigt",
  next: "Nächste Predigt",
  autoplayTitle: "Autoplay: nächste Predigt automatisch starten",
  seekLabel: "Position in der Predigt",
  shortcutStep: "Predigt",
  inService: "Predigt in diesem Gottesdienst",
  positions: "Predigtpositionen",
  list: "Predigtliste und Filter",
  showAll: "Wieder alle Predigten anzeigen",
  teamLabel: "Predigt von",
  teamAll: "Alle",
  teamPrefix: "Predigt von",
};

/** The wording for a focus in the current language (the tables above are the German keys). */
export function focusWords(focus: Focus): FocusWords {
  const base = focus === "sermons" ? SERMON_WORDS : SONG_WORDS;
  const out = { ...base };
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === "string") (out as unknown as Record<string, string>)[key] = t(value);
  }
  return out;
}
