import type { VideoInfo } from "../data/types";
import { splitLinks } from "../lib/linkify";
import { $ } from "./dom";

/** Collapsible YouTube description of the service video. Hidden when there is none. */
export function createDescription(root: HTMLElement) {
  root.innerHTML = `
    <details>
      <summary>Videobeschreibung</summary>
      <div id="description-body" class="description-body"></div>
    </details>
  `;
  const body = $("#description-body", root);
  let shownText: string | null = null;

  return {
    render(info: VideoInfo | null): void {
      const text = info?.description.trim() ?? "";
      root.hidden = text === "";
      if (text === shownText) return;
      shownText = text;
      body.replaceChildren();
      if (!text) return;

      for (const block of text.split(/\n{2,}/)) {
        const paragraph = document.createElement("p");
        for (const part of splitLinks(block)) {
          if (part.type === "text") {
            paragraph.append(part.value);
          } else {
            const link = document.createElement("a");
            link.href = part.value;
            link.textContent = part.value;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            paragraph.append(link);
          }
        }
        body.append(paragraph);
      }
    },
  };
}
