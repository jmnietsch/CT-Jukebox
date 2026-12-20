import { describe, expect, it } from "vitest";
import { displayName, teamText } from "./format";

describe("displayName", () => {
  /** Claim: titles are shown exactly as stored in ChurchTools, songbook prefix included. */
  it("shows the stored name unchanged", () => {
    expect(displayName("FJ1, 039 - Bald schon kann es sein")).toEqual({ title: "FJ1, 039 - Bald schon kann es sein", reference: null });
    expect(displayName(" Way Maker ")).toEqual({ title: "Way Maker", reference: null });
  });
});

describe("teamText", () => {
  it("joins names and hides an empty team", () => {
    expect(teamText(["David", "Jonas"])).toBe("David, Jonas");
    expect(teamText([])).toBeNull();
  });
});
