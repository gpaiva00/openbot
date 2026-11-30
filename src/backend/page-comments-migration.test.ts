// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { PAGE_COMMENT_TABLES_AFTER_MIGRATION } from "./migrations/0074-page-comments";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase, NewerDatabaseError } from "./openbot-database-schema";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const PREVIOUS = LATEST_SCHEMA_VERSION - 1;
const SOURCES = Array.from({ length: PREVIOUS - 8 + 1 }, (_, index) => index + 8);

function databaseAt(version: number): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  migrateUpTo(db, version);
  return db;
}

function migrateUpTo(db: DatabaseSync, version: number): void {
  db.exec(`CREATE TEMP TRIGGER stop_at_version BEFORE INSERT ON schema_migrations WHEN new.version > ${version}
    BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
  expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${version + 1} failed`);
  db.exec("DROP TRIGGER stop_at_version");
}

function seed(db: DatabaseSync): void {
  db.prepare(`INSERT INTO projection_threads
    (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence)
    VALUES ('openbot-thread-chief', 'chief', 'Chief 界"\\', NULL, '2026-11-01', '2026-11-01', 3)`).run();
  db.prepare(`INSERT INTO projection_agent_memories
    (memory_id, agent_id, text, normalized_text, origin, source_turn_id, created_at, updated_at, last_event_sequence)
    VALUES ('memory-1', 'chief', 'Remember 界', 'remember 界', 'manual', NULL, '2026-11-01', '2026-11-01', 3)`).run();
}

function contents(db: DatabaseSync): Record<string, unknown[]> {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
       AND name <> 'schema_migrations' AND name NOT LIKE 'agent_memory_search%' ORDER BY name`,
    )
    .all()
    .map((row) => String(row.name));
  return Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM "${table}"`).all()]));
}

function commentTables(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'page\\_comment%' ESCAPE '\\' ORDER BY 1")
    .all()
    .map((row) => String(row.name));
}

function expectHealthy(db: DatabaseSync): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({
    version: LATEST_SCHEMA_VERSION,
  });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

function insertComment(db: DatabaseSync, commentId: string, text = "Change this 界"): void {
  db.prepare(`INSERT INTO page_comments
    (comment_id, agent_id, page, x, y, role, name, anchor, text, state, message_id, created_at, updated_at)
    VALUES (?, 'chief', 'https://shop.example/orders', 120.5, 640, 'button', 'Buy 界', NULL, ?, 'draft', NULL,
      '2026-11-02T09:00:00.000Z', '2026-11-02T09:00:00.000Z')`).run(commentId, text);
}

function insertReply(db: DatabaseSync, replyId: string, commentId: string, author = "user"): void {
  db.prepare(
    `INSERT INTO page_comment_replies (reply_id, comment_id, author, text, created_at)
     VALUES (?, ?, ?, 'Done 界', '2026-11-02T10:00:00.000Z')`,
  ).run(replyId, commentId, author);
}

describe("page comments migration", () => {
  it.each(SOURCES)("keeps every row from released schema %i and starts with no comment", (version) => {
    const db = databaseAt(version);
    seed(db);
    if (version < PREVIOUS) migrateUpTo(db, PREVIOUS);
    const before = contents(db);
    expect(before.projection_threads).toHaveLength(1);
    expect(before.projection_agent_memories).toHaveLength(1);
    migrateOpenBotDatabase(db);
    expect(contents(db)).toEqual({ ...before, ...PAGE_COMMENT_TABLES_AFTER_MIGRATION });
    expect(commentTables(db)).toEqual(["page_comment_replies", "page_comments"]);
    expectHealthy(db);
  });

  it("rolls back both tables and the marker after a late failure, then retries", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=74
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migrateOpenBotDatabase(db)).toThrow("migration to version 74 failed");
    expect(contents(db)).toEqual(before);
    expect(commentTables(db)).toEqual([]);
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=74").all()).toEqual([]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migrateOpenBotDatabase(db);
    expect(contents(db)).toEqual({ ...before, ...PAGE_COMMENT_TABLES_AFTER_MIGRATION });
    expect(commentTables(db)).toEqual(["page_comment_replies", "page_comments"]);
    expectHealthy(db);
  });

  it("rolls back when a table of the same name is in the way, then retries", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.exec("CREATE TABLE page_comment_replies (conflict TEXT)");
    expect(() => migrateOpenBotDatabase(db)).toThrow("migration to version 74 failed");
    expect(db.prepare("SELECT version FROM schema_migrations WHERE version=74").all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='page_comments'").all()).toEqual([]);
    db.exec("DROP TABLE page_comment_replies");
    migrateOpenBotDatabase(db);
    expect(contents(db)).toEqual({ ...before, ...PAGE_COMMENT_TABLES_AFTER_MIGRATION });
    expectHealthy(db);
  });

  it("rejects newer and incomplete migration histories before it creates a table", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.prepare("INSERT INTO schema_migrations VALUES(?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
    db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(LATEST_SCHEMA_VERSION + 1);
    db.exec("DELETE FROM schema_migrations WHERE version=20");
    expect(() => migrateOpenBotDatabase(db)).toThrow("missing version 20");
    expect(contents(db)).toEqual(before);
    expect(commentTables(db)).toEqual([]);
  });

  it("keeps the edit time of a comment and of a reply", () => {
    const db = databaseAt(PREVIOUS);
    migrateOpenBotDatabase(db);
    insertComment(db, "comment-1");
    insertReply(db, "reply-1", "comment-1");
    expect(db.prepare("SELECT edited_at FROM page_comments WHERE comment_id='comment-1'").get()).toEqual({
      edited_at: null,
    });
    expect(db.prepare("SELECT edited_at FROM page_comment_replies WHERE reply_id='reply-1'").get()).toEqual({
      edited_at: null,
    });
    db.prepare("UPDATE page_comments SET edited_at='2026-11-02T11:00:00.000Z' WHERE comment_id='comment-1'").run();
    db.prepare("UPDATE page_comment_replies SET edited_at='2026-11-02T12:00:00.000Z' WHERE reply_id='reply-1'").run();
    expect(db.prepare("SELECT edited_at FROM page_comments WHERE comment_id='comment-1'").get()).toEqual({
      edited_at: "2026-11-02T11:00:00.000Z",
    });
    expect(db.prepare("SELECT edited_at FROM page_comment_replies WHERE reply_id='reply-1'").get()).toEqual({
      edited_at: "2026-11-02T12:00:00.000Z",
    });
  });

  it("refuses to open the upgraded database in an older application and keeps its rows", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    migrateOpenBotDatabase(db);
    insertComment(db, "comment-1");
    insertReply(db, "reply-1", "comment-1");
    const after = contents(db);
    db.prepare("INSERT INTO schema_migrations VALUES(?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
    expect(contents(db)).toEqual(after);
  });

  it("refuses a reply of no comment, a bad state, author, length or point, and a comment keeps its replies", () => {
    const db = databaseAt(PREVIOUS);
    migrateOpenBotDatabase(db);
    insertComment(db, "comment-1");
    insertComment(db, "comment-2");
    insertReply(db, "reply-1", "comment-1");
    expect(commentTables(db)).toEqual(["page_comment_replies", "page_comments"]);
    expect(() => insertReply(db, "reply-2", "comment-unknown")).toThrow("FOREIGN KEY constraint failed");
    expect(() => insertReply(db, "reply-3", "comment-1", "bot")).toThrow("CHECK constraint failed");
    expect(() => insertComment(db, "comment-3", "")).toThrow("CHECK constraint failed");
    expect(() => insertComment(db, "comment-4", "界".repeat(2_001))).toThrow("CHECK constraint failed");
    expect(() =>
      db
        .prepare(
          `INSERT INTO page_comments (comment_id, agent_id, page, x, y, text, state, created_at, updated_at)
           VALUES ('comment-5', 'chief', 'https://shop.example/orders', 1, 1, 'Note', 'archived', 'now', 'now')`,
        )
        .run(),
    ).toThrow("CHECK constraint failed");
    expect(() =>
      db
        .prepare(
          `INSERT INTO page_comments (comment_id, agent_id, page, x, y, text, state, created_at, updated_at)
           VALUES ('comment-6', 'chief', 'https://shop.example/orders', -1, 1, 'Note', 'draft', 'now', 'now')`,
        )
        .run(),
    ).toThrow("CHECK constraint failed");
    expect(() =>
      db
        .prepare(
          `INSERT INTO page_comments (comment_id, agent_id, page, x, y, text, state, created_at, updated_at)
           VALUES ('comment-7', 'chief', 'https://shop.example/orders', 1, 1, 'Note', 'draft', 'now', 'now')`,
        )
        .run(),
    ).not.toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO page_comments (comment_id, agent_id, page, x, y, role, text, state, created_at, updated_at)
           VALUES ('comment-8', 'chief', 'https://shop.example/orders', 1, 1, ?, 'Note', 'draft', 'now', 'now')`,
        )
        .run("界".repeat(121)),
    ).toThrow("CHECK constraint failed");
    db.prepare("DELETE FROM page_comments WHERE comment_id='comment-1'").run();
    expect(db.prepare("SELECT * FROM page_comment_replies").all()).toEqual([]);
    expect(db.prepare("SELECT comment_id FROM page_comments ORDER BY comment_id").all()).toEqual([
      { comment_id: "comment-2" },
      { comment_id: "comment-7" },
    ]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });
});
