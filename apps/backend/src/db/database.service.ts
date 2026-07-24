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

      CREATE TABLE IF NOT EXISTS interviews (
        id              TEXT PRIMARY KEY,
        room            TEXT NOT NULL,
        role_title      TEXT NOT NULL,
        job_description TEXT,
        rubric          TEXT NOT NULL DEFAULT '[]',
        questions       TEXT NOT NULL DEFAULT '[]',
        candidate_name  TEXT,
        recruiter_key   TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'created',
        report          TEXT,
        created_at      TEXT NOT NULL DEFAULT (datetime('now')),
        started_at      TEXT,
        completed_at    TEXT
      );

      CREATE TABLE IF NOT EXISTS interview_turns (
        id              TEXT PRIMARY KEY,
        interview_id    TEXT NOT NULL,
        turn_index      INTEGER NOT NULL,
        question        TEXT NOT NULL,
        is_follow_up    INTEGER NOT NULL DEFAULT 0,
        answer          TEXT,
        question_at     TEXT NOT NULL,
        first_speech_at TEXT,
        answered_at     TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_turns_interview ON interview_turns(interview_id, turn_index);

      CREATE TABLE IF NOT EXISTS integrity_events (
        id           TEXT PRIMARY KEY,
        interview_id TEXT NOT NULL,
        type         TEXT NOT NULL,
        detail       TEXT,
        created_at   TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_integrity_interview ON integrity_events(interview_id, created_at);

      CREATE TABLE IF NOT EXISTS attendance (
        id        TEXT PRIMARY KEY,
        room      TEXT NOT NULL,
        identity  TEXT NOT NULL,
        name      TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        left_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_attendance_room ON attendance(room, joined_at);

      CREATE TABLE IF NOT EXISTS assessments (
        id               TEXT PRIMARY KEY,
        role_title       TEXT NOT NULL,
        recruiter_key    TEXT NOT NULL,
        candidate_key    TEXT NOT NULL,
        questions        TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL DEFAULT 30,
        created_at       TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS assessment_attempts (
        id             TEXT PRIMARY KEY,
        assessment_id  TEXT NOT NULL,
        attempt_key    TEXT NOT NULL,
        candidate_name TEXT NOT NULL,
        question_order TEXT NOT NULL,
        answers        TEXT,
        events         TEXT NOT NULL DEFAULT '[]',
        score          REAL,
        max_score      REAL,
        section_scores TEXT,
        status         TEXT NOT NULL DEFAULT 'in_progress',
        feedback       TEXT,
        started_at     TEXT NOT NULL,
        deadline       TEXT NOT NULL,
        completed_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_attempts_assessment ON assessment_attempts(assessment_id, started_at);

      CREATE TABLE IF NOT EXISTS jobs (
        id            TEXT PRIMARY KEY,
        role_title    TEXT NOT NULL,
        jd            TEXT NOT NULL DEFAULT '',
        recruiter_key TEXT NOT NULL,
        apply_key     TEXT NOT NULL,
        assessment_id TEXT,
        created_at    TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS recruiters (
        id          TEXT PRIMARY KEY,
        org_name    TEXT NOT NULL,
        account_key TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS job_applications (
        id             TEXT PRIMARY KEY,
        job_id         TEXT NOT NULL,
        status_key     TEXT NOT NULL,
        name           TEXT NOT NULL,
        email          TEXT NOT NULL,
        links          TEXT NOT NULL DEFAULT '[]',
        consent        INTEGER NOT NULL DEFAULT 0,
        profile_report TEXT,
        stage          TEXT NOT NULL DEFAULT 'applied',
        feedback       TEXT,
        oa_path        TEXT,
        interview_id   TEXT,
        interview_path TEXT,
        history        TEXT NOT NULL DEFAULT '[]',
        created_at     TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_applications_job ON job_applications(job_id, created_at);

      CREATE TABLE IF NOT EXISTS notifications (
        id             TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        job_id         TEXT NOT NULL,
        kind           TEXT NOT NULL,
        subject        TEXT NOT NULL,
        body           TEXT NOT NULL,
        action_url     TEXT,
        delivery       TEXT NOT NULL DEFAULT 'pending',
        created_at     TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_app ON notifications(application_id, created_at);
    `);

    // Additive migrations for existing databases
    const alters = [
      'ALTER TABLE rooms ADD COLUMN waiting_room INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE rooms ADD COLUMN topic TEXT',
      "ALTER TABLE rooms ADD COLUMN agenda TEXT NOT NULL DEFAULT '[]'",
      'ALTER TABLE rooms ADD COLUMN duration_minutes INTEGER',
      // Interview link auth: the candidate URL carries this key
      "ALTER TABLE interviews ADD COLUMN candidate_key TEXT NOT NULL DEFAULT ''",
      // Panel interviews: JSON [{name, focus}]
      "ALTER TABLE interviews ADD COLUMN panel TEXT NOT NULL DEFAULT '[]'",
      'ALTER TABLE interview_turns ADD COLUMN panelist TEXT',
      // Resume stays inside the platform (privacy wall) — never sent to the company
      'ALTER TABLE job_applications ADD COLUMN resume_text TEXT',
      // Human round: JSON {room, recruiterHostKey, fairnessReport?}
      'ALTER TABLE job_applications ADD COLUMN human_round TEXT',
      // Optional recruiter account that owns the job (multi-job console)
      'ALTER TABLE jobs ADD COLUMN recruiter_id TEXT',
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
