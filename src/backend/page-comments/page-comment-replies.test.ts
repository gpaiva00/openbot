import { DatabaseSync } from "node:sqlite";
import type { PageComment } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { migrateOpenBotDatabase } from "../openbot-database-schema";
import { replyPageCommentsToolSchema } from "../openbot-tools";
import { pageCommentReplyRefusal, pageCommentReplyStatus } from "./page-comment-replies";
import { PageCommentStore } from "./page-comment-store";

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
  authorMemberId: null,
  authorName: null,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  editedAt: null,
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

describe("page comment store edits", () => {
  function store(): { store: PageCommentStore; close: () => void } {
    const database = new DatabaseSync(":memory:");
    migrateOpenBotDatabase(database);
    return {
      store: new PageCommentStore({
        database: { connection: database },
        now: () => new Date("2026-11-02T09:00:00.000Z"),
      }),
      close: () => database.close(),
    };
  }

  it("refuses an edit or a removal of an agent reply and keeps the reply", async () => {
    const opened = store();
    try {
      const created = await Effect.runPromise(
        opened.store.create(
          {
            agentId: "chief",
            page: "https://shop.example/orders",
            x: 12,
            y: 34,
            role: "button",
            name: "Buy",
            anchor: null,
            authorMemberId: null,
            authorName: null,
          },
          "Change this.",
        ),
      );
      await Effect.runPromise(opened.store.addReply(created.id, "agent", "I changed it."));
      const before = await Effect.runPromise(opened.store.get(created.id));
      const reply = before.replies[0];
      if (!reply) throw new Error("The agent reply is missing.");
      await expect(Effect.runPromise(opened.store.updateReply(created.id, reply.id, "Edit."))).rejects.toThrow(
        "Only your own reply can change.",
      );
      await expect(Effect.runPromise(opened.store.removeReply(created.id, reply.id))).rejects.toThrow(
        "Only your own reply can change.",
      );
      const after = await Effect.runPromise(opened.store.get(created.id));
      expect(after.replies).toEqual(before.replies);
    } finally {
      opened.close();
    }
  });

  it("edits a sent comment and keeps its state and message", async () => {
    const opened = store();
    try {
      const created = await Effect.runPromise(
        opened.store.create(
          {
            agentId: "chief",
            page: "https://shop.example/orders",
            x: 12,
            y: 34,
            role: "button",
            name: "Buy",
            anchor: null,
            authorMemberId: null,
            authorName: null,
          },
          "Change this.",
        ),
      );
      await Effect.runPromise(opened.store.markSent("chief", [created.id], "message-1"));
      const edited = await Effect.runPromise(opened.store.updateText(created.id, "Change that."));
      expect(edited).toMatchObject({
        text: "Change that.",
        state: "sent",
        messageId: "message-1",
        editedAt: "2026-11-02T09:00:00.000Z",
      });
    } finally {
      opened.close();
    }
  });
});
