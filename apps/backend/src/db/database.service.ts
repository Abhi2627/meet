import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'fs';
import { join } from 'path';

/**
 * Node's built-in SQLite (node:sqlite, Node ≥ 22.5) — zero native deps.
 * The schema is deliberately Postgres-compatible so the planned production
 * swap is a driver change, not a rewrite.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private _db!: DatabaseSync;

  get db(): DatabaseSync {
    return this._db;
  }

  onModuleInit() {
    const dir = join(process.cwd(), 'data');
    mkdirSync(dir, { recursive: true });
    this._db = new DatabaseSync(join(dir, 'meet.db'));
    this._db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  onModuleDestroy() {
    this._db?.close();
  }

  private migrate() {
    this._db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        room       TEXT PRIMARY KEY,
        host_key   TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS messages (
        id          TEXT PRIMARY KEY,
        room        TEXT NOT NULL,
        sender_id   TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        body        TEXT NOT NULL,
        reply_to    TEXT,
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        edited_at   TEXT,
        deleted_at  TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room, created_at);

      CREATE TABLE IF NOT EXISTS transcripts (
        id           TEXT PRIMARY KEY,
        room         TEXT NOT NULL,
        speaker_id   TEXT NOT NULL,
        speaker_name TEXT NOT NULL,
        text         TEXT NOT NULL,
        created_at   TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_transcripts_room ON transcripts(room, created_at);

      CREATE TABLE IF NOT EXISTS questions (
        id            TEXT PRIMARY KEY,
        room          TEXT NOT NULL,
        asker_id      TEXT NOT NULL,
        asker_name    TEXT NOT NULL,
        text          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'open',
        answer        TEXT,
        answer_source TEXT,
        duplicate_of  TEXT,
        ask_count     INTEGER NOT NULL DEFAULT 1,
        created_at    TEXT NOT NULL DEFAULT (datetime('now')),
        answered_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_questions_room ON questions(room, created_at);
    `);

    // Additive migrations for existing databases
    const alters = [
      'ALTER TABLE rooms ADD COLUMN waiting_room INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE rooms ADD COLUMN topic TEXT',
      "ALTER TABLE rooms ADD COLUMN agenda TEXT NOT NULL DEFAULT '[]'",
      'ALTER TABLE rooms ADD COLUMN duration_minutes INTEGER',
    ];
    for (const sql of alters) {
      try {
        this._db.exec(sql);
      } catch {
        /* column already exists */
      }
    }
  }
}
