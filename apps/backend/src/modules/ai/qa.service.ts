import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';
import { LlmService } from './llm.service';
import { CaptionsService } from '../captions/captions.service';

export type QuestionStatus = 'open' | 'ai_answered' | 'escalated' | 'host_answered' | 'duplicate';

export interface Question {
  id: string;
  room: string;
  askerId: string;
  askerName: string;
  text: string;
  status: QuestionStatus;
  answer: string | null;
  answerSource: 'ai' | 'host' | null;
  duplicateOf: string | null;
  askCount: number;
  createdAt: string;
  answeredAt: string | null;
}

interface Row {
  id: string;
  room: string;
  asker_id: string;
  asker_name: string;
  text: string;
  status: QuestionStatus;
  answer: string | null;
  answer_source: 'ai' | 'host' | null;
  duplicate_of: string | null;
  ask_count: number;
  created_at: string;
  answered_at: string | null;
}

const toQuestion = (r: Row): Question => ({
  id: r.id,
  room: r.room,
  askerId: r.asker_id,
  askerName: r.asker_name,
  text: r.text,
  status: r.status,
  answer: r.answer,
  answerSource: r.answer_source,
  duplicateOf: r.duplicate_of,
  askCount: r.ask_count,
  createdAt: r.created_at,
  answeredAt: r.answered_at,
});

const MAX_TRANSCRIPT_CHARS = 16_000;

/**
 * Q&A engine (plan, Pillar B): AI answers routine questions instantly from
 * meeting context, clusters duplicates, and escalates to the host only when
 * it can't answer confidently. AI answers show their basis; when unsure it
 * says so instead of guessing.
 */
@Injectable()
export class QaService {
  private readonly logger = new Logger(QaService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly llm: LlmService,
    private readonly captions: CaptionsService,
  ) {}

  list(room: string, limit = 200): Question[] {
    const rows = this.database.db
      .prepare('SELECT * FROM questions WHERE room = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(room, limit) as unknown as Row[];
    return rows.reverse().map(toQuestion);
  }

  get(id: string): Question | null {
    const row = this.database.db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ? toQuestion(row) : null;
  }

  /**
   * Handle a new question end-to-end:
   *  1. duplicate check against recent questions (count bumped, existing answer reused)
   *  2. AI answer grounded in the transcript, with a confidence gate
   *  3. below the gate (or AI unconfigured) → escalate to host
   * Returns every question whose state changed (new + possibly the duplicate target).
   */
  async ask(room: string, askerId: string, askerName: string, text: string): Promise<Question[]> {
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO questions (id, room, asker_id, asker_name, text, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, room, askerId, askerName, text);

    if (!this.llm.configured) {
      this.setStatus(id, 'escalated');
      return [this.get(id)!];
    }

    try {
      // 1. Duplicate clustering
      const recent = this.list(room).filter((q) => q.id !== id && q.status !== 'duplicate').slice(-30);
      if (recent.length > 0) {
        const dup = await this.llm.completeJson<{ duplicate_of: string | null }>(
          `You deduplicate audience questions in a meeting. Given a NEW question and EXISTING questions, decide if the new one asks the same thing as an existing one (same intent, even if worded differently).`,
          `NEW: ${JSON.stringify(text)}\nEXISTING:\n${recent
            .map((q) => `${q.id}: ${q.text}`)
            .join('\n')}\nReturn {"duplicate_of": "<existing id>"} or {"duplicate_of": null}.`,
          { duplicate_of: null },
          200,
        );
        const target = dup.duplicate_of ? recent.find((q) => q.id === dup.duplicate_of) : undefined;
        if (target) {
          this.database.db
            .prepare(`UPDATE questions SET status='duplicate', duplicate_of=? WHERE id=?`)
            .run(target.id, id);
          this.database.db
            .prepare(`UPDATE questions SET ask_count = ask_count + 1 WHERE id=?`)
            .run(target.id);
          return [this.get(id)!, this.get(target.id)!];
        }
      }

      // 2. Grounded answer with confidence gate
      const segments = this.captions.transcript(room);
      let transcript = segments.map((s) => `${s.speakerName}: ${s.text}`).join('\n');
      if (transcript.length > MAX_TRANSCRIPT_CHARS) {
        transcript = '…\n' + transcript.slice(-MAX_TRANSCRIPT_CHARS);
      }
      const result = await this.llm.completeJson<{ confident: boolean; answer: string }>(
        `You are the AI co-host answering an audience question during a live meeting.
Ground your answer ONLY in the meeting transcript provided. If the transcript doesn't contain enough to answer reliably, set confident=false — never guess.
Keep answers to 1-3 sentences.`,
        `Transcript:\n${transcript || '(no transcript yet)'}\n\nQuestion from ${askerName}: ${text}\n\nReturn {"confident": true|false, "answer": "..."}.`,
        { confident: false, answer: '' },
        500,
      );

      if (result.confident && result.answer.trim()) {
        this.database.db
          .prepare(
            `UPDATE questions SET status='ai_answered', answer=?, answer_source='ai',
             answered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
          )
          .run(result.answer.trim(), id);
      } else {
        this.setStatus(id, 'escalated');
      }
      return [this.get(id)!];
    } catch (e) {
      // AI failure must never lose a question — escalate it to the host.
      this.logger.error(`QA pipeline failed: ${(e as Error).message}`);
      this.setStatus(id, 'escalated');
      return [this.get(id)!];
    }
  }

  /** Host answers (typically an escalated question). */
  hostAnswer(room: string, id: string, answer: string): Question | null {
    const res = this.database.db
      .prepare(
        `UPDATE questions SET status='host_answered', answer=?, answer_source='host',
         answered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND room=?`,
      )
      .run(answer, id, room);
    return Number(res.changes) > 0 ? this.get(id) : null;
  }

  private setStatus(id: string, status: QuestionStatus) {
    this.database.db.prepare('UPDATE questions SET status=? WHERE id=?').run(status, id);
  }
}
