import { PAGE_COMMENT_LIMITS, type PageComment, type PageCommentReply } from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import {
  decodePageComment,
  decodePageCommentChange,
  decodePageCommentList,
  decodePageCommentListAll,
  decodePageCommentPages,
} from "./page-comment-decoding";

const REPLY: PageCommentReply = {
  id: "reply-1",
  commentId: "comment-1",
  author: "user",
  authorMemberId: null,
  authorName: null,
  text: "Done 界",
  createdAt: "2026-11-02T10:00:00.000Z",
  editedAt: null,
};

const COMMENT: PageComment = {
  id: "comment-1",
  agentId: "chief",
  page: "https://shop.example/orders",
  x: 12.5,
  y: 640,
  role: "button",
  name: "Buy 界",
  anchor: null,
  text: "Change this.",
  state: "sent",
  messageId: "message-1",
  authorMemberId: null,
  authorName: null,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  editedAt: "2026-11-02T09:30:00.000Z",
  replies: [REPLY],
};

describe("Page comment decoding", () => {
  it("keeps a comment, its replies and its page counts", () => {
    expect(decodePageComment(COMMENT)).toEqual(COMMENT);
    expect(decodePageComment(COMMENT)).toEqual(decodePageComment(structuredClone(COMMENT)));
    expect(
      decodePageCommentPages([
        { page: COMMENT.page, counts: { draft: 1, sent: 2, resolved: 0 }, updatedAt: COMMENT.updatedAt },
      ]),
    ).toEqual([{ page: COMMENT.page, counts: { draft: 1, sent: 2, resolved: 0 }, updatedAt: COMMENT.updatedAt }]);
    expect(decodePageCommentChange({ agentId: "chief", page: COMMENT.page })).toEqual({
      agentId: "chief",
      page: COMMENT.page,
    });
    expect(decodePageCommentListAll({ comments: [COMMENT], truncated: true })).toEqual({
      comments: [COMMENT],
      truncated: true,
    });
  });

  it("keeps a reply of the agent or of the person", () => {
    expect(decodePageComment({ ...COMMENT, replies: [{ ...REPLY, author: "agent" }] }).replies[0]?.author).toBe(
      "agent",
    );
    expect(() => decodePageComment({ ...COMMENT, replies: [{ ...REPLY, author: "computer" }] })).toThrow(
      "Invalid page comment response.",
    );
  });

  it.each([
    ["no page", { ...COMMENT, page: "" }],
    ["a negative point", { ...COMMENT, x: -1 }],
    ["an infinite point", { ...COMMENT, y: Number.POSITIVE_INFINITY }],
    ["a state outside the checked set", { ...COMMENT, state: "archived" }],
    ["a message id of the wrong type", { ...COMMENT, messageId: 1 }],
    ["a role over the limit", { ...COMMENT, role: "界".repeat(PAGE_COMMENT_LIMITS.target + 1) }],
    ["an anchor over the limit", { ...COMMENT, anchor: "a".repeat(PAGE_COMMENT_LIMITS.anchor + 1) }],
    ["an empty note", { ...COMMENT, text: "" }],
    ["an extra field", { ...COMMENT, pinId: "pin-1" }],
    ["a missing reply list", { ...COMMENT, replies: undefined }],
    ["a missing edit time", { ...COMMENT, editedAt: undefined }],
    ["a reply without an edit time", { ...COMMENT, replies: [{ ...REPLY, editedAt: undefined }] }],
    ["a reply of a missing comment", { ...COMMENT, replies: [{ ...REPLY, commentId: "" }] }],
  ])("refuses %s", (_label, value) => {
    expect(() => decodePageComment(value)).toThrow("Invalid page comment response.");
  });

  it("refuses a list or a page list over its limit", () => {
    expect(() => decodePageCommentList(Array.from({ length: 2 }, () => COMMENT))).not.toThrow();
    expect(() =>
      decodePageCommentList(Array.from({ length: PAGE_COMMENT_LIMITS.commentsPerPage + 1 }, () => COMMENT)),
    ).toThrow("Invalid page comment list response.");
    expect(() =>
      decodePageComment({
        ...COMMENT,
        replies: Array.from({ length: PAGE_COMMENT_LIMITS.repliesPerComment + 1 }, () => REPLY),
      }),
    ).toThrow("Invalid page comment response.");
    expect(() =>
      decodePageCommentPages(
        Array.from({ length: PAGE_COMMENT_LIMITS.pagesPerAgent + 1 }, () => ({
          page: COMMENT.page,
          counts: { draft: 0, sent: 0, resolved: 0 },
          updatedAt: COMMENT.updatedAt,
        })),
      ),
    ).toThrow("Invalid page comment pages response.");
    expect(() => decodePageCommentChange({ agentId: "chief" })).toThrow("Invalid page comment change.");
    expect(() => decodePageCommentChange({ agentId: "chief", page: COMMENT.page, extra: 1 })).toThrow(
      "Invalid page comment change.",
    );
    expect(() => decodePageCommentListAll({ comments: [COMMENT], truncated: "yes" })).toThrow(
      "Invalid page comment list all response.",
    );
  });
});
