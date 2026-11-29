import { isBoundedString, isFiniteNumber, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import type { PageComment } from "./ipc-page-comments";
import { isPageComment } from "./ipc-page-comments";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const BROWSER_COMMENT_LIMITS = {
  text: 2_000,
  label: 120,
  height: 16_384,
} as const;

export const BROWSER_COMMENT_WIDTH = 360;

export interface BrowserCommentComposePresentation {
  kind: "compose";
  tabId: string;
  pinId: string;
  label: string | null;
  text: string;
  maxHeight?: number;
}

export interface BrowserCommentThreadPresentation {
  kind: "thread";
  tabId: string;
  comment: PageComment;
  number: number;
  agentName?: string | null;
  floating?: boolean;
  maxHeight?: number;
}

export interface BrowserCommentPreviewPresentation {
  kind: "preview";
  tabId: string;
  comment: PageComment;
  number: number;
  agentName?: string | null;
  maxHeight?: number;
}

export type BrowserCommentPresentation =
  | BrowserCommentComposePresentation
  | BrowserCommentThreadPresentation
  | BrowserCommentPreviewPresentation;

export type BrowserCommentAction =
  | { type: "text"; pinId: string; text: string }
  | { type: "submit"; pinId: string; text: string }
  | { type: "cancel"; pinId: string }
  | { type: "reply"; commentId: string; text: string }
  | { type: "resolve"; commentId: string; resolved: boolean }
  | { type: "edit"; commentId: string; text: string }
  | { type: "remove"; commentId: string }
  | { type: "close" };

export function browserCommentPresentationId(presentation: BrowserCommentPresentation): string {
  return presentation.kind === "compose" ? presentation.pinId : presentation.comment.id;
}

export function isBrowserCommentPresentation(value: unknown): value is BrowserCommentPresentation {
  if (!isDynamicRecord(value) || !isString(value.kind) || !isIdentifier(value.tabId)) return false;
  switch (value.kind) {
    case "compose":
      return (
        hasKnownKeys(value, ["kind", "tabId", "pinId", "label", "text", "maxHeight"]) &&
        isIdentifier(value.pinId) &&
        isNullableBoundedString(value.label, BROWSER_COMMENT_LIMITS.label) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text) &&
        isOptionalHeight(value.maxHeight)
      );
    case "thread":
      return (
        hasKnownKeys(value, ["kind", "tabId", "comment", "number", "agentName", "floating", "maxHeight"]) &&
        isPageComment(value.comment) &&
        isNumber(value.number) &&
        Number.isSafeInteger(value.number) &&
        value.number >= 0 &&
        isOptionalAgentName(value.agentName) &&
        (value.floating === undefined || isBoolean(value.floating)) &&
        isOptionalHeight(value.maxHeight)
      );
    case "preview":
      return (
        hasKnownKeys(value, ["kind", "tabId", "comment", "number", "agentName", "maxHeight"]) &&
        isPageComment(value.comment) &&
        isNumber(value.number) &&
        Number.isSafeInteger(value.number) &&
        value.number >= 0 &&
        isOptionalAgentName(value.agentName) &&
        isOptionalHeight(value.maxHeight)
      );
    default:
      return false;
  }
}

export function isBrowserCommentAction(value: unknown): value is BrowserCommentAction {
  if (!isDynamicRecord(value) || !isString(value.type)) return false;
  switch (value.type) {
    case "text":
    case "submit":
      return (
        hasOnlyKeys(value, ["type", "pinId", "text"]) &&
        isIdentifier(value.pinId) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text)
      );
    case "cancel":
      return hasOnlyKeys(value, ["type", "pinId"]) && isIdentifier(value.pinId);
    case "reply":
    case "edit":
      return (
        hasOnlyKeys(value, ["type", "commentId", "text"]) &&
        isIdentifier(value.commentId) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text)
      );
    case "resolve":
      return (
        hasOnlyKeys(value, ["type", "commentId", "resolved"]) &&
        isIdentifier(value.commentId) &&
        isBoolean(value.resolved)
      );
    case "remove":
      return hasOnlyKeys(value, ["type", "commentId"]) && isIdentifier(value.commentId);
    case "close":
      return hasOnlyKeys(value, ["type"]);
    default:
      return false;
  }
}

export function isBrowserCommentHeight(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= BROWSER_COMMENT_LIMITS.height;
}

function hasKnownKeys(value: DynamicRecord, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isOptionalHeight(value: unknown): value is number | undefined {
  return value === undefined || (isNumber(value) && Number.isFinite(value) && value >= 0);
}

function isOptionalAgentName(value: unknown): value is string | null | undefined {
  return value === undefined || isNullableBoundedString(value, BROWSER_COMMENT_LIMITS.label);
}

function hasOnlyKeys(value: DynamicRecord, keys: readonly string[]): boolean {
  const names = Object.keys(value);
  return names.length === keys.length && keys.every((key) => key in value);
}
