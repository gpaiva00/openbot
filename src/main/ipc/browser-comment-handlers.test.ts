// @vitest-environment node

import {
  BROWSER_COMMENT_WIDTH,
  type BrowserCommentAction,
  type BrowserCommentPresentation,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_ANNOTATE_MARKER_SIZE } from "../../backend/browser-annotate";
import { browserCommentLayout } from "../browser-comment-overlay";
import { browserCommentIpcHandlers } from "./browser-comment-handlers";

const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
  WebContentsView: class {},
}));

const MAIN_ID = 1;
const OVERLAY_ID = 2;
const OTHER_ID = 3;

const PRESENTATION: BrowserCommentPresentation = {
  kind: "compose",
  tabId: "tab-1",
  pinId: "pin-1",
  label: "button “Go”",
  text: "Change this button.",
};

function event(senderId: number, url = "openbot-app://app/index.html") {
  return { senderFrame: { url }, sender: { id: senderId } };
}

function register() {
  const published: Array<BrowserCommentPresentation | null> = [];
  const actions: BrowserCommentAction[] = [];
  const heights: number[] = [];
  const { browserComment } = browserCommentIpcHandlers({
    browserComment: {
      mainRendererIds: new Set([MAIN_ID]),
      overlayRendererIds: new Set([OVERLAY_ID]),
      presentation: PRESENTATION,
      publish: (presentation) =>
        Effect.sync(() => {
          published.push(presentation);
        }),
      performAction: (action) => {
        actions.push(action);
      },
      setHeight: (height) => {
        heights.push(height);
      },
    },
  });
  for (const [name, bind] of Object.entries(browserComment)) bind(`browserComment:${name}`);
  const call = (name: string, senderId: number, payload?: unknown) => {
    const listener = registrations.get(`browserComment:${name}`);
    if (!listener) throw new Error(`No handler for ${name}.`);
    return listener(event(senderId), payload);
  };
  return { published, actions, heights, call };
}

beforeEach(() => registrations.clear());

describe("browser comment handlers", () => {
  it("takes the presentation only from the main renderer", async () => {
    const { published, call } = register();
    expect(() => call("publishPresentation", OVERLAY_ID, PRESENTATION)).toThrow("outside the main renderer");
    expect(() => call("publishPresentation", OTHER_ID, PRESENTATION)).toThrow("outside the main renderer");
    await call("publishPresentation", MAIN_ID, PRESENTATION);
    await call("publishPresentation", MAIN_ID, null);
    expect(published).toEqual([PRESENTATION, null]);
  });

  it("checks the sender before it decodes the payload", () => {
    const { published, actions, heights, call } = register();
    expect(() => call("publishPresentation", OVERLAY_ID, { tabId: 1 })).toThrow("outside the main renderer");
    expect(() => call("performAction", MAIN_ID, { type: "unknown" })).toThrow("outside the browser comment overlay");
    expect(() => call("setHeight", MAIN_ID, -1)).toThrow("outside the browser comment overlay");
    expect(() => call("publishPresentation", MAIN_ID, { tabId: 1 })).toThrow("presentation is invalid");
    expect(() => call("performAction", OVERLAY_ID, { type: "unknown" })).toThrow("action is invalid");
    expect(() => call("setHeight", OVERLAY_ID, -1)).toThrow("height is invalid");
    expect([published, actions, heights]).toEqual([[], [], []]);
  });

  it("gives the presentation, the actions and the height only to the overlay", () => {
    const { actions, heights, call } = register();
    expect(() => call("getPresentation", MAIN_ID)).toThrow("outside the browser comment overlay");
    expect(call("getPresentation", OVERLAY_ID)).toEqual(PRESENTATION);
    call("performAction", OVERLAY_ID, { type: "text", pinId: "pin-1", text: "New text" });
    call("performAction", OVERLAY_ID, { type: "submit", pinId: "pin-1", text: "New text" });
    call("setHeight", OVERLAY_ID, 180);
    expect(actions).toEqual([
      { type: "text", pinId: "pin-1", text: "New text" },
      { type: "submit", pinId: "pin-1", text: "New text" },
    ]);
    expect(heights).toEqual([180]);
  });

  it("refuses extra fields, bounds and an unknown action", () => {
    const { call } = register();
    expect(() => call("publishPresentation", MAIN_ID, { ...PRESENTATION, extra: true })).toThrow(
      "presentation is invalid",
    );
    expect(() => call("publishPresentation", MAIN_ID, { ...PRESENTATION, label: "a".repeat(121) })).toThrow(
      "presentation is invalid",
    );
    expect(() => call("publishPresentation", MAIN_ID, { ...PRESENTATION, text: "a".repeat(2_001) })).toThrow(
      "presentation is invalid",
    );
    expect(() => call("publishPresentation", MAIN_ID, { ...PRESENTATION, tabId: "" })).toThrow(
      "presentation is invalid",
    );
    expect(() => call("performAction", OVERLAY_ID, { type: "text", pinId: "", text: "x" })).toThrow(
      "action is invalid",
    );
    expect(() => call("performAction", OVERLAY_ID, { type: "text", pinId: "pin-1", text: "x", extra: 1 })).toThrow(
      "action is invalid",
    );
    expect(() => call("performAction", OVERLAY_ID, { type: "cancel" })).toThrow("action is invalid");
    expect(() => call("setHeight", OVERLAY_ID, 16_385)).toThrow("height is invalid");
    expect(() => call("setHeight", OVERLAY_ID, Number.NaN)).toThrow("height is invalid");
    expect(() => call("setHeight", OVERLAY_ID, Number.POSITIVE_INFINITY)).toThrow("height is invalid");
  });

  it("rejects a renderer outside the app", () => {
    const { published } = register();
    const listener = registrations.get("browserComment:publishPresentation");
    expect(() => listener?.(event(MAIN_ID, "https://evil.example/"), PRESENTATION)).toThrow("untrusted renderer");
    expect(published).toEqual([]);
  });
});

describe("browser comment layout", () => {
  const page = { tabId: "tab-1", bounds: { x: 100, y: 50, width: 1000, height: 800 }, zoomFactor: 1 };
  const gap = Math.round((BROWSER_ANNOTATE_MARKER_SIZE / 2 + 6) * 1);

  it("opens the card at the right of the pin", () => {
    expect(browserCommentLayout(page, { x: 300, y: 200 }, { x: 0, y: 0 }, 120)).toEqual({
      x: 100 + 300 + gap,
      y: 50 + 200,
      width: BROWSER_COMMENT_WIDTH,
      height: 120,
    });
  });

  it("opens the card at the left when the right side has no room", () => {
    expect(browserCommentLayout(page, { x: 950, y: 200 }, { x: 0, y: 0 }, 120)).toEqual({
      x: 100 + 950 - gap - BROWSER_COMMENT_WIDTH,
      y: 50 + 200,
      width: BROWSER_COMMENT_WIDTH,
      height: 120,
    });
  });

  it("keeps the card inside the page vertically", () => {
    expect(browserCommentLayout(page, { x: 300, y: 790 }, { x: 0, y: 0 }, 120)).toEqual({
      x: 100 + 300 + gap,
      y: 50 + 800 - 120,
      width: BROWSER_COMMENT_WIDTH,
      height: 120,
    });
  });

  it("hides the card when the pin is outside the visible part", () => {
    expect(browserCommentLayout(page, { x: 300, y: 200 }, { x: 400, y: 0 }, 120)).toBeNull();
    expect(browserCommentLayout(page, { x: 300, y: 200 }, { x: 0, y: 300 }, 120)).toBeNull();
  });

  it("scales the point, the card and the gap with the zoom of the page", () => {
    const zoomed = { ...page, bounds: { x: 0, y: 0, width: 2000, height: 1000 }, zoomFactor: 2 };
    const scaledGap = Math.round((BROWSER_ANNOTATE_MARKER_SIZE / 2 + 6) * 2);
    expect(browserCommentLayout(zoomed, { x: 300, y: 200 }, { x: 0, y: 0 }, 100)).toEqual({
      x: 600 + scaledGap,
      y: 400,
      width: BROWSER_COMMENT_WIDTH * 2,
      height: 200,
    });
  });
});
