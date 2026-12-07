import { describe, expect, it } from "vitest";
import { areaFromElement, pickArea } from "@/lib/crew-test-feedback";

type FakeEl = {
  tagName: string;
  textContent: string;
  parentElement: FakeEl | null;
  getAttribute: (name: string) => string | null;
  closest: (selector: string) => FakeEl | null;
  chrome?: boolean;
};

function el(partial: {
  tag?: string;
  aria?: string;
  placeholder?: string;
  title?: string;
  name?: string;
  text?: string;
  parent?: FakeEl | null;
  chrome?: boolean;
}): FakeEl {
  const self: FakeEl = {
    tagName: partial.tag || "div",
    textContent: partial.text || "",
    parentElement: partial.parent || null,
    getAttribute(name: string) {
      if (name === "aria-label") return partial.aria || null;
      if (name === "placeholder") return partial.placeholder || null;
      if (name === "title") return partial.title || null;
      if (name === "name") return partial.name || null;
      return null;
    },
    closest(selector: string) {
      if (selector !== "[data-crew-test-chrome]") return null;
      let cur: FakeEl | null = self;
      while (cur) {
        if (cur.chrome) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    chrome: partial.chrome,
  };
  return self;
}

describe("pickArea", () => {
  it("uses the first short name", () => {
    expect(pickArea(["", "Search", "Employees"])).toBe("Search");
  });

  it("skips a paragraph and keeps a control name", () => {
    expect(pickArea(["x", "a".repeat(90), "Camp colour"])).toBe("Camp colour");
  });

  it("falls back to the page when nothing is named", () => {
    expect(pickArea(["", " "])).toBe("This page");
  });
});

describe("areaFromElement", () => {
  it("names the search box the tester clicked", () => {
    const search = el({ tag: "input", placeholder: "Search" });
    expect(areaFromElement(search as unknown as Element)).toBe("Search");
  });

  it("uses a parent button when the click landed on an icon", () => {
    const button = el({ tag: "button", aria: "Add multiple" });
    const icon = el({ tag: "svg", parent: button });
    expect(areaFromElement(icon as unknown as Element)).toBe("Add multiple");
  });

  it("does not label the test bar itself", () => {
    const bar = el({ tag: "div", chrome: true, text: "Test Mode" });
    const child = el({ tag: "button", text: "Comment", parent: bar });
    expect(areaFromElement(child as unknown as Element)).toBe("This page");
  });
});
