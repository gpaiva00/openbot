import { isBoundedString, isFiniteNumber, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { type DynamicRecord, isDynamicRecord, isString } from "./runtime-values";

export const BROWSER_COMMENT_LIMITS = {
  text: 2_000,
  label: 120,
  height: 16_384,
} as const;

export const BROWSER_COMMENT_WIDTH = 360;

export interface BrowserCommentPresentation {
  tabId: string;
  pinId: string;
  label: string | null;
  text: string;
}

export type BrowserCommentAction =
  | { type: "text"; pinId: string; text: string }
  | { type: "done"; pinId: string }
  | { type: "remove"; pinId: string };

export function isBrowserCommentPresentation(value: unknown): value is BrowserCommentPresentation {
  return (
    isDynamicRecord(value) &&
    hasOnlyKeys(value, ["tabId", "pinId", "label", "text"]) &&
    isIdentifier(value.tabId) &&
    isIdentifier(value.pinId) &&
    isNullableBoundedString(value.label, BROWSER_COMMENT_LIMITS.label) &&
    isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text)
  );
}

export function isBrowserCommentAction(value: unknown): value is BrowserCommentAction {
  if (!isDynamicRecord(value) || !isString(value.type)) return false;
  switch (value.type) {
    case "text":
      return (
        hasOnlyKeys(value, ["type", "pinId", "text"]) &&
        isIdentifier(value.pinId) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text)
      );
    case "done":
    case "remove":
      return hasOnlyKeys(value, ["type", "pinId"]) && isIdentifier(value.pinId);
    default:
      return false;
  }
}

export function isBrowserCommentHeight(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= BROWSER_COMMENT_LIMITS.height;
}

function hasOnlyKeys(value: DynamicRecord, keys: readonly string[]): boolean {
  const names = Object.keys(value);
  return names.length === keys.length && keys.every((key) => key in value);
}
