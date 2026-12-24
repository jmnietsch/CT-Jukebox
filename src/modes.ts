import type { SegmentKind } from './catalog/types';
import { t } from './i18n/i18n';

/*
 * The modes of the jukebox: what listeners can choose between (songs, sermons). This is the one
 * place that defines them. The Einstellungen offer every mode in this list, the listener page
 * shows a switch when more than one is enabled, and the Verwaltung shows the marking status per
 * enabled mode. Setup, recordings, time marks, catalog, rights and backup are shared.
 *
 * To add a mode, add an entry to MODE_LIST and its English texts to i18n/en.ts. The segment
 * kinds are those the editor sets (catalog/types.ts); they are in the catalog already, so
 * nothing has to be published again.
 */

/** A mode with its wording. The texts are German here, which is also their translation key. */
interface ModeDefinition {
    /** Stored in the settings and part of links (#mode=…): never change it. */
    id: string;
    /** Segment kinds listeners see in this mode. */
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
    /** Verwaltung: step label, and the status of a service whose segments are not all marked. */
    markStep: string;
    /** With {timed} and {count}. */
    openCount: string;
    /** Instead of openCount when the service has only one such segment. */
    openOne?: string;
    /** Status when the Ablauf has no such segment; left out: nothing to do for the service. */
    noneInPlan?: string;
    /** Note on a service with an unmarked segment while this mode is off; left out: no note. */
    noteWhenOff?: string;
}

const MODE_LIST = [
    {
        id: 'songs',
        kinds: ['song'],
        one: 'Lied',
        many: 'Lieder',
        current: 'Aktueller Song',
        noneSelected: 'Kein Song ausgewählt',
        noneYet: 'Noch keine Lieder',
        noneFound: 'Keine Lieder für diese Auswahl gefunden.',
        searchLabel: 'Lieder suchen',
        searchPlaceholder: 'Lied oder Team suchen',
        previous: 'Vorheriger Song',
        next: 'Nächster Song',
        autoplayTitle: 'Autoplay: nächsten Song automatisch starten',
        seekLabel: 'Position im Song',
        shortcutStep: 'Song',
        inService: 'Lieder in diesem Gottesdienst',
        positions: 'Songpositionen',
        list: 'Liederliste und Filter',
        showAll: 'Wieder alle Lieder anzeigen',
        teamLabel: 'Team (Vornamen)',
        teamAll: 'Alle Teams',
        teamPrefix: 'Team',
        markStep: 'Lieder markieren',
        openCount: '{timed} von {count} Liedern markiert',
    },
    {
        id: 'sermons',
        kinds: ['sermon'],
        one: 'Predigt',
        many: 'Predigten',
        current: 'Aktuelle Predigt',
        noneSelected: 'Keine Predigt ausgewählt',
        noneYet: 'Noch keine Predigten',
        noneFound: 'Keine Predigten für diese Auswahl gefunden.',
        searchLabel: 'Predigten suchen',
        searchPlaceholder: 'Predigt oder Name suchen',
        previous: 'Vorherige Predigt',
        next: 'Nächste Predigt',
        autoplayTitle: 'Autoplay: nächste Predigt automatisch starten',
        seekLabel: 'Position in der Predigt',
        shortcutStep: 'Predigt',
        inService: 'Predigt in diesem Gottesdienst',
        positions: 'Predigtpositionen',
        list: 'Predigtliste und Filter',
        showAll: 'Wieder alle Predigten anzeigen',
        teamLabel: 'Predigt von',
        teamAll: 'Alle',
        teamPrefix: 'Predigt von',
        markStep: 'Predigten markieren',
        openCount: '{timed} von {count} Predigten markiert',
        openOne: 'Predigt nicht markiert',
        noneInPlan: 'Keine Predigt im Ablauf',
        noteWhenOff: 'Predigt ohne Zeitmarke',
    },
] as const satisfies readonly ModeDefinition[];

export type ModeId = (typeof MODE_LIST)[number]['id'];

export interface JukeboxMode extends ModeDefinition {
    id: ModeId;
}

/** All modes, in the order listeners see them. */
export const MODE_IDS: readonly ModeId[] = MODE_LIST.map((mode) => mode.id);

export function isModeId(value: unknown): value is ModeId {
    return (MODE_IDS as readonly unknown[]).includes(value);
}

/** The mode with its texts in the current language. */
export function jukeboxMode(id: ModeId): JukeboxMode {
    const mode = MODE_LIST.find((entry) => entry.id === id)!;
    const texts = Object.entries(mode).filter(([key, value]) => key !== 'id' && typeof value === 'string');
    return { ...mode, ...Object.fromEntries(texts.map(([key, value]) => [key, t(value as string)])) };
}

/** What listeners can choose from: at least one mode, and the one the page starts with. */
export interface ModeOffer {
    modes: ModeId[];
    start: ModeId;
}

/**
 * Reads the offer from the settings or the published site info. `focus` is the start mode and,
 * as in 1.0.0, the only one when there is no `modes` list. Ids this version doesn't know are
 * ignored, so data from a newer version still works.
 */
export function modeOffer(
    stored: { focus?: unknown; modes?: unknown } | null | undefined,
    fallback: ModeId,
): ModeOffer {
    const listed: readonly unknown[] = Array.isArray(stored?.modes) ? stored.modes : [];
    const modes = MODE_IDS.filter((id) => listed.includes(id));
    const start = isModeId(stored?.focus) ? stored.focus : fallback;
    if (modes.length === 0) return { modes: [start], start };
    return { modes, start: modes.includes(start) ? start : modes[0] };
}

/** The offer as it is stored: `modes` only when there is a choice, so 1.0.0 data stays as it is. */
export function storedOffer(offer: ModeOffer): { focus: ModeId; modes?: ModeId[] } {
    return offer.modes.length > 1 ? { focus: offer.start, modes: offer.modes } : { focus: offer.start };
}
