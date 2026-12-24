export interface Song {
  agendaItemId: number;
  /** Segment kind from the catalog (catalog/types.ts SegmentKind); the prototype only had songs. */
  kind?: "song" | "instrumental" | "presentation" | "sermon" | "reading";
  title: string;
  ccli: string | null;
  date: string;
  eventId: number;
  team: string[];
  position: number;
  youtubeVideoId: string | null;
  startSec: number | null;
  endSec: number | null;
  /** Loudness trim in dB (0 or negative), see lib/gain.ts. */
  gainDb: number;
}

export interface VideoInfo {
  title: string;
  description: string;
}

/** videoId -> info, from data/video_descriptions.json */
export type VideoDescriptions = Record<string, VideoInfo>;

export interface SongFilters {
  date: string | null;
  team: string | null;
  query: string;
  title: string | null;
}

export interface UrlState extends SongFilters {
  /** Id of the mode (modes.ts) as it stands in the link; null when there is only one. */
  mode: string | null;
  song: number | null;
}

export interface SongsExport {
  services: Array<{
    eventId: number;
    date: string;
    team: string[];
    youtubeVideoId?: string | null;
    songs: Array<{
      position: number;
      agendaItemId: number;
      title: string;
      ccli: string | null;
    }>;
  }>;
}

export interface TimingsExport {
  [agendaItemId: string]: {
    youtubeVideoId: string;
    startSec: number;
    endSec: number;
    /** Optional loudness trim in dB; missing means 0. */
    gainDb?: number;
  };
}
