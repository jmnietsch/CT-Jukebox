// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { createDescription } from "./description";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("section");
  document.body.replaceChildren(root);
});
const body = () => root.querySelector("#description-body")!;

describe("createDescription", () => {
  /**
   * Claim: The description card is hidden when there is no (or only blank) description, and
   * a blank description after a real one hides the card and removes the old text.
   * Checks: root.hidden for null; then after rendering real text (visible, one paragraph) and
   * then whitespace-only text: root.hidden true, body has no children and no text.
   */
  it("hides itself without a description", () => {
    const description = createDescription(root);
    description.render(null);
    expect(root.hidden).toBe(true);
    description.render({ title: "t", description: "Echter Text" });
    expect(root.hidden).toBe(false);
    expect(body().querySelectorAll("p")).toHaveLength(1);
    description.render({ title: "t", description: "  \n " });
    expect(root.hidden).toBe(true);
    expect(body().children).toHaveLength(0);
    expect(body().textContent).toBe("");
  });

  /**
   * Claim: Blank lines split the text into paragraphs and URLs become safe external links.
   * Checks: paragraph texts, the link's href/target/rel, and that markup in the text stays plain text.
   */
  it("renders paragraphs with safe links", () => {
    const description = createDescription(root);
    description.render({ title: "t", description: "Hallo <b>Welt</b>\n\nMehr: https://example.org/x ok" });
    expect(root.hidden).toBe(false);
    const paragraphs = [...body().querySelectorAll("p")];
    expect(paragraphs.map((p) => p.textContent)).toEqual(["Hallo <b>Welt</b>", "Mehr: https://example.org/x ok"]);
    expect(body().querySelector("b")).toBeNull();
    const link = paragraphs[1].querySelector("a")!;
    expect([link.getAttribute("href"), link.target, link.rel]).toEqual(["https://example.org/x", "_blank", "noopener noreferrer"]);
  });

  /**
   * Claim: Rendering the same text again leaves the existing content in place (an expanded
   * card is not rebuilt); new text replaces it.
   * Checks: identity of the first paragraph across renders with same and different text.
   */
  it("keeps content for unchanged text", () => {
    const description = createDescription(root);
    description.render({ title: "t", description: "A" });
    const first = body().querySelector("p");
    description.render({ title: "other", description: "A" });
    expect(body().querySelector("p")).toBe(first);
    description.render({ title: "t", description: "B" });
    expect(body().querySelector("p")?.textContent).toBe("B");
  });
});
