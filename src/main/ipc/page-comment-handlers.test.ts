// @vitest-environment node

import { type AgentSummary, LOCAL_SERVER_ID, type PageComment } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageCommentError } from "../../backend/page-comments/page-comment-store";
import { pageCommentIpcHandlers } from "./page-comment-handlers";

const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

const MAIN_ID = 1;
const OVERLAY_ID = 2;

const PAGE = { agentId: "chief", page: "https://shop.example/orders" };
const PIN = {
  ...PAGE,
  x: 12.5,
  y: 640,
  role: "button",
  name: "Buy 界",
  anchor: null,
  authorMemberId: null,
  authorName: null,
};
const AGENT: AgentSummary = {
  id: "chief",
  provider: "codex",
  name: "Chief",
  title: "Coordinator",
  description: "",
  notifications: true,
  model: "gpt-5.6-luna",
  reasoningEffort: "medium",
  threadId: "openbot-thread-chief",
  workspacePath: "/tmp/openbot-chief",
  preview: "42",
  updatedAt: "2026-11-02T09:00:00.000Z",
  avatarSeed: "chief",
  avatarHue: null,
  avatarUrl: null,
};
const COMMENT: PageComment = {
  id: "comment-1",
  agentId: "chief",
  page: PAGE.page,
  x: PIN.x,
  y: PIN.y,
  role: PIN.role,
  name: PIN.name,
  anchor: null,
  text: "Change this.",
  state: "draft",
  messageId: null,
  authorMemberId: null,
  authorName: null,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  editedAt: null,
  replies: [],
};

function event(senderId: number, url = "openbot-app://app/index.html") {
  return { senderFrame: { url }, sender: { id: senderId } };
}

interface RegisterOptions {
  pin?: typeof PIN | null;
  page?: typeof PAGE | null;
  comment?: PageComment | null;
}

function register(options: RegisterOptions = {}) {
  const created: Array<{ target: unknown; text: string }> = [];
  const listed: Array<{ agentId: string; page: string }> = [];
  const pages: string[] = [];
  const all: Array<{ agentId: string; includeResolved: boolean }> = [];
  const texts: string[] = [];
  const replyTexts: string[] = [];
  const removedReplies: string[] = [];
  const removed: string[] = [];
  const resolved: Array<{ commentId: string; resolved: boolean }> = [];
  const replies: Array<{ commentId: string; author: string; text: string }> = [];
  const sent: Array<{ agentId: string; commentIds: readonly string[]; messageId: string }> = [];
  const current = options.comment === undefined ? COMMENT : options.comment;
  const { pageComments } = pageCommentIpcHandlers({
    pageComments: {
      savedMarkers: () => [],
      create: (target, text) => {
        created.push({ target, text });
        return Effect.succeed(COMMENT);
      },
      list: (agentId, page) => {
        listed.push({ agentId, page });
        return Effect.succeed([COMMENT]);
      },
      listPages: (agentId) => {
        pages.push(agentId);
        return Effect.succeed([]);
      },
      listAll: (agentId, includeResolved) => {
        all.push({ agentId, includeResolved });
        return Effect.succeed({ comments: [COMMENT], truncated: false });
      },
      get: (commentId) =>
        current !== null && current.id === commentId
          ? Effect.succeed(current)
          : Effect.fail(new PageCommentError({ code: "missing", message: "This comment no longer exists." })),
      updateText: (commentId, text) => {
        texts.push(`${commentId}:${text}`);
        return Effect.succeed(COMMENT);
      },
      updateReply: (commentId, replyId, text) => {
        replyTexts.push(`${commentId}:${replyId}:${text}`);
        return Effect.succeed(COMMENT);
      },
      removeReply: (commentId, replyId) => {
        removedReplies.push(`${commentId}:${replyId}`);
        return Effect.succeed(COMMENT);
      },
      remove: (commentId) => {
        removed.push(commentId);
        return Effect.succeed(undefined);
      },
      markSent: (agentId, commentIds, messageId) => {
        sent.push({ agentId, commentIds, messageId });
        return Effect.succeed(undefined);
      },
      resolve: (commentId, isResolved) => {
        resolved.push({ commentId, resolved: isResolved });
        return Effect.succeed(COMMENT);
      },
      addReply: (commentId, author, text) => {
        replies.push({ commentId, author, text });
        return Effect.succeed(COMMENT);
      },
    },
    browser: {
      annotatePin: () => (options.pin === undefined ? PIN : options.pin),
      annotatePage: () => (options.page === undefined ? PAGE : options.page),
      removeAnnotatePin: () => [],
    },
    agents: {
      requireAgent: (agentId) => {
        if (agentId !== AGENT.id) throw new Error("Unknown agent.");
        return AGENT;
      },
    },
    remoteServers: {
      activeServerId: LOCAL_SERVER_ID,
      supportsCapability: () => false,
      request: () => {
        throw new Error("No remote server.");
      },
    },
    mainRendererIds: () => new Set([MAIN_ID]),
  });
  for (const [name, bind] of Object.entries(pageComments)) bind(`page-comment:${name}`);
  const call = (name: string, senderId: number, payload?: unknown) => {
    const listener = registrations.get(`page-comment:${name}`);
    if (!listener) throw new Error(`No handler for ${name}.`);
    return listener(event(senderId), payload);
  };
  return { created, listed, pages, all, texts, replyTexts, removedReplies, removed, resolved, replies, sent, call };
}

beforeEach(() => registrations.clear());

describe("page comment handlers", () => {
  it("takes a create only from the main renderer, from the host pin and its own text", async () => {
    const { created, call } = register();
    expect(() => call("create", OVERLAY_ID, { tabId: "tab-1", pinId: "pin-1", text: "Change this." })).toThrow(
      "outside the main renderer",
    );
    await call("create", MAIN_ID, { tabId: "tab-1", pinId: "pin-1", text: "Change this." });
    expect(created).toEqual([{ target: PIN, text: "Change this." }]);
  });

  it("refuses a create when the host gives no live pin", () => {
    const { created, call } = register({ pin: null });
    expect(() => call("create", MAIN_ID, { tabId: "tab-1", pinId: "pin-1", text: "Change this." })).toThrow(
      "You cannot comment on the page in this browser tab.",
    );
    expect(created).toEqual([]);
  });

  it("lists the comments of the page that the host names for the tab", async () => {
    const { listed, call } = register();
    expect(await call("list", MAIN_ID, { tabId: "tab-1" })).toEqual([COMMENT]);
    expect(listed).toEqual([PAGE]);
    const absent = register({ page: null });
    expect(await absent.call("list", MAIN_ID, { tabId: "tab-1" })).toEqual([]);
    expect(absent.listed).toEqual([]);
  });

  it("lists the pages of an agent that belongs to this server", async () => {
    const { pages, all, call } = register();
    expect(await call("listPages", MAIN_ID, { agentId: "chief" })).toEqual([]);
    expect(pages).toEqual(["chief"]);
    expect(() => call("listPages", MAIN_ID, { agentId: "other" })).toThrow("Unknown agent.");
    expect(await call("listAll", MAIN_ID, { agentId: "chief", includeResolved: true })).toEqual({
      comments: [COMMENT],
      truncated: false,
    });
    expect(all).toEqual([{ agentId: "chief", includeResolved: true }]);
    expect(() => call("listAll", MAIN_ID, { agentId: "chief" })).toThrow("Invalid page comment list all request.");
  });

  it("changes, removes, resolves and answers only a comment of an agent of this server", async () => {
    const { texts, replyTexts, removedReplies, removed, resolved, replies, call } = register();
    await call("updateText", MAIN_ID, { commentId: "comment-1", text: "New text." });
    await call("updateReply", MAIN_ID, { commentId: "comment-1", replyId: "reply-1", text: "New reply." });
    await call("removeReply", MAIN_ID, { commentId: "comment-1", replyId: "reply-1" });
    await call("remove", MAIN_ID, { commentId: "comment-1" });
    await call("resolve", MAIN_ID, { commentId: "comment-1", resolved: true });
    await call("reply", MAIN_ID, { commentId: "comment-1", text: "Fixed." });
    expect(texts).toEqual(["comment-1:New text."]);
    expect(replyTexts).toEqual(["comment-1:reply-1:New reply."]);
    expect(removedReplies).toEqual(["comment-1:reply-1"]);
    expect(removed).toEqual(["comment-1"]);
    expect(resolved).toEqual([{ commentId: "comment-1", resolved: true }]);
    expect(replies).toEqual([{ commentId: "comment-1", author: "user", text: "Fixed." }]);

    const foreign = register({ comment: { ...COMMENT, agentId: "previous" } });
    await expect(foreign.call("updateText", MAIN_ID, { commentId: "comment-1", text: "New text." })).rejects.toThrow(
      "Unknown agent.",
    );
    await expect(
      foreign.call("updateReply", MAIN_ID, { commentId: "comment-1", replyId: "reply-1", text: "New reply." }),
    ).rejects.toThrow("Unknown agent.");
    await expect(foreign.call("removeReply", MAIN_ID, { commentId: "comment-1", replyId: "reply-1" })).rejects.toThrow(
      "Unknown agent.",
    );
    await expect(foreign.call("remove", MAIN_ID, { commentId: "comment-1" })).rejects.toThrow("Unknown agent.");
    await expect(foreign.call("resolve", MAIN_ID, { commentId: "comment-1", resolved: false })).rejects.toThrow(
      "Unknown agent.",
    );
    await expect(foreign.call("reply", MAIN_ID, { commentId: "comment-1", text: "Fixed." })).rejects.toThrow(
      "Unknown agent.",
    );
    expect([foreign.texts, foreign.removed, foreign.resolved, foreign.replies]).toEqual([[], [], [], []]);
  });

  it("marks only the drafts of one agent as sent with the real message id", async () => {
    const { sent, call } = register();
    await call("markSent", MAIN_ID, { commentIds: ["comment-1"], messageId: "message-1" });
    expect(sent).toEqual([{ agentId: "chief", commentIds: ["comment-1"], messageId: "message-1" }]);
    expect(() => call("markSent", OVERLAY_ID, { commentIds: ["comment-1"], messageId: "message-1" })).toThrow(
      "outside the main renderer",
    );
    expect(() => call("markSent", MAIN_ID, { commentIds: [], messageId: "message-1" })).toThrow(
      "Invalid page comment sent request.",
    );
    expect(() => call("markSent", MAIN_ID, { commentIds: ["comment-1"], messageId: "" })).toThrow(
      "Invalid page comment sent request.",
    );
  });

  it("refuses a comment that no longer exists", async () => {
    const { call } = register({ comment: null });
    await expect(call("remove", MAIN_ID, { commentId: "comment-1" })).rejects.toThrow("This comment no longer exists.");
  });

  it("checks the sender before it decodes the payload", () => {
    const { call } = register();
    expect(() => call("create", OVERLAY_ID, { tabId: 1 })).toThrow("outside the main renderer");
    expect(() => call("list", OVERLAY_ID, { tabId: 1 })).toThrow("outside the main renderer");
    expect(() => call("remove", OVERLAY_ID, { commentId: 1 })).toThrow("outside the main renderer");
    expect(() => call("create", MAIN_ID, { tabId: 1 })).toThrow("Invalid page comment create request.");
    expect(() => call("list", MAIN_ID, { tabId: "" })).toThrow("Invalid page comment list request.");
    expect(() => call("listPages", MAIN_ID, { agentId: "" })).toThrow("Invalid page comment pages request.");
    expect(() => call("updateText", MAIN_ID, { commentId: "comment-1", text: "" })).toThrow(
      "Invalid page comment text request.",
    );
    expect(() => call("remove", MAIN_ID, { commentId: "" })).toThrow("Invalid page comment remove request.");
    expect(() => call("resolve", MAIN_ID, { commentId: "comment-1", resolved: "yes" })).toThrow(
      "Invalid page comment resolve request.",
    );
    expect(() => call("reply", MAIN_ID, { commentId: "comment-1", text: "   " })).toThrow(
      "Invalid page comment reply request.",
    );
  });

  it("refuses extra fields and bounds of every payload", () => {
    const { call } = register();
    expect(() => call("create", MAIN_ID, { tabId: "tab-1", pinId: "pin-1", text: "Change this.", x: 1 })).toThrow(
      "Invalid page comment create request.",
    );
    expect(() => call("create", MAIN_ID, { tabId: "tab-1", pinId: "pin-1", text: "界".repeat(2_001) })).toThrow(
      "Invalid page comment create request.",
    );
    expect(() => call("list", MAIN_ID, { tabId: "tab-1", page: PAGE.page })).toThrow(
      "Invalid page comment list request.",
    );
    expect(() => call("updateText", MAIN_ID, { commentId: "comment-1", text: "x", extra: true })).toThrow(
      "Invalid page comment text request.",
    );
    expect(() => call("resolve", MAIN_ID, { commentId: "comment-1" })).toThrow("Invalid page comment resolve request.");
    expect(() => call("reply", MAIN_ID, { commentId: "comment-1", text: "界".repeat(4_001) })).toThrow(
      "Invalid page comment reply request.",
    );
  });

  it("rejects a renderer outside the app", () => {
    const { created } = register();
    const listener = registrations.get("page-comment:create");
    expect(() =>
      listener?.(event(MAIN_ID, "https://evil.example/"), { tabId: "tab-1", pinId: "pin-1", text: "Change." }),
    ).toThrow("untrusted renderer");
    expect(created).toEqual([]);
  });
});
