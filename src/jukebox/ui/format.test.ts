import { describe, expect, it } from "vitest";
import { displayName, teamText } from "./format";

describe("displayName", () => {
  it("splits the songbook reference from the title", () => {
    expect(displayName("FJ1, 039 - Bald schon kann es sein")).toEqual({
      title: "Bald schon kann es sein",
      reference: "FJ1, 39",
    });
  });

  it("keeps variant letters and language markers in the reference", () => {
    expect(displayName("FJ4, 018 (dt) - Führ mich an dein Kreuz")).toEqual({
      title: "Führ mich an dein Kreuz",
      reference: "FJ4, 18 (dt)",
    });
    expect(displayName("FJ5, 38b - Komm heute zum Vater").reference).toBe("FJ5, 38b");
  });

  it("leaves titles without a songbook alone", () => {
    expect(displayName("Way Maker")).toEqual({ title: "Way Maker", reference: null });
  });
});

describe("teamText", () => {
  it("joins names and hides an empty team", () => {
    expect(teamText(["David", "Jonas"])).toBe("David, Jonas");
    expect(teamText([])).toBeNull();
  });
});
