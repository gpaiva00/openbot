import { randomUUID } from "node:crypto";
import {
  type BrowserAnnotateMarker,
  PAGE_COMMENT_LIMITS,
  PAGE_COMMENT_REPLY_AUTHORS,
  PAGE_COMMENT_STATES,
  type PageComment,
  type PageCommentListAllResult,
  type PageCommentPage,
  type PageCommentReply,
  type PageCommentReplyAuthor,
  type PageCommentState,
  type PageCommentTarget,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Schema } from "effect";
import {
  checkedColumn,
  databaseRow,
  databaseRows,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "../database/database-rows";
import { withTransaction } from "../database/sqlite-transaction";
import type { OpenBotDatabase } from "../openbot-database";

export class PageCommentError extends Schema.TaggedError<PageCommentError>()("PageCommentError", {
  code: Schema.Literals(["missing", "limit", "refused"]),
  message: Schema.String,
}) {}

export interface PageCommentActor {
  memberId: string | null;
  deleteAny: boolean;
}

export interface PageCommentViewer {
  memberId: string | null;
}

export const LOCAL_PAGE_COMMENT_ACTOR: PageCommentActor = { memberId: null, deleteAny: true };
export const LOCAL_PAGE_COMMENT_VIEWER: PageCommentViewer = { memberId: null };

export interface PageCommentReplyAuthorInput {
  memberId: string | null;
  name: string | null;
}

export interface PageCommentOperations {
  list(agentId: string, page: string, viewer?: PageCommentViewer): Effect.Effect<PageComment[], PageCommentError>;
  listAll(
    agentId: string,
    includeResolved: boolean,
    viewer?: PageCommentViewer,
  ): Effect.Effect<PageCommentListAllResult, PageCommentError>;
  savedMarkers(agentId: string, page: string, viewer?: PageCommentViewer): BrowserAnnotateMarker[];
  listPages(agentId: string, viewer?: PageCommentViewer): Effect.Effect<PageCommentPage[], PageCommentError>;
  get(commentId: string): Effect.Effect<PageComment, PageCommentError>;
  create(target: PageCommentTarget, text: string): Effect.Effect<PageComment, PageCommentError>;
  updateText(commentId: string, text: string, actor?: PageCommentActor): Effect.Effect<PageComment, PageCommentError>;
  updateReply(
    commentId: string,
    replyId: string,
    text: string,
    actor?: PageCommentActor,
  ): Effect.Effect<PageComment, PageCommentError>;
  removeReply(
    commentId: string,
    replyId: string,
    actor?: PageCommentActor,
  ): Effect.Effect<PageComment, PageCommentError>;
  remove(commentId: string, actor?: PageCommentActor): Effect.Effect<void, PageCommentError>;
  markSent(
    agentId: string,
    commentIds: readonly string[],
    messageId: string,
    viewer?: PageCommentViewer,
  ): Effect.Effect<void, PageCommentError>;
  resolve(commentId: string, resolved: boolean): Effect.Effect<PageComment, PageCommentError>;
  addReply(
    commentId: string,
    author: PageCommentReplyAuthor,
    text: string,
    authorInput?: PageCommentReplyAuthorInput,
  ): Effect.Effect<PageComment, PageCommentError>;
}

export interface PageCommentStoreOptions {
  database: Pick<OpenBotDatabase, "connection">;
  now?: () => Date;
}

function missing(): PageCommentError {
  return new PageCommentError({ code: "missing", message: sourceText("error.backend.pageCommentMissing") });
}

function limit(): PageCommentError {
  return new PageCommentError({ code: "limit", message: sourceText("error.backend.pageCommentLimit") });
}

function replyLimit(): PageCommentError {
  return new PageCommentError({ code: "limit", message: sourceText("error.backend.pageCommentReplyLimit") });
}

function requireCommentAuthor(authorMemberId: string | null, actor: PageCommentActor): void {
  if (authorMemberId !== actor.memberId)
    throw new PageCommentError({ code: "refused", message: sourceText("error.backend.pageCommentAuthor") });
}

function requireThreadAuthor(authorMemberId: string | null, actor: PageCommentActor): void {
  if (authorMemberId !== actor.memberId && !actor.deleteAny)
    throw new PageCommentError({ code: "refused", message: sourceText("error.backend.pageCommentAuthor") });
}

function requireReplyAuthor(reply: DynamicRecord): void {
  if (checkedColumn(reply, "author", PAGE_COMMENT_REPLY_AUTHORS) !== "user")
    throw new PageCommentError({ code: "refused", message: sourceText("error.backend.pageCommentReplyAuthor") });
}

function attempt<A>(work: () => A): Effect.Effect<A, PageCommentError> {
  return Effect.try({ try: work, catch: (cause) => cause }).pipe(
    Effect.catch((cause) => (cause instanceof PageCommentError ? Effect.fail(cause) : Effect.die(cause))),
  );
}

const COMMENT_COLUMNS = `comment_id, agent_id, page, x, y, role, name, anchor, text, state, message_id,
  author_member_id, author_name, created_at, updated_at, edited_at`;
const LIST_ALL_LIMIT = PAGE_COMMENT_LIMITS.commentsPerPage;

export class PageCommentStore implements PageCommentOperations {
  readonly #database: Pick<OpenBotDatabase, "connection">;
  readonly #now: () => Date;
  readonly #listeners = new Set<(agentId: string, page: string) => void>();
  readonly #replyListeners = new Set<(change: { agentId: string; page: string; commentId: string }) => void>();

  constructor(options: PageCommentStoreOptions) {
    this.#database = options.database;
    this.#now = options.now ?? (() => new Date());
  }

  onChanged(listener: (agentId: string, page: string) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  onAgentReply(listener: (change: { agentId: string; page: string; commentId: string }) => void): () => void {
    this.#replyListeners.add(listener);
    return () => {
      this.#replyListeners.delete(listener);
    };
  }

  savedMarkers(
    agentId: string,
    page: string,
    viewer: PageCommentViewer = LOCAL_PAGE_COMMENT_VIEWER,
  ): BrowserAnnotateMarker[] {
    return databaseRows(
      this.#db
        .prepare(
          `SELECT comment_id, x, y, anchor FROM page_comments
           WHERE agent_id = ? AND page = ? AND state != 'resolved'
             AND (state != 'draft' OR author_member_id IS ?)
           ORDER BY created_at, rowid LIMIT ?`,
        )
        .all(agentId, page, viewer.memberId, PAGE_COMMENT_LIMITS.commentsPerPage),
    ).map((row, index) => ({
      id: requiredStringColumn(row, "comment_id"),
      x: requiredNumberColumn(row, "x"),
      y: requiredNumberColumn(row, "y"),
      label: String(index + 1),
      anchor: optionalStringColumn(row, "anchor"),
    }));
  }

  readonly list = Effect.fn("PageCommentStore.list")(function* (
    this: PageCommentStore,
    agentId: string,
    page: string,
    viewer: PageCommentViewer = LOCAL_PAGE_COMMENT_VIEWER,
  ): Effect.fn.Return<PageComment[], PageCommentError> {
    return yield* attempt(() => this.#comments(agentId, page, viewer));
  });

  readonly listAll = Effect.fn("PageCommentStore.listAll")(function* (
    this: PageCommentStore,
    agentId: string,
    includeResolved: boolean,
    viewer: PageCommentViewer = LOCAL_PAGE_COMMENT_VIEWER,
  ): Effect.fn.Return<PageCommentListAllResult, PageCommentError> {
    return yield* attempt(() => {
      const rows = databaseRows(
        this.#db
          .prepare(
            `SELECT ${COMMENT_COLUMNS} FROM page_comments
             WHERE agent_id = ? AND (? = 1 OR state != 'resolved')
               AND (state != 'draft' OR author_member_id IS ?)
             ORDER BY created_at DESC, rowid DESC LIMIT ?`,
          )
          .all(agentId, includeResolved ? 1 : 0, viewer.memberId, LIST_ALL_LIMIT + 1),
      ).map(decodeCommentRecord);
      const truncated = rows.length > LIST_ALL_LIMIT;
      const records = rows.slice(0, LIST_ALL_LIMIT);
      const replies = this.#replies(records.map((record) => record.commentId));
      return {
        comments: records.map((record) => ({ ...toComment(record), replies: replies.get(record.commentId) ?? [] })),
        truncated,
      };
    });
  });

  readonly listPages = Effect.fn("PageCommentStore.listPages")(function* (
    this: PageCommentStore,
    agentId: string,
    viewer: PageCommentViewer = LOCAL_PAGE_COMMENT_VIEWER,
  ): Effect.fn.Return<PageCommentPage[], PageCommentError> {
    return yield* attempt(() =>
      databaseRows(
        this.#db
          .prepare(
            `SELECT page, MAX(updated_at) AS updated_at,
               SUM(CASE WHEN state = 'draft' AND author_member_id IS ? THEN 1 ELSE 0 END) AS drafts,
               SUM(CASE WHEN state = 'sent' THEN 1 ELSE 0 END) AS sent,
               SUM(CASE WHEN state = 'resolved' THEN 1 ELSE 0 END) AS resolved
             FROM page_comments WHERE agent_id = ?
             GROUP BY page ORDER BY updated_at DESC, page LIMIT ?`,
          )
          .all(viewer.memberId, agentId, PAGE_COMMENT_LIMITS.pagesPerAgent),
      ).map((row) => ({
        page: requiredStringColumn(row, "page"),
        counts: {
          draft: requiredNumberColumn(row, "drafts"),
          sent: requiredNumberColumn(row, "sent"),
          resolved: requiredNumberColumn(row, "resolved"),
        },
        updatedAt: requiredStringColumn(row, "updated_at"),
      })),
    );
  });

  readonly get = Effect.fn("PageCommentStore.get")(function* (
    this: PageCommentStore,
    commentId: string,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    return yield* attempt(() => this.#comment(commentId));
  });

  readonly create = Effect.fn("PageCommentStore.create")(function* (
    this: PageCommentStore,
    target: PageCommentTarget,
    text: string,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const created = yield* attempt(() => {
      const now = this.#now().toISOString();
      const commentId = randomUUID();
      return this.#transaction(() => {
        const count = databaseRow(
          this.#db
            .prepare("SELECT COUNT(*) AS comments FROM page_comments WHERE agent_id = ? AND page = ?")
            .get(target.agentId, target.page),
        );
        if (!count || requiredNumberColumn(count, "comments") >= PAGE_COMMENT_LIMITS.commentsPerPage) throw limit();
        this.#db
          .prepare(
            `INSERT INTO page_comments
               (comment_id, agent_id, page, x, y, role, name, anchor, text, state, message_id,
                 author_member_id, author_name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, ?, ?)`,
          )
          .run(
            commentId,
            target.agentId,
            target.page,
            target.x,
            target.y,
            target.role,
            target.name,
            target.anchor,
            text.trim(),
            target.authorMemberId,
            target.authorName,
            now,
            now,
          );
        return { commentId, agentId: target.agentId, page: target.page };
      });
    });
    this.#publish(created);
    return yield* attempt(() => this.#comment(created.commentId));
  });

  readonly updateText = Effect.fn("PageCommentStore.updateText")(function* (
    this: PageCommentStore,
    commentId: string,
    text: string,
    actor: PageCommentActor = LOCAL_PAGE_COMMENT_ACTOR,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const changed = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        requireCommentAuthor(comment.authorMemberId, actor);
        this.#db
          .prepare("UPDATE page_comments SET text = ?, updated_at = ?, edited_at = ? WHERE comment_id = ?")
          .run(text.trim(), now, now, commentId);
        return { agentId: comment.agentId, page: comment.page };
      });
    });
    this.#publish(changed);
    return yield* attempt(() => this.#comment(commentId));
  });

  readonly updateReply = Effect.fn("PageCommentStore.updateReply")(function* (
    this: PageCommentStore,
    commentId: string,
    replyId: string,
    text: string,
    actor: PageCommentActor = LOCAL_PAGE_COMMENT_ACTOR,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const changed = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        const reply = databaseRow(
          this.#db
            .prepare("SELECT author, author_member_id FROM page_comment_replies WHERE reply_id = ? AND comment_id = ?")
            .get(replyId, commentId),
        );
        if (!reply) throw missing();
        requireReplyAuthor(reply);
        requireCommentAuthor(optionalStringColumn(reply, "author_member_id"), actor);
        this.#db
          .prepare("UPDATE page_comment_replies SET text = ?, edited_at = ? WHERE reply_id = ?")
          .run(text.trim(), now, replyId);
        this.#db.prepare("UPDATE page_comments SET updated_at = ? WHERE comment_id = ?").run(now, commentId);
        return { agentId: comment.agentId, page: comment.page };
      });
    });
    this.#publish(changed);
    return yield* attempt(() => this.#comment(commentId));
  });

  readonly removeReply = Effect.fn("PageCommentStore.removeReply")(function* (
    this: PageCommentStore,
    commentId: string,
    replyId: string,
    actor: PageCommentActor = LOCAL_PAGE_COMMENT_ACTOR,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const changed = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        const reply = databaseRow(
          this.#db
            .prepare("SELECT author, author_member_id FROM page_comment_replies WHERE reply_id = ? AND comment_id = ?")
            .get(replyId, commentId),
        );
        if (!reply) throw missing();
        requireReplyAuthor(reply);
        requireCommentAuthor(optionalStringColumn(reply, "author_member_id"), actor);
        this.#db.prepare("DELETE FROM page_comment_replies WHERE reply_id = ?").run(replyId);
        this.#db.prepare("UPDATE page_comments SET updated_at = ? WHERE comment_id = ?").run(now, commentId);
        return { agentId: comment.agentId, page: comment.page };
      });
    });
    this.#publish(changed);
    return yield* attempt(() => this.#comment(commentId));
  });

  readonly remove = Effect.fn("PageCommentStore.remove")(function* (
    this: PageCommentStore,
    commentId: string,
    actor: PageCommentActor = LOCAL_PAGE_COMMENT_ACTOR,
  ): Effect.fn.Return<void, PageCommentError> {
    const removed = yield* attempt(() => {
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        requireThreadAuthor(comment.authorMemberId, actor);
        this.#db.prepare("DELETE FROM page_comments WHERE comment_id = ?").run(commentId);
        return { agentId: comment.agentId, page: comment.page };
      });
    });
    this.#publish(removed);
  });

  readonly markSent = Effect.fn("PageCommentStore.markSent")(function* (
    this: PageCommentStore,
    agentId: string,
    commentIds: readonly string[],
    messageId: string,
    viewer: PageCommentViewer = LOCAL_PAGE_COMMENT_VIEWER,
  ): Effect.fn.Return<void, PageCommentError> {
    if (commentIds.length === 0) return;
    const sent = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const owned = databaseRow(
          this.#db
            .prepare(
              `SELECT COUNT(*) AS owned FROM page_comments
               WHERE agent_id = ? AND state = 'draft' AND author_member_id IS ?
                 AND comment_id IN (SELECT value FROM json_each(?))`,
            )
            .get(agentId, viewer.memberId, JSON.stringify(commentIds)),
        );
        if (!owned || requiredNumberColumn(owned, "owned") !== new Set(commentIds).size)
          throw new PageCommentError({ code: "refused", message: sourceText("error.backend.pageCommentAuthor") });
        const touched = this.#touched(agentId, commentIds);
        this.#db
          .prepare(
            `UPDATE page_comments SET state = 'sent', message_id = ?, updated_at = ?
             WHERE agent_id = ? AND state = 'draft' AND author_member_id IS ?
               AND comment_id IN (SELECT value FROM json_each(?))`,
          )
          .run(messageId, now, agentId, viewer.memberId, JSON.stringify(commentIds));
        return touched;
      });
    });
    for (const comment of sent) this.#publish(comment);
  });

  readonly resolve = Effect.fn("PageCommentStore.resolve")(function* (
    this: PageCommentStore,
    commentId: string,
    resolved: boolean,
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const changed = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        this.#db
          .prepare(
            `UPDATE page_comments
             SET state = CASE WHEN ? = 1 THEN 'resolved' WHEN message_id IS NULL THEN 'draft' ELSE 'sent' END,
               updated_at = ?
             WHERE comment_id = ?`,
          )
          .run(resolved ? 1 : 0, now, commentId);
        return { agentId: comment.agentId, page: comment.page };
      });
    });
    this.#publish(changed);
    return yield* attempt(() => this.#comment(commentId));
  });

  readonly addReply = Effect.fn("PageCommentStore.addReply")(function* (
    this: PageCommentStore,
    commentId: string,
    author: PageCommentReplyAuthor,
    text: string,
    authorInput: PageCommentReplyAuthorInput = { memberId: null, name: null },
  ): Effect.fn.Return<PageComment, PageCommentError> {
    const changed = yield* attempt(() => {
      const now = this.#now().toISOString();
      return this.#transaction(() => {
        const comment = this.#record(commentId);
        const count = databaseRow(
          this.#db.prepare("SELECT COUNT(*) AS replies FROM page_comment_replies WHERE comment_id = ?").get(commentId),
        );
        if (!count || requiredNumberColumn(count, "replies") >= PAGE_COMMENT_LIMITS.repliesPerComment)
          throw replyLimit();
        this.#db
          .prepare(
            `INSERT INTO page_comment_replies
               (reply_id, comment_id, author, author_member_id, author_name, text, created_at, edited_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
          )
          .run(randomUUID(), commentId, author, authorInput.memberId, authorInput.name, text.trim(), now);
        this.#db.prepare("UPDATE page_comments SET updated_at = ? WHERE comment_id = ?").run(now, commentId);
        return { agentId: comment.agentId, page: comment.page, commentId };
      });
    });
    this.#publish(changed);
    if (author === "agent") for (const listener of this.#replyListeners) listener(changed);
    return yield* attempt(() => this.#comment(commentId));
  });

  get #db() {
    return this.#database.connection;
  }

  #transaction<A>(work: () => A): A {
    return withTransaction(this.#db, work);
  }

  #publish(change: { agentId: string; page: string }): void {
    for (const listener of this.#listeners) listener(change.agentId, change.page);
  }

  #record(commentId: string): PageCommentRecord {
    const row = databaseRow(
      this.#db.prepare(`SELECT ${COMMENT_COLUMNS} FROM page_comments WHERE comment_id = ?`).get(commentId),
    );
    if (!row) throw missing();
    return decodeCommentRecord(row);
  }

  #comment(commentId: string): PageComment {
    return { ...toComment(this.#record(commentId)), replies: this.#replies([commentId]).get(commentId) ?? [] };
  }

  #comments(agentId: string, page: string, viewer: PageCommentViewer): PageComment[] {
    const records = databaseRows(
      this.#db
        .prepare(
          `SELECT ${COMMENT_COLUMNS} FROM page_comments
           WHERE agent_id = ? AND page = ? AND (state != 'draft' OR author_member_id IS ?)
           ORDER BY created_at, rowid`,
        )
        .all(agentId, page, viewer.memberId),
    ).map(decodeCommentRecord);
    const replies = this.#replies(records.map((record) => record.commentId));
    return records.map((record) => ({ ...toComment(record), replies: replies.get(record.commentId) ?? [] }));
  }

  #replies(commentIds: readonly string[]): Map<string, PageCommentReply[]> {
    const replies = new Map<string, PageCommentReply[]>();
    if (commentIds.length === 0) return replies;
    for (const row of databaseRows(
      this.#db
        .prepare(
          `SELECT reply_id, comment_id, author, author_member_id, author_name, text, created_at, edited_at
           FROM page_comment_replies
           WHERE comment_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, rowid`,
        )
        .all(JSON.stringify(commentIds)),
    )) {
      const reply: PageCommentReply = {
        id: requiredStringColumn(row, "reply_id"),
        commentId: requiredStringColumn(row, "comment_id"),
        author: checkedColumn(row, "author", PAGE_COMMENT_REPLY_AUTHORS),
        authorMemberId: optionalStringColumn(row, "author_member_id"),
        authorName: optionalStringColumn(row, "author_name"),
        text: requiredStringColumn(row, "text"),
        createdAt: requiredStringColumn(row, "created_at"),
        editedAt: optionalStringColumn(row, "edited_at"),
      };
      const list = replies.get(reply.commentId);
      if (list) list.push(reply);
      else replies.set(reply.commentId, [reply]);
    }
    return replies;
  }

  #touched(agentId: string, commentIds: readonly string[]): { agentId: string; page: string }[] {
    return databaseRows(
      this.#db
        .prepare(
          `SELECT DISTINCT agent_id, page FROM page_comments
           WHERE agent_id = ? AND comment_id IN (SELECT value FROM json_each(?))`,
        )
        .all(agentId, JSON.stringify(commentIds)),
    ).map((row) => ({ agentId: requiredStringColumn(row, "agent_id"), page: requiredStringColumn(row, "page") }));
  }
}

interface PageCommentRecord {
  commentId: string;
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
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
}

function decodeCommentRecord(row: DynamicRecord): PageCommentRecord {
  return {
    commentId: requiredStringColumn(row, "comment_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    page: requiredStringColumn(row, "page"),
    x: requiredNumberColumn(row, "x"),
    y: requiredNumberColumn(row, "y"),
    role: optionalStringColumn(row, "role"),
    name: optionalStringColumn(row, "name"),
    anchor: optionalStringColumn(row, "anchor"),
    text: requiredStringColumn(row, "text"),
    state: checkedColumn(row, "state", PAGE_COMMENT_STATES),
    messageId: optionalStringColumn(row, "message_id"),
    authorMemberId: optionalStringColumn(row, "author_member_id"),
    authorName: optionalStringColumn(row, "author_name"),
    createdAt: requiredStringColumn(row, "created_at"),
    updatedAt: requiredStringColumn(row, "updated_at"),
    editedAt: optionalStringColumn(row, "edited_at"),
  };
}

function toComment(record: PageCommentRecord): PageComment {
  return {
    id: record.commentId,
    agentId: record.agentId,
    page: record.page,
    x: record.x,
    y: record.y,
    role: record.role,
    name: record.name,
    anchor: record.anchor,
    text: record.text,
    state: record.state,
    messageId: record.messageId,
    authorMemberId: record.authorMemberId,
    authorName: record.authorName,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    editedAt: record.editedAt,
    replies: [],
  };
}
