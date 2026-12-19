import type { Song } from "../data/types";
import { isPlayable } from "../lib/songs";
import { textElement } from "./dom";
import { formatDate, formatDuration, formatTeam } from "./format";
import { icon } from "./icons";

export interface SongListHandlers {
  onPlay(song: Song): void;
  onToggleVersions(song: Song): void;
  onReset(): void;
}

export interface SongListState {
  songs: Song[];
  currentId: number | null;
  titleFilter: string | null;
  hasFilters: boolean;
}

/** Re-renders the list; keyboard focus is restored to the same control afterwards. */
export function renderSongList(list: HTMLElement, state: SongListState, handlers: SongListHandlers): void {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focusKey : undefined;
  list.replaceChildren();

  if (state.songs.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.append(textElement("p", "Keine Lieder für diese Auswahl gefunden."));
    if (state.hasFilters) {
      const reset = textElement("button", "Filter zurücksetzen", "filter-reset");
      reset.type = "button";
      reset.addEventListener("click", handlers.onReset);
      empty.append(reset);
    }
    list.append(empty);
    return;
  }

  for (const song of state.songs) {
    const isCurrent = song.agendaItemId === state.currentId;
    const playable = isPlayable(song);
    const row = document.createElement("li");
    row.className = ["song-row", isCurrent ? "is-current" : "", playable ? "" : "is-unavailable"]
      .filter(Boolean)
      .join(" ");

    const main = document.createElement("button");
    main.type = "button";
    main.className = "song-main";
    main.dataset.focusKey = `play-${song.agendaItemId}`;
    main.disabled = !playable;
    if (isCurrent) main.setAttribute("aria-current", "true");
    main.setAttribute("aria-label", playable ? `${song.title} abspielen` : `${song.title}, noch keine Zeitmarke`);

    const text = document.createElement("span");
    text.className = "song-text";
    text.append(
      textElement("span", song.title, "song-title"),
      textElement("span", `${formatDate(song.date)} · ${formatTeam(song.team)}`, "song-meta"),
    );
    main.append(text);
    if (playable) {
      main.append(textElement("span", formatDuration(song.endSec - song.startSec), "song-duration"));
    } else {
      main.append(textElement("span", "Keine Zeitmarke", "no-timing"));
    }
    if (playable) main.addEventListener("click", () => handlers.onPlay(song));

    const versions = document.createElement("button");
    versions.type = "button";
    versions.className = "song-versions";
    versions.dataset.focusKey = `versions-${song.agendaItemId}`;
    versions.innerHTML = icon("versions");
    const isActive = state.titleFilter === song.title;
    versions.setAttribute("aria-pressed", String(isActive));
    versions.setAttribute("aria-label", `Alle Versionen von ${song.title} anzeigen`);
    versions.title = "Alle Versionen anzeigen";
    versions.addEventListener("click", () => handlers.onToggleVersions(song));

    row.append(main, versions);
    list.append(row);
  }

  if (focused) {
    list.querySelector<HTMLElement>(`[data-focus-key="${focused}"]`)?.focus({ preventScroll: true });
  }
}
