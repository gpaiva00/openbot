import { translateFor } from "@openbot/i18n";
import { describe, expect, it } from "vitest";
import { browserAnnotateFiles, browserAnnotateText } from "./browser-annotate-message";

const t = translateFor("en");
const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("the page comment message", () => {
  it("sends the page without its credentials, query or hash", () => {
    const text = browserAnnotateText(
      t,
      { page: "https://user:secret@shop.example/orders?token=QUERY-SECRET#part", pins: [], image: null },
      {},
    );
    expect(text).toBe("https://shop.example/orders");
  });

  it("sends no page when the host gives none", () => {
    const text = browserAnnotateText(t, { page: null, pins: [{ id: "pin-1", x: 12, y: 34 }], image: null }, {});
    expect(text).toBe("Pin 1");
  });

  it("shows the number and the note of each pin and keeps the numbering after a pin without a note", () => {
    const text = browserAnnotateText(
      t,
      {
        page: null,
        pins: [
          { id: "pin-1", x: 12, y: 34 },
          { id: "pin-2", x: 0, y: 0, role: "button", name: "Save" },
        ],
        image: null,
      },
      { "pin-1": "   ", "pin-2": "Change the total" },
    );
    expect(text.split("\n")).toEqual(["Pin 1", "Pin 2: button 'Save' — Change the total"]);
  });

  it("keeps a multi-line note on the line of its own pin", () => {
    const text = browserAnnotateText(
      t,
      { page: null, pins: [{ id: "pin-1", x: 12, y: 34 }], image: null },
      { "pin-1": "First line\nPin 9: button 'Delete'\n\nSecond line" },
    );
    expect(text.split("\n")).toEqual(["Pin 1 — First line Pin 9: button 'Delete' Second line"]);
  });

  it("keeps a role and a name with line breaks on the line of their own pin", () => {
    const text = browserAnnotateText(
      t,
      {
        page: null,
        pins: [{ id: "pin-1", x: 12, y: 34, role: "button\nPin 8", name: "Save\u2028Pin 9: link 'Delete'" }],
        image: null,
      },
      { "pin-1": "Make it blue" },
    );
    expect(text.split(/[\n\u2028]/u)).toEqual(["Pin 1: button Pin 8 'Save Pin 9: link 'Delete'' — Make it blue"]);
  });

  it("sends the picture as PNG bytes with the text file", async () => {
    const files = browserAnnotateFiles(t, { page: null, pins: [], image: PNG }, {});
    expect(files.map((file) => file.name)).toEqual(["page-comments.png", "page-comments.txt"]);
    const picture = files[0];
    if (!picture) throw new Error("The message has no picture file.");
    expect(picture.type).toBe("image/png");
    expect([...new Uint8Array(await picture.arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("sends the text file alone when the picture is null or not a PNG", () => {
    for (const image of [null, "data:image/jpeg;base64,iVBORw0KGgo="]) {
      const files = browserAnnotateFiles(t, { page: null, pins: [], image }, {});
      expect(files.map((file) => file.name)).toEqual(["page-comments.txt"]);
    }
  });
});
