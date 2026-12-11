import { describe, expect, it } from "vitest";
import { buildTimingExport, nudgeDraft, timelineRange } from "./timings";

describe("timelineRange", () => {
  it("keeps the whole recording reachable while marks are incomplete", () => {
    // Regression: a start mark alone used to raise the timeline minimum,
    // making it impossible to seek back and correct the start.
    const draft = { youtubeVideoId: "v", startSec: 600, endSec: null };
    expect(timelineRange(draft, 3000, "song")).toEqual({ min: 0, max: 3000, isSongRange: false });
  });

  it("limits to the song only when both marks are valid", () => {
    const draft = { youtubeVideoId: "v", startSec: 600, endSec: 800 };
    expect(timelineRange(draft, 3000, "song")).toEqual({ min: 600, max: 800, isSongRange: true });
    expect(timelineRange(draft, 3000, "full").isSongRange).toBe(false);
  });
});

describe("nudgeDraft", () => {
  it("moves marks and refuses to cross the other mark", () => {
    const draft = { youtubeVideoId: "v", startSec: 10, endSec: 20 };
    expect(nudgeDraft(draft, "startSec", 5)).toBeNull();
    expect(draft.startSec).toBe(15);
    expect(nudgeDraft(draft, "startSec", 5)).toBe("order");
    expect(nudgeDraft(draft, "endSec", -5)).toBe("order");
    expect(draft).toMatchObject({ startSec: 15, endSec: 20 });
  });

  it("reports a missing mark", () => {
    expect(nudgeDraft({ youtubeVideoId: "v", startSec: null, endSec: null }, "endSec", 5)).toBe("missing");
  });
});

describe("buildTimingExport", () => {
  it("preserves existing timings and adds complete edits", () => {
    const output = buildTimingExport(
      { "100": { youtubeVideoId: "old-video", startSec: 10, endSec: 20 } },
      [[200, { youtubeVideoId: "new-video", startSec: 30, endSec: 50 }]],
    );
    expect(output).toMatchObject({
      "100": { youtubeVideoId: "old-video", startSec: 10, endSec: 20 },
      "200": { youtubeVideoId: "new-video", startSec: 30, endSec: 50 },
    });
  });

  it("writes a loudness trim only when there is one", () => {
    const output = buildTimingExport({}, [
      [1, { youtubeVideoId: "v", startSec: 10, endSec: 20, gainDb: -6.3 }],
      [2, { youtubeVideoId: "v", startSec: 10, endSec: 20, gainDb: 0 }],
      [3, { youtubeVideoId: "v", startSec: 10, endSec: 20 }],
    ]);
    expect(output["1"]).toEqual({ youtubeVideoId: "v", startSec: 10, endSec: 20, gainDb: -6.5 });
    expect(output["2"]).not.toHaveProperty("gainDb");
    expect(output["3"]).not.toHaveProperty("gainDb");
  });

  it("keeps the trim of songs that were not edited", () => {
    const output = buildTimingExport(
      { "100": { youtubeVideoId: "old", startSec: 10, endSec: 20, gainDb: -4 } },
      [],
    );
    expect(output["100"]).toEqual({ youtubeVideoId: "old", startSec: 10, endSec: 20, gainDb: -4 });
  });

  it("rejects incomplete or reversed marks", () => {
    expect(() => buildTimingExport({}, [
      [200, { youtubeVideoId: "video", startSec: 30, endSec: null }],
    ])).toThrow(/Start und Ende/);
    expect(() => buildTimingExport({}, [
      [200, { youtubeVideoId: "video", startSec: 50, endSec: 30 }],
    ])).toThrow(/ungültig/);
  });
});
