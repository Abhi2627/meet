import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';
import { LlmService } from '../ai/llm.service';
import { MeetingsService } from '../meetings/meetings.service';

export interface RubricCriterion {
  name: string;
}

export interface Turn {
  id: string;
  turnIndex: number;
  question: string;
  isFollowUp: boolean;
  answer: string | null;
  questionAt: string;
  firstSpeechAt: string | null;
  answeredAt: string | null;
}

export interface InterviewMeta {
  id: string;
  room: string;
  roleTitle: string;
  status: 'created' | 'in_progress' | 'completed';
  candidateName: string | null;
}

const DEFAULT_RUBRIC = ['Communication', 'Role knowledge', 'Problem solving'];
const DEFAULT_QUESTIONS = [
  'Tell me about yourself and why this role interests you.',
  'Describe a challenging problem you solved recently — walk me through your approach.',
  'What would you focus on in your first month in this role?',
];
const MAX_FOLLOWUPS_PER_QUESTION = 1;

/**
 * AI interview engine v1 (plan §Pillar C, Layer 3).
 * The AI conducts and scores; recommendation only — a human makes the decision.
 * Integrity v1: tab/focus/paste beacons + response-timing analysis (flatline
 * detection). Face/gaze analysis lands in the Phase 4 hardening pass.
 */
@Injectable()
export class InterviewsService {
  private readonly logger = new Logger(InterviewsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly llm: LlmService,
    private readonly meetings: MeetingsService,
  ) {}

  // ---------- Creation & access ----------

  async create(input: {
    roleTitle: string;
    jobDescription?: string;
    rubric?: string[];
    questions?: string[];
  }) {
    const id = `iv-${randomUUID().slice(0, 8)}`;
    const recruiterKey = randomUUID();
    const candidateKey = randomUUID();

    // Interviews get their own media room (camera/proctoring/recording-ready).
    // No waiting room: the candidate link IS the admission.
    const { room } = this.meetings.createRoom({ topic: `Interview: ${input.roleTitle}` });
    this.database.db.prepare('UPDATE rooms SET waiting_room = 0 WHERE room = ?').run(room);

    const rubric = (input.rubric ?? []).map((r) => r.trim()).filter(Boolean).slice(0, 12);
    let questions = (input.questions ?? []).map((q) => q.trim()).filter(Boolean).slice(0, 15);

    if (questions.length === 0) {
      questions = await this.generateQuestions(input.roleTitle, input.jobDescription ?? '');
    }

    this.database.db
      .prepare(
        `INSERT INTO interviews
           (id, room, role_title, job_description, rubric, questions, recruiter_key, candidate_key, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'created', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        room,
        input.roleTitle.trim().slice(0, 200),
        (input.jobDescription ?? '').slice(0, 8000),
        JSON.stringify(rubric.length ? rubric : DEFAULT_RUBRIC),
        JSON.stringify(questions),
        recruiterKey,
        candidateKey,
      );

    return { id, recruiterKey, candidateKey, room, questions };
  }

  private async generateQuestions(role: string, jd: string): Promise<string[]> {
    if (!this.llm.configured) return DEFAULT_QUESTIONS;
    try {
      const result = await this.llm.completeJson<{ questions: string[] }>(
        `You write structured interview questions. Generate 5 concise questions for the given role: mix of behavioral and role-specific. Every candidate for this role gets the SAME questions (fairness).`,
        `Role: ${role}\nJob description: ${jd || '(none provided)'}\nReturn {"questions": ["...", ...]}.`,
        { questions: DEFAULT_QUESTIONS },
        800,
      );
      const qs = (result.questions ?? []).map((q) => String(q).trim()).filter(Boolean);
      return qs.length >= 3 ? qs.slice(0, 8) : DEFAULT_QUESTIONS;
    } catch {
      return DEFAULT_QUESTIONS;
    }
  }

  private row(id: string) {
    const r = this.database.db.prepare('SELECT * FROM interviews WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!r) throw new NotFoundException('interview not found');
    return r;
  }

  assertCandidate(id: string, key?: string) {
    const r = this.row(id);
    if (!key || r.candidate_key !== key) throw new ForbiddenException('invalid candidate link');
    return r;
  }

  assertRecruiter(id: string, key?: string) {
    const r = this.row(id);
    if (!key || r.recruiter_key !== key) throw new ForbiddenException('recruiter key required');
    return r;
  }

  meta(id: string, candidateKey: string): InterviewMeta {
    const r = this.assertCandidate(id, candidateKey);
    return {
      id: r.id,
      room: r.room,
      roleTitle: r.role_title,
      status: r.status,
      candidateName: r.candidate_name,
    };
  }

  // ---------- Conducting ----------

  turns(id: string): Turn[] {
    const rows = this.database.db
      .prepare('SELECT * FROM interview_turns WHERE interview_id = ? ORDER BY turn_index')
      .all(id) as unknown as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: r.id,
      turnIndex: r.turn_index,
      question: r.question,
      isFollowUp: !!r.is_follow_up,
      answer: r.answer,
      questionAt: r.question_at,
      firstSpeechAt: r.first_speech_at,
      answeredAt: r.answered_at,
    }));
  }

  /** Start (or resume) — returns the question the candidate should answer now. */
  start(id: string, candidateKey: string, candidateName?: string) {
    const r = this.assertCandidate(id, candidateKey);
    if (r.status === 'completed') return { done: true as const };

    if (candidateName?.trim()) {
      this.database.db
        .prepare('UPDATE interviews SET candidate_name = ? WHERE id = ?')
        .run(candidateName.trim().slice(0, 100), id);
    }

    const turns = this.turns(id);
    const open = turns.find((t) => !t.answeredAt);
    if (open) return { done: false as const, ...this.questionPayload(id, open) };

    if (r.status === 'created') {
      this.database.db
        .prepare(
          `UPDATE interviews SET status='in_progress', started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
        )
        .run(id);
    }
    const questions = JSON.parse(r.questions) as string[];
    const askedBase = turns.filter((t) => !t.isFollowUp).length;
    if (askedBase >= questions.length) return { done: true as const };
    const turn = this.insertTurn(id, turns.length, questions[askedBase], false);
    return { done: false as const, ...this.questionPayload(id, turn) };
  }

  private insertTurn(id: string, index: number, question: string, isFollowUp: boolean): Turn {
    const turnId = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO interview_turns (id, interview_id, turn_index, question, is_follow_up, question_at)
         VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(turnId, id, index, question, isFollowUp ? 1 : 0);
    return this.turns(id).find((t) => t.id === turnId)!;
  }

  private questionPayload(id: string, turn: Turn) {
    const r = this.row(id);
    const questions = JSON.parse(r.questions) as string[];
    return {
      question: turn.question,
      isFollowUp: turn.isFollowUp,
      progress: {
        asked: this.turns(id).filter((t) => !t.isFollowUp).length,
        total: questions.length,
      },
    };
  }

  /** Candidate started speaking on the current turn (thinking-time signal). */
  markSpeaking(id: string, candidateKey: string) {
    this.assertCandidate(id, candidateKey);
    const open = this.turns(id).find((t) => !t.answeredAt);
    if (open && !open.firstSpeechAt) {
      this.database.db
        .prepare(
          `UPDATE interview_turns SET first_speech_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
        )
        .run(open.id);
    }
  }

  /** Record an answer; decide follow-up / next question / completion. */
  async answer(id: string, candidateKey: string, text: string) {
    const r = this.assertCandidate(id, candidateKey);
    if (r.status === 'completed') return { done: true as const };
    const turns = this.turns(id);
    const open = turns.find((t) => !t.answeredAt);
    if (!open) return this.start(id, candidateKey);

    this.database.db
      .prepare(
        `UPDATE interview_turns SET answer=?, answered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      )
      .run(text.slice(0, 8000), open.id);

    // Follow-up probe? (max 1 per base question; also the anti-copilot lever)
    if (!open.isFollowUp && this.llm.configured) {
      const followupsForThis = 0; // one open turn at a time; base turn just answered
      if (followupsForThis < MAX_FOLLOWUPS_PER_QUESTION) {
        try {
          const decision = await this.llm.completeJson<{
            action: 'followup' | 'next';
            followup?: string;
          }>(
            `You are conducting a structured interview. Given the question and the candidate's answer, decide whether ONE probing follow-up would reveal depth (vague answer, claims without specifics, interesting thread) or whether to move on. Follow-ups must probe THEIR answer specifically — "why", "how exactly", "what was your role".`,
            `Role: ${r.role_title}\nQuestion: ${open.question}\nAnswer: ${text}\nReturn {"action": "followup", "followup": "..."} or {"action": "next"}.`,
            { action: 'next' },
            300,
          );
          if (decision.action === 'followup' && decision.followup?.trim()) {
            const turn = this.insertTurn(id, turns.length, decision.followup.trim(), true);
            return { done: false as const, ...this.questionPayload(id, turn) };
          }
        } catch (e) {
          this.logger.warn(`follow-up decision failed: ${(e as Error).message}`);
        }
      }
    }

    // Next base question or finish
    const questions = JSON.parse(r.questions) as string[];
    const askedBase = this.turns(id).filter((t) => !t.isFollowUp).length;
    if (askedBase < questions.length) {
      const turn = this.insertTurn(id, this.turns(id).length, questions[askedBase], false);
      return { done: false as const, ...this.questionPayload(id, turn) };
    }

    await this.complete(id);
    return { done: true as const };
  }

  // ---------- Integrity ----------

  logIntegrity(id: string, candidateKey: string, type: string, detail?: string) {
    this.assertCandidate(id, candidateKey);
    const allowed = ['tab_hidden', 'tab_visible', 'window_blur', 'window_focus', 'paste', 'fullscreen_exit'];
    if (!allowed.includes(type)) return;
    this.database.db
      .prepare(
        `INSERT INTO integrity_events (id, interview_id, type, detail, created_at)
         VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(randomUUID(), id, type, (detail ?? '').slice(0, 500));
  }

  private integritySummary(id: string) {
    const events = this.database.db
      .prepare('SELECT type, COUNT(*) as n FROM integrity_events WHERE interview_id=? GROUP BY type')
      .all(id) as unknown as Array<{ type: string; n: number }>;
    const counts = Object.fromEntries(events.map((e) => [e.type, e.n]));

    const turns = this.turns(id).filter((t) => t.answeredAt);
    const durations = turns.map(
      (t) => (Date.parse(t.answeredAt!) - Date.parse(t.questionAt)) / 1000,
    );
    const thinking = turns
      .filter((t) => t.firstSpeechAt)
      .map((t) => (Date.parse(t.firstSpeechAt!) - Date.parse(t.questionAt)) / 1000);

    const flags: string[] = [];
    if ((counts['tab_hidden'] ?? 0) >= 2) flags.push(`switched away from tab ${counts['tab_hidden']} times`);
    if ((counts['paste'] ?? 0) >= 1) flags.push(`pasted into answer ${counts['paste']} time(s)`);
    if (durations.length >= 4) {
      const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
      const sd = Math.sqrt(durations.reduce((a, b) => a + (b - mean) ** 2, 0) / durations.length);
      if (mean > 0 && sd / mean < 0.25) {
        flags.push('flatline timing: every answer took a suspiciously similar duration');
      }
    }
    return { counts, durationsSec: durations.map((d) => Math.round(d)), thinkingSec: thinking.map((t) => Math.round(t)), flags };
  }

  // ---------- Scoring ----------

  private async complete(id: string) {
    const r = this.row(id);
    const rubric = JSON.parse(r.rubric) as string[];
    const turns = this.turns(id).filter((t) => t.answeredAt);
    const integrity = this.integritySummary(id);

    let report: Record<string, unknown>;
    if (this.llm.configured) {
      const qa = turns
        .map((t) => `Q${t.isFollowUp ? ' (follow-up)' : ''}: ${t.question}\nA: ${t.answer}`)
        .join('\n\n');
      report = await this.llm.completeJson(
        `You score a completed structured interview against a rubric. Rules:
- Score each rubric criterion 1-5 with 1-2 sentence evidence QUOTING the candidate's actual words.
- recommendation: advance | borderline | reject — this is a RECOMMENDATION; a human decides.
- candidateFeedback: 2-4 constructive sentences the candidate will read (strengths + one growth area). Professional, specific, kind. Never mention integrity signals here.
- Do not invent anything not present in the answers.`,
        `Role: ${r.role_title}\nRubric: ${rubric.join(', ')}\n\nInterview:\n${qa}\n\nReturn {"criteria": [{"name": "...", "score": 1-5, "evidence": "..."}], "overallScore": 1-5, "recommendation": "advance|borderline|reject", "summary": "...", "candidateFeedback": "..."}.`,
        {
          criteria: rubric.map((name) => ({ name, score: 0, evidence: 'scoring unavailable' })),
          overallScore: 0,
          recommendation: 'borderline',
          summary: 'AI scoring unavailable — review the transcript manually.',
          candidateFeedback:
            'Thank you for completing the interview. The team will review your responses and follow up.',
        },
        1500,
      );
    } else {
      report = {
        criteria: rubric.map((name) => ({ name, score: 0, evidence: 'AI not configured' })),
        overallScore: 0,
        recommendation: 'borderline',
        summary: 'AI not configured — review the transcript manually.',
        candidateFeedback:
          'Thank you for completing the interview. The team will review your responses and follow up.',
      };
    }

    report.integrity = integrity;
    this.database.db
      .prepare(
        `UPDATE interviews SET status='completed', report=?, completed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      )
      .run(JSON.stringify(report), id);
  }

  /** Recruiter report: scores, evidence, integrity, full transcript. */
  report(id: string, recruiterKey: string) {
    const r = this.assertRecruiter(id, recruiterKey);
    return {
      id: r.id,
      roleTitle: r.role_title,
      status: r.status,
      candidateName: r.candidate_name,
      createdAt: r.created_at,
      completedAt: r.completed_at,
      report: r.report ? JSON.parse(r.report) : null,
      turns: this.turns(id),
      humanDecisionRequired: true,
    };
  }

  /** Candidate-facing outcome: instant, constructive, no integrity details. */
  feedback(id: string, candidateKey: string) {
    const r = this.assertCandidate(id, candidateKey);
    const report = r.report ? JSON.parse(r.report) : null;
    return {
      status: r.status,
      roleTitle: r.role_title,
      feedback: report?.candidateFeedback ?? null,
    };
  }
}
