import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  string,
} from "./admin-wire";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const PAGE_COMMENTS_CAPABILITY = "page-comments-v1";
export const PAGE_COMMENTS_ROUTES = {
  start: "/v1/browser/comments/start",
  stop: "/v1/browser/comments/stop",
  state: "/v1/browser/comments/state",
  list: "/v1/browser/comments/list",
  listAll: "/v1/browser/comments/list-all",
  create: "/v1/browser/comments/create",
  update: "/v1/browser/comments/update",
  remove: "/v1/browser/comments/remove",
  resolve: "/v1/browser/comments/resolve",
  reply: "/v1/browser/comments/reply",
  replyUpdate: "/v1/browser/comments/reply-update",
  replyRemove: "/v1/browser/comments/reply-remove",
  markSent: "/v1/browser/comments/mark-sent",
  capture: "/v1/browser/comments/capture",
  pinRemove: "/v1/browser/comments/pin-remove",
  scroll: "/v1/browser/comments/scroll",
  hover: "/v1/browser/comments/hover",
  seen: "/v1/browser/comments/seen",
} as const;

export const PAGE_COMMENTS_MAX_IMAGE_CHARACTERS = 1_400_000;
export const PAGE_COMMENTS_HOVER_INTERVAL_MS = 80;
export const PAGE_COMMENTS_LIST_LIMIT = 200;

const COMMENT_LIMITS = {
  comments: 200,
  replies: 50,
  pages: 500,
  page: 2_048,
  text: 2_000,
  reply: 4_000,
  target: 120,
  authorName: 120,
  time: 64,
} as const;

const IMAGE_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u;
const STATES = ["draft", "sent", "resolved"] as const;
const REPLY_AUTHORS = ["agent", "user"] as const;

export interface PageCommentsWireReply {
  id: string;
  commentId: string;
  author: (typeof REPLY_AUTHORS)[number];
  authorMemberId: string | null;
  authorName: string | null;
  own: boolean;
  text: string;
  createdAt: string;
  editedAt: string | null;
}

export interface PageCommentsWireComment {
  id: string;
  agentId: string;
  page: string;
  x: number;
  y: number;
  role: string | null;
  name: string | null;
  text: string;
  state: (typeof STATES)[number];
  messageId: string | null;
  authorMemberId: string | null;
  authorName: string | null;
  own: boolean;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  replies: PageCommentsWireReply[];
}

export interface PageCommentsWirePin {
  id: string;
  x: number;
  y: number;
  role?: string;
  name?: string;
  context?: string;
}

export interface PageCommentsWireCommentPoint {
  id: string;
  x: number;
  y: number;
}

export interface PageCommentsWireState {
  active: boolean;
  paused: boolean;
  pin: PageCommentsWirePin | null;
  comments: PageCommentsWireCommentPoint[];
  page: string | null;
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface PageCommentsWireListResult {
  comments: PageCommentsWireComment[];
  more: boolean;
}

export interface PageCommentsWireListAllResult {
  comments: PageCommentsWireComment[];
  truncated: boolean;
}

const exactFields =
  (decode: AdminDecoder, ...keys: string[]): AdminDecoder =>
  (input) => {
    if (!isDynamicRecord(input) || Object.keys(input).some((key) => !keys.includes(key)))
      throw new Error("Invalid page comments request.");
    return decode(input);
  };
const point: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error("Invalid page comments point.");
  return value;
};
const finiteNumber: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid page comments number.");
  return value;
};
const originalPoint: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid page comments point.");
  return value;
};
const page: AdminDecoder = (value) => {
  if (!isString(value) || !URL.canParse(value)) throw new Error("Invalid page comments page.");
  const url = new URL(value);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    value.includes("?") ||
    value.includes("#")
  )
    throw new Error("Invalid page comments page.");
  return value;
};
const image: AdminDecoder = (value) => {
  const decoded = string(PAGE_COMMENTS_MAX_IMAGE_CHARACTERS)(value);
  if (!isString(decoded) || !IMAGE_DATA_URL.test(decoded)) throw new Error("Invalid page comments image.");
  return decoded;
};
const text = string(COMMENT_LIMITS.text);
const replyText = string(COMMENT_LIMITS.reply);
const nullableText = nullable(text);
const pin = fields({ id: identifier, x: point, y: point }, { role: text, name: text, context: string(80) });
const pinList = list(pin, 1);
const commentPoint = fields({ id: identifier, x: point, y: point });
const commentPoints = list(commentPoint, COMMENT_LIMITS.comments);
const state = fields({
  active: boolean,
  paused: boolean,
  pin: nullable(pin),
  comments: commentPoints,
  page: nullable(page),
  scrollX: finiteNumber,
  scrollY: finiteNumber,
  viewportWidth: point,
  viewportHeight: point,
});
const capture = fields({ image: nullable(image) });
const hover = fields({ commentId: nullable(identifier) });
const nullablePoint = nullable(originalPoint);
const hoverRequest = fields({ tabId: identifier, x: nullablePoint, y: nullablePoint });
const reply = fields({
  id: identifier,
  commentId: identifier,
  author: (value) => {
    if (!isString(value) || !REPLY_AUTHORS.some((author) => author === value))
      throw new Error("Invalid page comments reply author.");
    return value;
  },
  authorMemberId: nullable(identifier),
  authorName: nullable(string(COMMENT_LIMITS.authorName)),
  own: boolean,
  text: string(COMMENT_LIMITS.reply),
  createdAt: string(COMMENT_LIMITS.time),
  editedAt: nullable(string(COMMENT_LIMITS.time)),
});
const pageComment: AdminDecoder = (value) => {
  if (!isDynamicRecord(value)) throw new Error("Invalid page comments comment.");
  const decoded = fields({
    id: identifier,
    agentId: identifier,
    page: string(COMMENT_LIMITS.page),
    x: point,
    y: point,
    role: nullableText,
    name: nullableText,
    text,
    state: (input) => {
      if (!isString(input) || !STATES.some((entry) => entry === input)) throw new Error("Invalid page comments state.");
      return input;
    },
    messageId: nullable(identifier),
    authorMemberId: nullable(identifier),
    authorName: nullable(string(COMMENT_LIMITS.authorName)),
    own: boolean,
    createdAt: string(COMMENT_LIMITS.time),
    updatedAt: string(COMMENT_LIMITS.time),
    editedAt: nullable(string(COMMENT_LIMITS.time)),
    replies: list(reply, COMMENT_LIMITS.replies),
  })(value);
  if (!isDynamicRecord(decoded)) throw new Error("Invalid page comments comment.");
  return decoded;
};
const listResult: AdminDecoder = (value) => {
  if (!isDynamicRecord(value) || !Array.isArray(value.comments) || typeof value.more !== "boolean")
    throw new Error("Invalid page comments list.");
  return { comments: value.comments.map(pageComment), more: value.more };
};
const listAllResult: AdminDecoder = (value) => {
  if (!isDynamicRecord(value) || !Array.isArray(value.comments) || typeof value.truncated !== "boolean")
    throw new Error("Invalid page comments list.");
  return { comments: value.comments.map(pageComment), truncated: value.truncated };
};
const commentIds = list(identifier, COMMENT_LIMITS.comments);

export const PAGE_COMMENTS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [PAGE_COMMENTS_ROUTES.start, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), empty)],
  [PAGE_COMMENTS_ROUTES.stop, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), empty)],
  [PAGE_COMMENTS_ROUTES.state, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), state)],
  [PAGE_COMMENTS_ROUTES.list, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), listResult)],
  [
    PAGE_COMMENTS_ROUTES.listAll,
    adminRoute(
      exactFields(fields({ agentId: identifier, includeResolved: boolean }), "agentId", "includeResolved"),
      listAllResult,
    ),
  ],
  [
    PAGE_COMMENTS_ROUTES.create,
    adminRoute(
      exactFields(fields({ tabId: identifier, pinId: identifier, text }), "tabId", "pinId", "text"),
      pageComment,
    ),
  ],
  [
    PAGE_COMMENTS_ROUTES.update,
    adminRoute(exactFields(fields({ commentId: identifier, text }), "commentId", "text"), pageComment),
  ],
  [PAGE_COMMENTS_ROUTES.remove, adminRoute(exactFields(fields({ commentId: identifier }), "commentId"), empty)],
  [
    PAGE_COMMENTS_ROUTES.resolve,
    adminRoute(exactFields(fields({ commentId: identifier, resolved: boolean }), "commentId", "resolved"), pageComment),
  ],
  [
    PAGE_COMMENTS_ROUTES.reply,
    adminRoute(exactFields(fields({ commentId: identifier, text: replyText }), "commentId", "text"), pageComment),
  ],
  [
    PAGE_COMMENTS_ROUTES.replyUpdate,
    adminRoute(
      exactFields(
        fields({ commentId: identifier, replyId: identifier, text: replyText }),
        "commentId",
        "replyId",
        "text",
      ),
      pageComment,
    ),
  ],
  [
    PAGE_COMMENTS_ROUTES.replyRemove,
    adminRoute(
      exactFields(fields({ commentId: identifier, replyId: identifier }), "commentId", "replyId"),
      pageComment,
    ),
  ],
  [
    PAGE_COMMENTS_ROUTES.markSent,
    adminRoute(exactFields(fields({ commentIds, messageId: identifier }), "commentIds", "messageId"), empty),
  ],
  [PAGE_COMMENTS_ROUTES.capture, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), capture)],
  [
    PAGE_COMMENTS_ROUTES.pinRemove,
    adminRoute(exactFields(fields({ tabId: identifier, pinId: identifier }), "tabId", "pinId"), empty),
  ],
  [
    PAGE_COMMENTS_ROUTES.scroll,
    adminRoute(exactFields(fields({ tabId: identifier, commentId: identifier }), "tabId", "commentId"), empty),
  ],
  [PAGE_COMMENTS_ROUTES.hover, adminRoute(exactFields(hoverRequest, "tabId", "x", "y"), hover)],
  [PAGE_COMMENTS_ROUTES.seen, adminRoute(exactFields(fields({ commentIds }), "commentIds"), empty)],
]);

export function decodePageCommentsComment(input: unknown): PageCommentsWireComment {
  return wireComment(pageComment(input));
}

export function decodePageCommentsState(input: unknown): PageCommentsWireState {
  const decoded = state(input);
  if (!isDynamicRecord(decoded)) throw new Error("Invalid page comments state.");
  return {
    active: decoded.active === true,
    paused: decoded.paused === true,
    pin: decoded.pin === null ? null : wirePin(decoded.pin),
    comments: wireCommentPoints(decoded.comments),
    page: decoded.page === null ? null : isString(decoded.page) ? decoded.page : null,
    scrollX: Number(decoded.scrollX),
    scrollY: Number(decoded.scrollY),
    viewportWidth: Number(decoded.viewportWidth),
    viewportHeight: Number(decoded.viewportHeight),
  };
}

export function decodePageCommentsPins(input: unknown): PageCommentsWirePin[] {
  const decoded = pinList(input);
  if (!Array.isArray(decoded)) throw new Error("Invalid page comments pins.");
  return decoded.map(wirePin);
}

export function decodePageCommentsList(input: unknown): PageCommentsWireListResult {
  const decoded = listResult(input);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.comments) || typeof decoded.more !== "boolean")
    throw new Error("Invalid page comments list.");
  return { comments: decoded.comments.map((comment) => wireComment(comment)), more: decoded.more };
}

export function decodePageCommentsListAll(input: unknown): PageCommentsWireListAllResult {
  const decoded = listAllResult(input);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.comments) || typeof decoded.truncated !== "boolean")
    throw new Error("Invalid page comments list.");
  return { comments: decoded.comments.map((comment) => wireComment(comment)), truncated: decoded.truncated };
}

export function decodePageCommentsCapture(input: unknown): { image: string | null } {
  const decoded = capture(input);
  if (!isDynamicRecord(decoded)) throw new Error("Invalid page comments capture.");
  if (decoded.image === null) return { image: null };
  const value = image(decoded.image);
  if (!isString(value)) throw new Error("Invalid page comments capture.");
  return { image: value };
}

export function decodePageCommentsHover(input: unknown): { commentId: string | null } {
  const decoded = hover(input);
  if (!isDynamicRecord(decoded)) throw new Error("Invalid page comments hover.");
  return { commentId: isString(decoded.commentId) ? decoded.commentId : null };
}

export function encodePageCommentsComment(comment: PageCommentsWireComment): TeamProtocolV2Json {
  return pageComment(comment);
}

export interface PageCommentsChangedEvent {
  type: "page-comments-changed";
  agentId: string;
  page: string;
}

export function pageCommentsChangedEvent(input: unknown): PageCommentsChangedEvent | null {
  if (
    !isDynamicRecord(input) ||
    input.type !== "page-comments-changed" ||
    !isString(input.agentId) ||
    !isString(input.page)
  )
    return null;
  return { type: "page-comments-changed", agentId: input.agentId, page: input.page };
}

function wirePin(value: unknown): PageCommentsWirePin {
  if (!isDynamicRecord(value) || !isString(value.id) || typeof value.x !== "number" || typeof value.y !== "number")
    throw new Error("Invalid page comments pin.");
  return {
    id: value.id,
    x: value.x,
    y: value.y,
    ...(isString(value.role) ? { role: value.role } : {}),
    ...(isString(value.name) ? { name: value.name } : {}),
    ...(isString(value.context) ? { context: value.context } : {}),
  };
}

function wireCommentPoints(value: unknown): PageCommentsWireCommentPoint[] {
  if (!Array.isArray(value)) throw new Error("Invalid page comments markers.");
  return value.map((entry) => {
    if (!isDynamicRecord(entry) || !isString(entry.id) || typeof entry.x !== "number" || typeof entry.y !== "number")
      throw new Error("Invalid page comments marker.");
    return { id: entry.id, x: entry.x, y: entry.y };
  });
}

function wireComment(value: unknown): PageCommentsWireComment {
  if (!isDynamicRecord(value)) throw new Error("Invalid page comments comment.");
  const decoded = pageComment(value);
  if (!isDynamicRecord(decoded)) throw new Error("Invalid page comments comment.");
  return {
    id: String(decoded.id),
    agentId: String(decoded.agentId),
    page: String(decoded.page),
    x: Number(decoded.x),
    y: Number(decoded.y),
    role: decoded.role === null ? null : String(decoded.role),
    name: decoded.name === null ? null : String(decoded.name),
    text: String(decoded.text),
    state: decoded.state === "sent" ? "sent" : decoded.state === "resolved" ? "resolved" : "draft",
    messageId: decoded.messageId === null ? null : String(decoded.messageId),
    authorMemberId: decoded.authorMemberId === null ? null : String(decoded.authorMemberId),
    authorName: decoded.authorName === null ? null : String(decoded.authorName),
    own: decoded.own === true,
    createdAt: String(decoded.createdAt),
    updatedAt: String(decoded.updatedAt),
    editedAt: decoded.editedAt === null ? null : String(decoded.editedAt),
    replies: Array.isArray(decoded.replies) ? decoded.replies.map(wireReply) : [],
  };
}

function wireReply(value: unknown): PageCommentsWireReply {
  if (!isDynamicRecord(value)) throw new Error("Invalid page comments reply.");
  return {
    id: String(value.id),
    commentId: String(value.commentId),
    author: value.author === "agent" ? "agent" : "user",
    authorMemberId: value.authorMemberId === null ? null : String(value.authorMemberId),
    authorName: value.authorName === null ? null : String(value.authorName),
    own: value.own === true,
    text: String(value.text),
    createdAt: String(value.createdAt),
    editedAt: value.editedAt === null ? null : String(value.editedAt),
  };
}
