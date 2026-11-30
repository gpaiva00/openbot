import type { OpenBotMigration } from "./migration";

export const PAGE_COMMENT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS page_comments (
    comment_id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL CHECK(length(agent_id) BETWEEN 1 AND 255),
    page TEXT NOT NULL CHECK(length(page) BETWEEN 1 AND 2048),
    x REAL NOT NULL CHECK(x >= 0),
    y REAL NOT NULL CHECK(y >= 0),
    role TEXT CHECK(role IS NULL OR length(role) <= 120),
    name TEXT CHECK(name IS NULL OR length(name) <= 120),
    anchor TEXT CHECK(anchor IS NULL OR (length(anchor) <= 2048 AND json_valid(anchor))),
    text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),
    state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft', 'sent', 'resolved')),
    message_id TEXT CHECK(message_id IS NULL OR length(message_id) BETWEEN 1 AND 255),
    author_member_id TEXT CHECK(author_member_id IS NULL OR length(author_member_id) BETWEEN 1 AND 255),
    author_name TEXT CHECK(author_name IS NULL OR length(author_name) <= 120),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    edited_at TEXT
  );
  CREATE INDEX IF NOT EXISTS page_comments_agent_page ON page_comments(agent_id, page);
  CREATE TABLE IF NOT EXISTS page_comment_replies (
    reply_id TEXT PRIMARY KEY,
    comment_id TEXT NOT NULL REFERENCES page_comments(comment_id) ON DELETE CASCADE,
    author TEXT NOT NULL CHECK(author IN ('agent', 'user')),
    author_member_id TEXT CHECK(author_member_id IS NULL OR length(author_member_id) BETWEEN 1 AND 255),
    author_name TEXT CHECK(author_name IS NULL OR length(author_name) <= 120),
    text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 4000),
    created_at TEXT NOT NULL,
    edited_at TEXT
  );
  CREATE INDEX IF NOT EXISTS page_comment_replies_comment ON page_comment_replies(comment_id);
`;

export const PAGE_COMMENT_TABLES_AFTER_MIGRATION: Record<string, Record<string, string | number | null>[]> = {
  page_comment_replies: [],
  page_comments: [],
};

export const migration: OpenBotMigration = {
  version: 74,
  name: "page-comments",
  up: (db) => db.exec(PAGE_COMMENT_SCHEMA_SQL),
};
