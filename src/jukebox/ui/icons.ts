/** Inline SVG icons (24x24 grid). Decorative: buttons carry their own aria-label. */
const PATHS = {
  play: '<path class="icon-fill" d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.5-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5Z"/>',
  pause: '<path class="icon-fill" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>',
  previous: '<path class="icon-fill" d="M6 5h2v14H6zM19 5.7v12.6a.7.7 0 0 1-1.1.6L9.6 12.6a.7.7 0 0 1 0-1.2l8.3-6.3a.7.7 0 0 1 1.1.6Z"/>',
  next: '<path class="icon-fill" d="M16 5h2v14h-2zM5 5.7v12.6a.7.7 0 0 0 1.1.6l8.3-6.3a.7.7 0 0 0 0-1.2L6.1 5.1A.7.7 0 0 0 5 5.7Z"/>',
  shuffle: '<path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/>',
  repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  muted: '<path d="M11 5 6 9H3v6h3l5 4V5ZM22 9l-6 6M16 9l6 6"/>',
  versions: '<path d="M12 3 3 8l9 5 9-5-9-5ZM3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path class="icon-fill" d="M12 3a9 9 0 0 1 0 18Z"/>',
  bars: '<path d="M6 20V10M12 20V4M18 20v-7"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): string {
  return `<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">${PATHS[name]}</svg>`;
}
