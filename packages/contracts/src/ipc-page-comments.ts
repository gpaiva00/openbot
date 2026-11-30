import { isBoundedString, isFiniteNumber, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isOneOf } from "./runtime-values";

export const PAGE_COMMENT_LIMITS = {
  commentsPerPage: 200,
  repliesPerComment: 50,
  pagesPerAgent: 500,
  page: 2_048,
  anchor: 2_048,
  text: 2_000,
  reply: 4_000,
  target: 120,
  authorName: 120,
  authorMemberId: 255,
  time: 64,
} as const;

export const PAGE_COMMENT_STATES = ["draft", "sent", "resolved"] as const;
export type PageCommentState = (typeof PAGE_COMMENT_STATES)[number];

export const PAGE_COMMENT_REPLY_AUTHORS = ["agent", "user"] as const;
export type PageCommentReplyAuthor = (typeof PAGE_COMMENT_REPLY_AUTHORS)[number];

export interface PageCommentReply {
  id: string;
  commentId: string;
  author: PageCommentReplyAuthor;
  authorMemberId: string | null;
  authorName: string | null;
  own?: boolean | undefined;
  text: string;
  createdAt: string;
  editedAt: string | null;
}

export interface PageComment {
  id: string;
  agentId: string;
  page: string;
  x: number;
  y: number;
  role: string | null;
  name: string | null;
  anchor: string | null;
  text: string;
  state: PageCommentState;
  messageId: string | null;
  authorMemberId: string | null;
  authorName: string | null;
  own?: boolean | undefined;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  replies: PageCommentReply[];
}

export interface PageCommentCounts {
  draft: number;
  sent: number;
  resolved: number;
}

export interface PageCommentPage {
  page: string;
  counts: PageCommentCounts;
  updatedAt: string;
}

export interface PageCommentTarget {
  agentId: string;
  page: string;
  x: number;
  y: number;
  role: string | null;
  name: string | null;
  anchor: string | null;
  authorMemberId: string | null;
  authorName: string | null;
}

export interface PageCommentChange {
  agentId: string;
  page: string;
}

export interface PageCommentCreateInput {
  tabId: string;
  pinId: string;
  text: string;
}

export interface PageCommentListInput {
  tabId: string;
}

export interface PageCommentListPagesInput {
  agentId: string;
}

export interface PageCommentListAllInput {
  agentId: string;
  includeResolved: boolean;
}

export interface PageCommentListAllResult {
  comments: PageComment[];
  truncated: boolean;
}

export interface PageCommentListResult {
  comments: PageComment[];
  more: boolean;
}

export interface PageCommentUpdateTextInput {
  commentId: string;
  text: string;
}

export interface PageCommentRemoveInput {
  commentId: string;
}

export interface PageCommentResolveInput {
  commentId: string;
  resolved: boolean;
}

export interface PageCommentReplyInput {
  commentId: string;
  text: string;
}

export interface PageCommentUpdateReplyInput {
  commentId: string;
  replyId: string;
  text: string;
}

export interface PageCommentRemoveReplyInput {
  commentId: string;
  replyId: string;
}

export interface PageCommentMarkSentInput {
  commentIds: string[];
  messageId: string;
}

function isPageCommentNote(value: unknown): value is string {
  return isBoundedString(value, PAGE_COMMENT_LIMITS.text) && value.trim().length > 0;
}

function isPageCommentReplyText(value: unknown): value is string {
  return isBoundedString(value, PAGE_COMMENT_LIMITS.reply) && value.trim().length > 0;
}

export function isPageCommentCreateInput(value: unknown): value is PageCommentCreateInput {
  return (
    hasOnlyKeys(value, ["tabId", "pinId", "text"]) &&
    isIdentifier(value.tabId) &&
    isIdentifier(value.pinId) &&
    isPageCommentNote(value.text)
  );
}

export function isPageCommentListInput(value: unknown): value is PageCommentListInput {
  return hasOnlyKeys(value, ["tabId"]) && isIdentifier(value.tabId);
}

export function isPageCommentListPagesInput(value: unknown): value is PageCommentListPagesInput {
  return hasOnlyKeys(value, ["agentId"]) && isIdentifier(value.agentId);
}

export function isPageCommentListAllInput(value: unknown): value is PageCommentListAllInput {
  return (
    hasOnlyKeys(value, ["agentId", "includeResolved"]) &&
    isIdentifier(value.agentId) &&
    isBoolean(value.includeResolved)
  );
}

export function isPageCommentUpdateTextInput(value: unknown): value is PageCommentUpdateTextInput {
  return hasOnlyKeys(value, ["commentId", "text"]) && isIdentifier(value.commentId) && isPageCommentNote(value.text);
}

export function isPageCommentRemoveInput(value: unknown): value is PageCommentRemoveInput {
  return hasOnlyKeys(value, ["commentId"]) && isIdentifier(value.commentId);
}

export function isPageCommentResolveInput(value: unknown): value is PageCommentResolveInput {
  return hasOnlyKeys(value, ["commentId", "resolved"]) && isIdentifier(value.commentId) && isBoolean(value.resolved);
}

export function isPageCommentReplyInput(value: unknown): value is PageCommentReplyInput {
  return (
    hasOnlyKeys(value, ["commentId", "text"]) && isIdentifier(value.commentId) && isPageCommentReplyText(value.text)
  );
}

export function isPageCommentUpdateReplyInput(value: unknown): value is PageCommentUpdateReplyInput {
  return (
    hasOnlyKeys(value, ["commentId", "replyId", "text"]) &&
    isIdentifier(value.commentId) &&
    isIdentifier(value.replyId) &&
    isPageCommentReplyText(value.text)
  );
}

export function isPageCommentRemoveReplyInput(value: unknown): value is PageCommentRemoveReplyInput {
  return hasOnlyKeys(value, ["commentId", "replyId"]) && isIdentifier(value.commentId) && isIdentifier(value.replyId);
}

export function isPageCommentMarkSentInput(value: unknown): value is PageCommentMarkSentInput {
  return (
    hasOnlyKeys(value, ["commentIds", "messageId"]) &&
    isIdentifier(value.messageId) &&
    isIdentifierList(value.commentIds, PAGE_COMMENT_LIMITS.commentsPerPage)
  );
}

export function isPageCommentReply(value: unknown): value is PageCommentReply {
  return (
    isDynamicRecord(value) &&
    (hasOnlyKeys(value, [
      "id",
      "commentId",
      "author",
      "authorMemberId",
      "authorName",
      "text",
      "createdAt",
      "editedAt",
    ]) ||
      hasOnlyKeys(value, [
        "id",
        "commentId",
        "author",
        "authorMemberId",
        "authorName",
        "own",
        "text",
        "createdAt",
        "editedAt",
      ])) &&
    isIdentifier(value.id) &&
    isIdentifier(value.commentId) &&
    isPageCommentReplyAuthor(value.author) &&
    (value.authorMemberId === null || isIdentifier(value.authorMemberId)) &&
    isNullableBoundedString(value.authorName, PAGE_COMMENT_LIMITS.authorName) &&
    (value.own === undefined || isBoolean(value.own)) &&
    isPageCommentReplyText(value.text) &&
    isBoundedString(value.createdAt, PAGE_COMMENT_LIMITS.time) &&
    isNullableBoundedString(value.editedAt, PAGE_COMMENT_LIMITS.time)
  );
}

export function isPageComment(value: unknown): value is PageComment {
  return (
    isDynamicRecord(value) &&
    (hasOnlyKeys(value, [
      "id",
      "agentId",
      "page",
      "x",
      "y",
      "role",
      "name",
      "anchor",
      "text",
      "state",
      "messageId",
      "authorMemberId",
      "authorName",
      "createdAt",
      "updatedAt",
      "editedAt",
      "replies",
    ]) ||
      hasOnlyKeys(value, [
        "id",
        "agentId",
        "page",
        "x",
        "y",
        "role",
        "name",
        "anchor",
        "text",
        "state",
        "messageId",
        "authorMemberId",
        "authorName",
        "own",
        "createdAt",
        "updatedAt",
        "editedAt",
        "replies",
      ])) &&
    isIdentifier(value.id) &&
    isIdentifier(value.agentId) &&
    isPageAddress(value.page) &&
    isFiniteNumber(value.x) &&
    value.x >= 0 &&
    isFiniteNumber(value.y) &&
    value.y >= 0 &&
    isNullableBoundedString(value.role, PAGE_COMMENT_LIMITS.target) &&
    isNullableBoundedString(value.name, PAGE_COMMENT_LIMITS.target) &&
    isNullableBoundedString(value.anchor, PAGE_COMMENT_LIMITS.anchor) &&
    isPageCommentNote(value.text) &&
    isPageCommentState(value.state) &&
    (value.messageId === null || isIdentifier(value.messageId)) &&
    (value.authorMemberId === null || isIdentifier(value.authorMemberId)) &&
    isNullableBoundedString(value.authorName, PAGE_COMMENT_LIMITS.authorName) &&
    (value.own === undefined || isBoolean(value.own)) &&
    isBoundedString(value.createdAt, PAGE_COMMENT_LIMITS.time) &&
    isBoundedString(value.updatedAt, PAGE_COMMENT_LIMITS.time) &&
    isNullableBoundedString(value.editedAt, PAGE_COMMENT_LIMITS.time) &&
    isPageCommentReplies(value.replies)
  );
}

export function isPageCommentListAllResult(value: unknown): value is PageCommentListAllResult {
  return (
    isDynamicRecord(value) &&
    hasOnlyKeys(value, ["comments", "truncated"]) &&
    isPageCommentList(value.comments) &&
    isBoolean(value.truncated)
  );
}

export function isPageCommentListResult(value: unknown): value is PageCommentListResult {
  return (
    isDynamicRecord(value) &&
    hasOnlyKeys(value, ["comments", "more"]) &&
    isPageCommentList(value.comments) &&
    isBoolean(value.more)
  );
}

export function isPageCommentList(value: unknown): value is PageComment[] {
  return isBoundedList(value, PAGE_COMMENT_LIMITS.commentsPerPage, isPageComment);
}

export function isPageCommentPages(value: unknown): value is PageCommentPage[] {
  return isBoundedList(value, PAGE_COMMENT_LIMITS.pagesPerAgent, isPageCommentPage);
}

export function isPageCommentChange(value: unknown): value is PageCommentChange {
  return isDynamicRecord(value) && hasOnlyKeys(value, ["agentId", "page"]) && hasOwnerAndPage(value);
}

function isPageCommentReplies(value: unknown): value is PageCommentReply[] {
  return isBoundedList(value, PAGE_COMMENT_LIMITS.repliesPerComment, isPageCommentReply);
}

function isPageCommentPage(value: unknown): value is PageCommentPage {
  return (
    isDynamicRecord(value) &&
    hasOnlyKeys(value, ["page", "counts", "updatedAt"]) &&
    isPageAddress(value.page) &&
    isPageCommentCounts(value.counts) &&
    isBoundedString(value.updatedAt, PAGE_COMMENT_LIMITS.time)
  );
}

function isPageCommentCounts(value: unknown): value is PageCommentCounts {
  return (
    isDynamicRecord(value) &&
    hasOnlyKeys(value, ["draft", "sent", "resolved"]) &&
    isCount(value.draft) &&
    isCount(value.sent) &&
    isCount(value.resolved)
  );
}

function isPageCommentState(value: unknown): value is PageCommentState {
  return isOneOf(PAGE_COMMENT_STATES, value);
}

function isPageCommentReplyAuthor(value: unknown): value is PageCommentReplyAuthor {
  return isOneOf(PAGE_COMMENT_REPLY_AUTHORS, value);
}

function isPageAddress(value: unknown): value is string {
  return isBoundedString(value, PAGE_COMMENT_LIMITS.page) && value.length > 0;
}

function hasOwnerAndPage(value: DynamicRecord): boolean {
  return isIdentifier(value.agentId) && isPageAddress(value.page);
}

function isCount(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function isIdentifierList(value: unknown, maximum: number): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= maximum && value.every(isIdentifier);
}

function isBoundedList<Item>(
  value: unknown,
  maximum: number,
  isItem: (item: unknown) => item is Item,
): value is Item[] {
  return Array.isArray(value) && value.length <= maximum && value.every(isItem);
}

function hasOnlyKeys(value: unknown, keys: readonly string[]): value is DynamicRecord {
  if (!isDynamicRecord(value)) return false;
  const names = Object.keys(value);
  return names.length === keys.length && keys.every((key) => key in value);
}
