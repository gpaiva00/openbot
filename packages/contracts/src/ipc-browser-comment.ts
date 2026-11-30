import { isBoundedString, isFiniteNumber, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import type { PageComment, PageCommentState } from "./ipc-page-comments";
import { isPageComment, PAGE_COMMENT_LIMITS, PAGE_COMMENT_STATES } from "./ipc-page-comments";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const BROWSER_COMMENT_LIMITS = {
  text: 2_000,
  label: 120,
  height: 16_384,
  avatarUrl: 4_096,
  avatarSeed: 128,
  context: 80,
} as const;

export const BROWSER_COMMENT_WIDTH = 360;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;

export interface BrowserCommentAvatar {
  url?: string | null;
  seed?: string;
  hue?: number | null;
  color?: string | null;
}

export interface BrowserCommentAuthor {
  name: string;
  avatar?: BrowserCommentAvatar | null;
}

export interface BrowserCommentComposePresentation {
  kind: "compose";
  tabId: string;
  pinId: string;
  label: string | null;
  text: string;
  agentName?: string | null;
  agentAvatar?: BrowserCommentAvatar | null;
  author?: BrowserCommentAuthor | null;
  accent?: string | null;
  sendToAgent?: boolean;
  maxHeight?: number;
}

export interface BrowserCommentThreadPresentation {
  kind: "thread";
  tabId: string;
  comment: PageComment;
  number: number;
  agentName?: string | null;
  agentAvatar?: BrowserCommentAvatar | null;
  author?: BrowserCommentAuthor | null;
  accent?: string | null;
  floating?: boolean;
  sendToAgent?: boolean;
  maxHeight?: number;
}

export interface BrowserCommentPreviewPresentation {
  kind: "preview";
  tabId: string;
  comment: PageComment;
  number: number;
  agentName?: string | null;
  agentAvatar?: BrowserCommentAvatar | null;
  author?: BrowserCommentAuthor | null;
  accent?: string | null;
  maxHeight?: number;
}

export interface BrowserCommentListRow {
  id: string;
  number: number;
  page: string;
  authorName?: string | null | undefined;
  own?: boolean | undefined;
  text: string;
  state: PageCommentState;
  replies: number;
  createdAt: string;
  onPage: boolean;
  answered: boolean;
  hasNewReply: boolean;
}

export interface BrowserCommentListPresentation {
  kind: "list";
  tabId: string;
  rows: BrowserCommentListRow[];
  agentName?: string | null;
  agentAvatar?: BrowserCommentAvatar | null;
  author?: BrowserCommentAuthor | null;
  accent?: string | null;
  truncated?: boolean;
  scope?: "page" | "all";
  includeResolved?: boolean;
  selectedId?: string | null;
  maxHeight?: number;
}

export type BrowserCommentPresentation =
  | BrowserCommentComposePresentation
  | BrowserCommentThreadPresentation
  | BrowserCommentPreviewPresentation
  | BrowserCommentListPresentation;

export type BrowserCommentAction =
  | { type: "text"; pinId: string; text: string }
  | { type: "submit"; pinId: string; text: string }
  | { type: "cancel"; pinId: string }
  | { type: "reply"; commentId: string; text: string }
  | { type: "resolve"; commentId: string; resolved: boolean }
  | { type: "edit"; commentId: string; text: string }
  | { type: "editReply"; commentId: string; replyId: string; text: string }
  | { type: "removeReply"; commentId: string; replyId: string }
  | { type: "remove"; commentId: string }
  | { type: "panelFilter"; scope: "page" | "all"; includeResolved: boolean }
  | { type: "select"; commentId: string }
  | { type: "sendToAgent"; value: boolean }
  | { type: "sendComment"; commentId: string }
  | { type: "sendDrafts" }
  | { type: "close" };

export function browserCommentPresentationId(presentation: BrowserCommentPresentation): string {
  if (presentation.kind === "compose") return presentation.pinId;
  if (presentation.kind === "list") return "list";
  return presentation.comment.id;
}

export function isBrowserCommentPresentation(value: unknown): value is BrowserCommentPresentation {
  if (!isDynamicRecord(value) || !isString(value.kind) || !isIdentifier(value.tabId)) return false;
  switch (value.kind) {
    case "compose":
      return (
        hasKnownKeys(value, [
          "kind",
          "tabId",
          "pinId",
          "label",
          "text",
          "agentName",
          "agentAvatar",
          "author",
          "accent",
          "sendToAgent",
          "maxHeight",
        ]) &&
        isIdentifier(value.pinId) &&
        isNullableBoundedString(value.label, BROWSER_COMMENT_LIMITS.label) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text) &&
        isOptionalAgentName(value.agentName) &&
        isOptionalAvatar(value.agentAvatar) &&
        isOptionalAuthor(value.author) &&
        isOptionalAccent(value.accent) &&
        (value.sendToAgent === undefined || isBoolean(value.sendToAgent)) &&
        isOptionalHeight(value.maxHeight)
      );
    case "thread":
      return (
        hasKnownKeys(value, [
          "kind",
          "tabId",
          "comment",
          "number",
          "agentName",
          "agentAvatar",
          "author",
          "accent",
          "floating",
          "sendToAgent",
          "maxHeight",
        ]) &&
        isPageComment(value.comment) &&
        isNumber(value.number) &&
        Number.isSafeInteger(value.number) &&
        value.number >= 0 &&
        isOptionalAgentName(value.agentName) &&
        isOptionalAvatar(value.agentAvatar) &&
        isOptionalAuthor(value.author) &&
        isOptionalAccent(value.accent) &&
        (value.floating === undefined || isBoolean(value.floating)) &&
        (value.sendToAgent === undefined || isBoolean(value.sendToAgent)) &&
        isOptionalHeight(value.maxHeight)
      );
    case "preview":
      return (
        hasKnownKeys(value, [
          "kind",
          "tabId",
          "comment",
          "number",
          "agentName",
          "agentAvatar",
          "author",
          "accent",
          "maxHeight",
        ]) &&
        isPageComment(value.comment) &&
        isNumber(value.number) &&
        Number.isSafeInteger(value.number) &&
        value.number >= 0 &&
        isOptionalAgentName(value.agentName) &&
        isOptionalAvatar(value.agentAvatar) &&
        isOptionalAuthor(value.author) &&
        isOptionalAccent(value.accent) &&
        isOptionalHeight(value.maxHeight)
      );
    case "list":
      return (
        hasKnownKeys(value, [
          "kind",
          "tabId",
          "rows",
          "agentName",
          "agentAvatar",
          "author",
          "accent",
          "truncated",
          "scope",
          "includeResolved",
          "selectedId",
          "maxHeight",
        ]) &&
        isListRows(value.rows) &&
        isOptionalAgentName(value.agentName) &&
        isOptionalAvatar(value.agentAvatar) &&
        isOptionalAuthor(value.author) &&
        isOptionalAccent(value.accent) &&
        (value.truncated === undefined || isBoolean(value.truncated)) &&
        (value.scope === undefined || value.scope === "page" || value.scope === "all") &&
        (value.includeResolved === undefined || isBoolean(value.includeResolved)) &&
        (value.selectedId === undefined || value.selectedId === null || isIdentifier(value.selectedId)) &&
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
    case "editReply":
      return (
        hasOnlyKeys(value, ["type", "commentId", "replyId", "text"]) &&
        isIdentifier(value.commentId) &&
        isIdentifier(value.replyId) &&
        isBoundedString(value.text, BROWSER_COMMENT_LIMITS.text)
      );
    case "removeReply":
      return (
        hasOnlyKeys(value, ["type", "commentId", "replyId"]) &&
        isIdentifier(value.commentId) &&
        isIdentifier(value.replyId)
      );
    case "resolve":
      return (
        hasOnlyKeys(value, ["type", "commentId", "resolved"]) &&
        isIdentifier(value.commentId) &&
        isBoolean(value.resolved)
      );
    case "remove":
      return hasOnlyKeys(value, ["type", "commentId"]) && isIdentifier(value.commentId);
    case "panelFilter":
      return (
        hasOnlyKeys(value, ["type", "scope", "includeResolved"]) &&
        (value.scope === "page" || value.scope === "all") &&
        isBoolean(value.includeResolved)
      );
    case "select":
      return hasOnlyKeys(value, ["type", "commentId"]) && isIdentifier(value.commentId);
    case "sendToAgent":
      return hasOnlyKeys(value, ["type", "value"]) && isBoolean(value.value);
    case "sendComment":
      return hasOnlyKeys(value, ["type", "commentId"]) && isIdentifier(value.commentId);
    case "sendDrafts":
      return hasOnlyKeys(value, ["type"]);
    case "close":
      return hasOnlyKeys(value, ["type"]);
    default:
      return false;
  }
}

export function isBrowserCommentHeight(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= BROWSER_COMMENT_LIMITS.height;
}

function isListRows(value: unknown): value is BrowserCommentListRow[] {
  return (
    Array.isArray(value) &&
    value.length <= 200 &&
    value.every((entry) => {
      if (!isDynamicRecord(entry)) return false;
      if (
        !hasKnownKeys(entry, [
          "id",
          "number",
          "page",
          "text",
          "state",
          "replies",
          "createdAt",
          "onPage",
          "answered",
          "hasNewReply",
          "authorName",
          "own",
        ])
      )
        return false;
      return (
        isIdentifier(entry.id) &&
        isNumber(entry.number) &&
        Number.isSafeInteger(entry.number) &&
        entry.number >= 0 &&
        isBoundedString(entry.page, 2_048) &&
        entry.page.length > 0 &&
        isBoundedString(entry.text, BROWSER_COMMENT_LIMITS.text) &&
        PAGE_COMMENT_STATES.some((state) => state === entry.state) &&
        isNumber(entry.replies) &&
        Number.isSafeInteger(entry.replies) &&
        entry.replies >= 0 &&
        isBoundedString(entry.createdAt, 64) &&
        isBoolean(entry.onPage) &&
        isBoolean(entry.answered) &&
        isBoolean(entry.hasNewReply) &&
        (entry.authorName === undefined || isNullableBoundedString(entry.authorName, PAGE_COMMENT_LIMITS.authorName)) &&
        (entry.own === undefined || isBoolean(entry.own))
      );
    })
  );
}

function isOptionalAccent(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || (isString(value) && HEX_COLOR.test(value));
}

function isOptionalAvatar(value: unknown): value is BrowserCommentAvatar | null | undefined {
  if (value === undefined || value === null) return true;
  if (!isDynamicRecord(value)) return false;
  if (!hasKnownKeys(value, ["url", "seed", "hue", "color"])) return false;
  if (
    value.url !== undefined &&
    value.url !== null &&
    (!isString(value.url) || value.url.length === 0 || value.url.length > BROWSER_COMMENT_LIMITS.avatarUrl)
  )
    return false;
  if (
    value.seed !== undefined &&
    (!isString(value.seed) || value.seed.length === 0 || value.seed.length > BROWSER_COMMENT_LIMITS.avatarSeed)
  )
    return false;
  if (value.hue !== undefined && value.hue !== null && !isNumber(value.hue)) return false;
  if (value.color !== undefined && value.color !== null && !isOptionalAccent(value.color)) return false;
  return true;
}

function isOptionalAuthor(value: unknown): value is BrowserCommentAuthor | null | undefined {
  if (value === undefined || value === null) return true;
  return (
    isDynamicRecord(value) &&
    hasKnownKeys(value, ["name", "avatar"]) &&
    isBoundedString(value.name, BROWSER_COMMENT_LIMITS.label) &&
    value.name.trim().length > 0 &&
    isOptionalAvatar(value.avatar)
  );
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
