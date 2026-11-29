import { BROWSER_ANNOTATE_MAX_PINS } from "@openbot/contracts/team-protocol/browser-annotate-v1";
import { describe, expect, it } from "vitest";
import {
  ANNOTATE_TEXT_CHARACTERS,
  addAnnotatePin,
  annotatePagePathChanged,
  annotatePageUrl,
  withoutAnnotatePin,
} from "./browser-annotate";
import { stepText } from "./user-browsing-log";

const pin = (id: string) => ({ id, x: 12, y: 34 });

describe("annotatePageUrl", () => {
  it("gives the page without its credentials, query and hash", () => {
    expect(annotatePageUrl("https://user:secret@shop.example/orders?token=SECRET#part")).toBe(
      "https://shop.example/orders",
    );
    expect(annotatePageUrl("http://shop.example:8080/a/b?x=1")).toBe("http://shop.example:8080/a/b");
  });

  it("gives no page for a scheme, an address or a host that the agent may not read", () => {
    for (const value of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "about:blank",
      "shop.example",
      "data:text/html,x",
    ])
      expect(annotatePageUrl(value)).toBeNull();
  });
});

describe("annotate text", () => {
  it("keeps a name on one line and cuts it at 120 characters", () => {
    const name = stepText("Export the orders\nof the week   now ", ANNOTATE_TEXT_CHARACTERS);
    expect(name).toBe("Export the orders of the week now");
    const long = stepText("Long label ".repeat(40), ANNOTATE_TEXT_CHARACTERS);
    expect(long).toHaveLength(ANNOTATE_TEXT_CHARACTERS);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("Long label Long label")).toBe(true);
  });
});

describe("addAnnotatePin", () => {
  it("keeps at most 20 pins", () => {
    let pins: ReturnType<typeof pin>[] = [];
    for (let index = 0; index < BROWSER_ANNOTATE_MAX_PINS; index += 1) {
      const added = addAnnotatePin(pins, pin(`pin-${index}`));
      if (!added) throw new Error("A pin under the limit was refused.");
      pins = added;
    }
    expect(pins).toHaveLength(BROWSER_ANNOTATE_MAX_PINS);
    expect(addAnnotatePin(pins, pin("pin-20"))).toBeNull();
  });
});

describe("withoutAnnotatePin", () => {
  it("removes one pin and keeps the order of the others", () => {
    const pins = [pin("pin-1"), pin("pin-2"), pin("pin-3")];
    expect(withoutAnnotatePin(pins, "pin-2").map((entry) => entry.id)).toEqual(["pin-1", "pin-3"]);
  });

  it("keeps every pin for an unknown id", () => {
    const pins = [pin("pin-1"), pin("pin-2")];
    expect(withoutAnnotatePin(pins, "pin-9")).toEqual(pins);
  });
});

describe("annotatePagePathChanged", () => {
  it("keeps the pins of the same page when only the query or the hash changes", () => {
    expect(annotatePagePathChanged("https://shop.example/orders", "https://shop.example/orders?tab=2")).toBe(false);
    expect(annotatePagePathChanged("https://shop.example/orders?tab=2", "https://shop.example/orders#top")).toBe(false);
  });

  it("drops the pins of another origin or path", () => {
    expect(annotatePagePathChanged("https://shop.example/orders", "https://shop.example/cart")).toBe(true);
    expect(annotatePagePathChanged("https://shop.example/orders", "https://other.example/orders")).toBe(true);
  });

  it("drops the pins when the previous page cannot be read", () => {
    expect(annotatePagePathChanged("about:blank", "https://shop.example/orders")).toBe(true);
    expect(annotatePagePathChanged("https://shop.example/orders", "")).toBe(true);
  });
});
