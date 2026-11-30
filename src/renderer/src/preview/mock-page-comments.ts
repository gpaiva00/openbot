import type { OpenBotDesktopApi, PageComment, PageCommentChange, PageCommentPage } from "@openbot/contracts/ipc";

export interface MockPageCommentSeed {
  agentId?: string;
  page?: string;
  comments?: PageComment[];
}

export function mockPageComments(seed: MockPageCommentSeed = {}): OpenBotDesktopApi["pageComments"] {
  const agentId = seed.agentId ?? "chief";
  const page = seed.page ?? "https://example.com/";
  const comments = new Map((seed.comments ?? []).map((comment) => [comment.id, structuredClone(comment)]));
  const listeners = new Set<(change: PageCommentChange) => void>();
  let next = comments.size + 1;

  const tell = (comment: PageComment) => {
    for (const listener of listeners) listener({ agentId: comment.agentId, page: comment.page });
  };
  const owned = (commentId: string): PageComment => {
    const comment = comments.get(commentId);
    if (!comment) throw new Error("This comment no longer exists.");
    return comment;
  };
  const save = (comment: PageComment): PageComment => {
    comments.set(comment.id, comment);
    tell(comment);
    return structuredClone(comment);
  };
  const pages = (): PageCommentPage[] => {
    const found = new Map<string, PageCommentPage>();
    for (const comment of comments.values()) {
      if (comment.agentId !== agentId) continue;
      const entry = found.get(comment.page) ?? {
        page: comment.page,
        counts: { draft: 0, sent: 0, resolved: 0 },
        updatedAt: comment.updatedAt,
      };
      entry.counts[comment.state] += 1;
      if (comment.updatedAt > entry.updatedAt) entry.updatedAt = comment.updatedAt;
      found.set(comment.page, entry);
    }
    return [...found.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  };

  return {
    create: async ({ text }) => {
      const now = new Date().toISOString();
      return save({
        id: `page-comment-${next++}`,
        agentId,
        page,
        x: 0,
        y: 0,
        role: null,
        name: null,
        anchor: null,
        text,
        state: "draft",
        messageId: null,
        createdAt: now,
        updatedAt: now,
        replies: [],
      });
    },
    list: async () =>
      structuredClone(
        [...comments.values()]
          .filter((comment) => comment.agentId === agentId && comment.page === page)
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
      ),
    listPages: async () => structuredClone(pages()),
    updateText: async ({ commentId, text }) => {
      const comment = owned(commentId);
      if (comment.state !== "draft") throw new Error("Only a draft comment can change its text.");
      return save({ ...comment, text, updatedAt: new Date().toISOString() });
    },
    remove: async ({ commentId }) => {
      const comment = owned(commentId);
      comments.delete(commentId);
      for (const listener of listeners) listener({ agentId: comment.agentId, page: comment.page });
    },
    resolve: async ({ commentId, resolved }) => {
      const comment = owned(commentId);
      const state = resolved ? "resolved" : comment.messageId === null ? "draft" : "sent";
      return save({ ...comment, state, updatedAt: new Date().toISOString() });
    },
    reply: async ({ commentId, text }) => {
      const comment = owned(commentId);
      const now = new Date().toISOString();
      return save({
        ...comment,
        replies: [
          ...comment.replies,
          { id: `reply-${comment.replies.length + 1}`, commentId, author: "user", text, createdAt: now },
        ],
        updatedAt: now,
      });
    },
    markSent: async ({ commentIds, messageId }) => {
      const now = new Date().toISOString();
      for (const commentId of commentIds) {
        const comment = comments.get(commentId);
        if (comment?.state !== "draft") continue;
        save({ ...comment, state: "sent", messageId, updatedAt: now });
      }
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
