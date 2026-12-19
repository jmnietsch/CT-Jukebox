import { describe, expect, it } from "vitest";
import { splitLinks } from "./linkify";

describe("splitLinks", () => {
  it("returns plain text unchanged", () => {
    expect(splitLinks("Hallo Welt")).toEqual([{ type: "text", value: "Hallo Welt" }]);
  });

  it("extracts links and keeps surrounding text", () => {
    expect(splitLinks("Mehr auf https://example.org/geben und fertig")).toEqual([
      { type: "text", value: "Mehr auf " },
      { type: "link", value: "https://example.org/geben" },
      { type: "text", value: " und fertig" },
    ]);
  });

  it("leaves trailing punctuation outside the link", () => {
    expect(splitLinks("Siehe (https://example.org).")).toEqual([
      { type: "text", value: "Siehe (" },
      { type: "link", value: "https://example.org" },
      { type: "text", value: ")." },
    ]);
  });

  it("does not turn other schemes into links", () => {
    expect(splitLinks("javascript:alert(1) ftp://x")).toEqual([
      { type: "text", value: "javascript:alert(1) ftp://x" },
    ]);
  });
});
