import { describe, expect, it } from "vitest";
import { DEFAULT_URL_STATE, parseUrlState, serializeUrlState } from "./urlState";

describe("URL state", () => {
  it("round-trips current song and filters through the hash", () => {
    const state = {
      song: 555,
      date: "2026-11-22",
      team: "Anna",
      query: "Way Maker",
      title: "Way Maker",
    };
    const hash = serializeUrlState(state);
    expect(hash).toContain("song=555");
    expect(parseUrlState(hash)).toEqual(state);
  });

  it("ignores invalid song IDs and restores default filters", () => {
    expect(parseUrlState("#song=-2&date=&team=")).toEqual(DEFAULT_URL_STATE);
    expect(serializeUrlState(DEFAULT_URL_STATE)).toBe("");
  });
});
