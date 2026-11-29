import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";

export const BROWSER_ANNOTATE_MAX_ANCHOR_CHARACTERS = 1_500;
export const BROWSER_ANNOTATE_ANCHOR_STEPS = 12;

export interface BrowserAnnotateAnchor {
  selector: string;
  fx: number;
  fy: number;
}

export function isBrowserAnnotateAnchor(value: unknown): value is BrowserAnnotateAnchor {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).length === 3 &&
    isString(value.selector) &&
    value.selector.length > 0 &&
    value.selector.length <= BROWSER_ANNOTATE_MAX_ANCHOR_CHARACTERS &&
    !value.selector.includes("\u0000") &&
    isNumber(value.fx) &&
    Number.isFinite(value.fx) &&
    value.fx >= 0 &&
    value.fx <= 1 &&
    isNumber(value.fy) &&
    Number.isFinite(value.fy) &&
    value.fy >= 0 &&
    value.fy <= 1
  );
}

export function parseBrowserAnnotateAnchor(value: string | null): BrowserAnnotateAnchor | null {
  if (value === null || value.length > BROWSER_ANNOTATE_MAX_ANCHOR_CHARACTERS * 2) return null;
  try {
    const parsed = JSON.parse(value);
    return isBrowserAnnotateAnchor(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function serializeBrowserAnnotateAnchor(anchor: BrowserAnnotateAnchor | null): string | null {
  if (!anchor || !isBrowserAnnotateAnchor(anchor)) return null;
  return JSON.stringify(anchor);
}
