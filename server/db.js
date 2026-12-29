import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,   -- admin | editor | viewer
  color TEXT NOT NULL, pw_hash TEXT, pw_salt TEXT, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_fails (email TEXT NOT NULL, time INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_fails_email ON login_fails(email, time);
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, project_id TEXT,        -- no project = a private draft of the owner
  owner_id TEXT NOT NULL, doc TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, thumb TEXT,
  share TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, updated_by TEXT, trashed TEXT
);
CREATE TABLE IF NOT EXISTS stars (user_id TEXT NOT NULL, file_id TEXT NOT NULL, PRIMARY KEY (user_id, file_id));
CREATE TABLE IF NOT EXISTS ops (file_id TEXT NOT NULL, rev INTEGER NOT NULL, client TEXT, op TEXT, patch TEXT NOT NULL, PRIMARY KEY (file_id, rev));
CREATE INDEX IF NOT EXISTS ops_client ON ops(file_id, client, op);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY, file_id TEXT NOT NULL, name TEXT, by_name TEXT, time TEXT NOT NULL, auto INTEGER NOT NULL, doc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_file ON versions(file_id, time);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY, file_id TEXT NOT NULL, page_id TEXT NOT NULL, node_id TEXT, layer TEXT, x REAL NOT NULL, y REAL NOT NULL,
  px REAL, py REAL,        -- where the pin was on the page, used when its layer is deleted
  n INTEGER NOT NULL, author_id TEXT, author TEXT NOT NULL, text TEXT NOT NULL, time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', resolved_by TEXT, implemented INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS threads_file ON threads(file_id);
CREATE TABLE IF NOT EXISTS replies (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, author_id TEXT, author TEXT NOT NULL, text TEXT NOT NULL, time TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS replies_thread ON replies(thread_id);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, file_id TEXT NOT NULL, mime TEXT NOT NULL, name TEXT, data BLOB NOT NULL, time TEXT NOT NULL);
`;

export function openDb(dir) {
  let path = ':memory:';
  if (dir !== ':memory:') {
    mkdirSync(dir, { recursive: true });
    path = join(dir, 'drawloom.db');
  }
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
  raw.exec(SCHEMA);
  const cache = new Map();
  const st = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = raw.prepare(sql)));
    return s;
  };
  return {
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    tx(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const r = fn();
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => raw.close(),
  };
}
