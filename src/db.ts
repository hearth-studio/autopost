import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const dataDir = resolve(process.env.DATA_DIR || "data");
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, "autopost.db"));
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT    NOT NULL,
    channel_id  TEXT    NOT NULL,
    creator_id  TEXT    NOT NULL,
    content     TEXT    NOT NULL,
    ping_role   TEXT,
    timezone    TEXT    NOT NULL,
    anchor_at   INTEGER NOT NULL, -- first scheduled time (unix seconds); repeats are counted from here
    repeat      TEXT    NOT NULL, -- once | daily | weekly | biweekly | monthly | hours:N
    runs        INTEGER NOT NULL DEFAULT 0, -- how many slots have passed since anchor_at
    next_at     INTEGER NOT NULL,
    paused      INTEGER NOT NULL DEFAULT 0,
    failures    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS posts_due ON posts(paused, next_at);
  CREATE INDEX IF NOT EXISTS posts_guild ON posts(guild_id);

  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    timezone TEXT NOT NULL
  );
`);

export interface PostRow {
  id: number;
  guild_id: string;
  channel_id: string;
  creator_id: string;
  content: string;
  ping_role: string | null;
  timezone: string;
  anchor_at: number;
  repeat: string;
  runs: number;
  next_at: number;
  paused: number;
  failures: number;
  last_error: string | null;
  created_at: number;
}

export interface PostInput {
  guildId: string;
  channelId: string;
  creatorId: string;
  content: string;
  pingRole: string | null;
  timezone: string;
  anchorAt: number;
  repeat: string;
}

const now = () => Math.floor(Date.now() / 1000);

export function createPost(p: PostInput): number {
  const res = db
    .prepare(
      `INSERT INTO posts (guild_id, channel_id, creator_id, content, ping_role, timezone, anchor_at, repeat, next_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(p.guildId, p.channelId, p.creatorId, p.content, p.pingRole, p.timezone, p.anchorAt, p.repeat, p.anchorAt, now());
  return Number(res.lastInsertRowid);
}

/** Replaces a post's settings and schedule. */
export function updatePost(
  id: number,
  p: Omit<PostInput, "guildId" | "creatorId"> & { runs: number; nextAt: number },
): void {
  db.prepare(
    `UPDATE posts SET channel_id = ?, content = ?, ping_role = ?, timezone = ?, anchor_at = ?, repeat = ?,
       runs = ?, next_at = ?, failures = 0, last_error = NULL WHERE id = ?`,
  ).run(p.channelId, p.content, p.pingRole, p.timezone, p.anchorAt, p.repeat, p.runs, p.nextAt, id);
}

export function getPost(id: number, guildId: string): PostRow | undefined {
  return db.prepare(`SELECT * FROM posts WHERE id = ? AND guild_id = ?`).get(id, guildId) as PostRow | undefined;
}

export function listPosts(guildId: string): PostRow[] {
  return db.prepare(`SELECT * FROM posts WHERE guild_id = ? ORDER BY paused, next_at`).all(guildId) as PostRow[];
}

export function countPosts(guildId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE guild_id = ?`).get(guildId) as { n: number }).n;
}

export function duePosts(): PostRow[] {
  return db.prepare(`SELECT * FROM posts WHERE paused = 0 AND next_at <= ? ORDER BY next_at`).all(now()) as PostRow[];
}

export function setSchedule(id: number, runs: number, nextAt: number): void {
  db.prepare(`UPDATE posts SET runs = ?, next_at = ? WHERE id = ?`).run(runs, nextAt, id);
}

export function setPaused(id: number, paused: boolean): void {
  db.prepare(`UPDATE posts SET paused = ?, failures = 0 WHERE id = ?`).run(paused ? 1 : 0, id);
}

export function recordSuccess(id: number): void {
  db.prepare(`UPDATE posts SET failures = 0, last_error = NULL WHERE id = ?`).run(id);
}

/** Returns the new consecutive failure count. */
export function recordFailure(id: number, error: string): number {
  db.prepare(`UPDATE posts SET failures = failures + 1, last_error = ? WHERE id = ?`).run(error, id);
  return (db.prepare(`SELECT failures FROM posts WHERE id = ?`).get(id) as { failures: number } | undefined)?.failures ?? 0;
}

export function deletePost(id: number): void {
  db.prepare(`DELETE FROM posts WHERE id = ?`).run(id);
}

export function getGuildTimezone(guildId: string): string | undefined {
  return (db.prepare(`SELECT timezone FROM guild_settings WHERE guild_id = ?`).get(guildId) as { timezone: string } | undefined)
    ?.timezone;
}

export function setGuildTimezone(guildId: string, timezone: string): void {
  db.prepare(
    `INSERT INTO guild_settings (guild_id, timezone) VALUES (?, ?)
     ON CONFLICT (guild_id) DO UPDATE SET timezone = excluded.timezone`,
  ).run(guildId, timezone);
}

export function storedGuildIds(): string[] {
  const rows = db.prepare(`SELECT guild_id FROM posts UNION SELECT guild_id FROM guild_settings`).all() as { guild_id: string }[];
  return rows.map((r) => r.guild_id);
}

export function deleteGuildData(guildId: string): void {
  db.transaction(() => {
    db.prepare(`DELETE FROM posts WHERE guild_id = ?`).run(guildId);
    db.prepare(`DELETE FROM guild_settings WHERE guild_id = ?`).run(guildId);
  })();
}
