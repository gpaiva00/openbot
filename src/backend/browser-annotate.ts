import type { BrowserAnnotatePin } from "@openbot/contracts/ipc";

export const ANNOTATE_TEXT_CHARACTERS = 120;
export const BROWSER_ANNOTATE_MARKER_SIZE = 26;
export const BROWSER_ANNOTATE_CONTEXT_CHARACTERS = 80;
export const BROWSER_ANNOTATE_MAX_PINS = 20;

export interface BrowserAnnotateRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserAnnotateTarget {
  role: string;
  name?: string;
}

export function annotateMarkerBox(point: { x: number; y: number }, size = BROWSER_ANNOTATE_MARKER_SIZE) {
  return { x: point.x, y: point.y - size, width: size, height: size };
}

export function annotateMarkerContains(
  point: { x: number; y: number },
  target: { x: number; y: number },
  size = BROWSER_ANNOTATE_MARKER_SIZE,
): boolean {
  const tolerance = 5;
  return (
    target.x >= point.x - tolerance &&
    target.x <= point.x + size + tolerance &&
    target.y >= point.y - size - tolerance &&
    target.y <= point.y + tolerance
  );
}

export function addAnnotatePin(
  pins: readonly BrowserAnnotatePin[],
  pin: BrowserAnnotatePin,
): BrowserAnnotatePin[] | null {
  if (pins.length >= BROWSER_ANNOTATE_MAX_PINS) return null;
  return [...pins, pin];
}

export function withoutAnnotatePin(pins: readonly BrowserAnnotatePin[], pinId: string): BrowserAnnotatePin[] {
  return pins.filter((pin) => pin.id !== pinId);
}

export function annotatePageUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

export function annotatePagePathChanged(previous: string, next: string): boolean {
  let before: URL;
  let after: URL;
  try {
    before = new URL(previous);
    after = new URL(next);
  } catch {
    return true;
  }
  return before.origin !== after.origin || before.pathname !== after.pathname;
}
