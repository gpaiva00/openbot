import type { PageComment } from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import { replyPageCommentsToolSchema } from "../openbot-tools";
import { pageCommentReplyRefusal, pageCommentReplyStatus } from "./page-comment-replies";

const comment: PageComment = {
  id: "comment-1",
  agentId: "chief",
  page: "https://shop.example/orders",
  x: 12,
  y: 34,
  role: "button",
  name: "Buy",
  anchor: null,
  text: "Change this.",
  state: "sent",
  messageId: "message-1",
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  replies: [],
};

describe("page comment replies", () => {
  it("gives the status for an own comment, a foreign comment, an unknown comment and a full thread", () => {
    expect(pageCommentReplyStatus(comment, "chief", true)).toBe("replied");
    expect(pageCommentReplyStatus(comment, "chief", false)).toBe("not-added");
    expect(pageCommentReplyStatus(comment, "other", true)).toBe("not-found");
    expect(pageCommentReplyStatus(null, "chief", true)).toBe("not-found");
  });

  it("refuses an external chat before a channel and allows a side thread", () => {
    expect(pageCommentReplyRefusal({ external: true, channel: true })).toBe("external");
    expect(pageCommentReplyRefusal({ external: false, channel: true })).toBe("channel");
    expect(pageCommentReplyRefusal({ external: false, channel: false })).toBeNull();
  });

  it("accepts 1 to 20 replies with a text of 1 to 4,000 characters", () => {
    expect(
      replyPageCommentsToolSchema.safeParse({ replies: [{ commentId: "comment-1", text: "Done." }] }).success,
    ).toBe(true);
    expect(
      replyPageCommentsToolSchema.safeParse({
        replies: Array.from({ length: 20 }, (_, index) => ({ commentId: `comment-${index}`, text: "Done." })),
      }).success,
    ).toBe(true);
    expect(replyPageCommentsToolSchema.safeParse({ replies: [] }).success).toBe(false);
    expect(
      replyPageCommentsToolSchema.safeParse({
        replies: Array.from({ length: 21 }, (_, index) => ({ commentId: `comment-${index}`, text: "Done." })),
      }).success,
    ).toBe(false);
    expect(replyPageCommentsToolSchema.safeParse({ replies: [{ commentId: "comment-1", text: "   " }] }).success).toBe(
      false,
    );
    expect(
      replyPageCommentsToolSchema.safeParse({ replies: [{ commentId: "comment-1", text: "x".repeat(4_001) }] }).success,
    ).toBe(false);
    expect(
      replyPageCommentsToolSchema.safeParse({ replies: [{ commentId: "comment-1", text: "Done.", extra: true }] })
        .success,
    ).toBe(false);
  });
});
