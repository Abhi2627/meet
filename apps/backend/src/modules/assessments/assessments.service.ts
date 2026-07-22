import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';
import { LlmService } from '../ai/llm.service';
import { CodeRunnerService, CodeTest } from './code-runner.service';

export interface McqQuestion {
  id: string;
  type: 'mcq';
  section: string;
  prompt: string;
  options: string[];
  answerIndex: number; // never sent to candidates
}

export interface TextQuestion {
  id: string;
  type: 'text';
  section: string;
  prompt: string;
  expected: string; // grading notes; never sent to candidates
}

export interface CodeQuestion {
  id: string;
  type: 'code';
  section: string;
  prompt: string;
  starterCode: string;
  tests: CodeTest[]; // never sent to candidates in full (calls visible, expected hidden)
}

export type Question = McqQuestion | TextQuestion | CodeQuestion;

const MCQ_POINTS = 1;
const TEXT_POINTS = 2;
const CODE_POINTS = 4;

/**
 * Hiring funnel Layer 2: live online assessment (plan §Pillar C).
 * - Per-attempt question seeding (shuffled order) to kill answer-sharing.
 * - Server-enforced deadline.
 * - MCQ auto-scored; text answers LLM-scored against grading notes.
 * - Candidate feedback is TEMPLATE-GOVERNED (built from section scores, no AI
 *   free-text) with an appeal path — instant, constructive, legally careful.
 * - Recruiter gets a ranked list with integrity flags; a human decides.
 */
@Injectable()
export class AssessmentsService {
  private readonly logger = new Logger(AssessmentsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly llm: LlmService,
    private readonly codeRunner: CodeRunnerService,
  ) {}

  // ---------- Creation ----------

  async create(input: {
    roleTitle: string;
    jobDescription?: string;
    durationMinutes?: number;
    questions?: Array<Partial<Question>>;
  }) {
    const id = `oa-${randomUUID().slice(0, 8)}`;
    const recruiterKey = randomUUID();
    const candidateKey = randomUUID();

    let questions: Question[];
    if (input.questions?.length) {
      questions = input.questions.map((q, i) => this.normalizeQuestion(q, i));
    } else {
      questions = await this.generateQuestions(input.roleTitle, input.jobDescription ?? '');
    }
    if (questions.length < 2) throw new BadRequestException('at least 2 questions required');

    this.database.db
      .prepare(
        `INSERT INTO assessments (id, role_title, recruiter_key, candidate_key, questions, duration_minutes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        input.roleTitle.trim().slice(0, 200),
        recruiterKey,
        candidateKey,
        JSON.stringify(questions),
        Math.min(Math.max(input.durationMinutes ?? 30, 5), 240),
      );
    return { id, recruiterKey, candidateKey, questionCount: questions.length };
  }

  private normalizeQuestion(q: Partial<Question>, i: number): Question {
    const base = {
      id: `q${i + 1}`,
      section: (q.section ?? 'General').toString().slice(0, 60),
      prompt: (q.prompt ?? '').toString().slice(0, 2000),
    };
    if (!base.prompt) throw new BadRequestException(`question ${i + 1}: prompt required`);
    if (q.type === 'mcq') {
      const mcq = q as Partial<McqQuestion>;
      if (!mcq.options || mcq.options.length < 2 || mcq.answerIndex == null) {
        throw new BadRequestException(`question ${i + 1}: mcq needs options + answerIndex`);
      }
      return { ...base, type: 'mcq', options: mcq.options.map(String), answerIndex: mcq.answerIndex };
    }
    if (q.type === 'code') {
      const cq = q as Partial<CodeQuestion>;
      const tests = (cq.tests ?? []).filter((t) => t?.call?.trim());
      if (tests.length < 1) {
        throw new BadRequestException(`question ${i + 1}: code question needs at least 1 test`);
      }
      return {
        ...base,
        type: 'code',
        starterCode: (cq.starterCode ?? '// write your solution here').toString().slice(0, 4000),
        tests: tests.slice(0, 20).map((t) => ({ call: String(t.call).slice(0, 500), expected: t.expected })),
      };
    }
    return { ...base, type: 'text', expected: ((q as Partial<TextQuestion>).expected ?? '').toString().slice(0, 2000) };
  }

  private async generateQuestions(role: string, jd: string): Promise<Question[]> {
    if (!this.llm.configured) {
      throw new BadRequestException(
        'No questions provided and AI is not configured to generate them.',
      );
    }
    const result = await this.llm.completeJson<{
      questions: Array<{
        type: 'mcq' | 'text';
        section: string;
        prompt: string;
        options?: string[];
        answerIndex?: number;
        expected?: string;
      }>;
    }>(
      `You write online-assessment questions for a job role: 5 multiple-choice (4 options each, one correct), 2 short-answer, and — ONLY for technical/engineering roles — 1 JavaScript coding question. Group by section. Every candidate gets the same questions (fairness) — order is shuffled per candidate separately.
For short-answer include "expected": key points a good answer covers.
For code: "starterCode" defines an empty function signature; "tests" are call/expected pairs where call is a JS expression invoking that function (e.g. {"call": "add(2,3)", "expected": 5}). Keep the problem solvable in under 15 lines without libraries.`,
      `Role: ${role}\nJob description: ${jd || '(none)'}\nReturn {"questions": [{"type": "mcq", "section": "...", "prompt": "...", "options": ["..."], "answerIndex": 0} | {"type": "text", "section": "...", "prompt": "...", "expected": "..."} | {"type": "code", "section": "...", "prompt": "...", "starterCode": "function f(...) {\\n}", "tests": [{"call": "f(1)", "expected": 1}]}]}.`,
      { questions: [] },
      2000,
    );
    return (result.questions ?? []).map((q, i) => this.normalizeQuestion(q, i));
  }

  // ---------- Access ----------

  private row(id: string) {
    const r = this.database.db.prepare('SELECT * FROM assessments WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!r) throw new NotFoundException('assessment not found');
    return r;
  }

  meta(id: string, candidateKey: string) {
    const r = this.row(id);
    if (r.candidate_key !== candidateKey) throw new ForbiddenException('invalid link');
    const questions = JSON.parse(r.questions) as Question[];
    return {
      id: r.id,
      roleTitle: r.role_title,
      durationMinutes: r.duration_minutes,
      questionCount: questions.length,
    };
  }

  // ---------- Attempts ----------

  /** Start an attempt: per-attempt seeded question order, server-side deadline. */
  startAttempt(id: string, candidateKey: string, candidateName: string) {
    const r = this.row(id);
    if (r.candidate_key !== candidateKey) throw new ForbiddenException('invalid link');
    if (!candidateName.trim()) throw new BadRequestException('name required');

    const questions = JSON.parse(r.questions) as Question[];
    const order = questions.map((q) => q.id).sort(() => Math.random() - 0.5);
    const attemptId = `at-${randomUUID().slice(0, 8)}`;
    const attemptKey = randomUUID();
    const deadline = new Date(Date.now() + r.duration_minutes * 60_000 + 30_000).toISOString(); // +30s grace

    this.database.db
      .prepare(
        `INSERT INTO assessment_attempts (id, assessment_id, attempt_key, candidate_name, question_order, started_at, deadline)
         VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)`,
      )
      .run(attemptId, id, attemptKey, candidateName.trim().slice(0, 100), JSON.stringify(order), deadline);

    const byId = new Map(questions.map((q) => [q.id, q]));
    return {
      attemptId,
      attemptKey,
      deadline,
      durationMinutes: r.duration_minutes,
      // Candidate view: seeded order, no answers/grading notes/expected outputs
      questions: order.map((qid) => {
        const q = byId.get(qid)!;
        if (q.type === 'mcq') {
          return { id: q.id, type: q.type, section: q.section, prompt: q.prompt, options: q.options };
        }
        if (q.type === 'code') {
          return {
            id: q.id,
            type: q.type,
            section: q.section,
            prompt: q.prompt,
            starterCode: q.starterCode,
            testCalls: q.tests.map((t) => t.call), // calls visible, expected hidden
          };
        }
        return { id: q.id, type: q.type, section: q.section, prompt: q.prompt };
      }),
    };
  }

  private attemptRow(attemptId: string) {
    const r = this.database.db
      .prepare('SELECT * FROM assessment_attempts WHERE id = ?')
      .get(attemptId) as Record<string, any> | undefined;
    if (!r) throw new NotFoundException('attempt not found');
    return r;
  }

  /** Candidate pre-submit test run for a code question (results, not scores). */
  async runCode(attemptId: string, attemptKey: string, questionId: string, code: string) {
    const a = this.attemptRow(attemptId);
    if (a.attempt_key !== attemptKey) throw new ForbiddenException('invalid attempt key');
    if (a.status !== 'in_progress') throw new BadRequestException('attempt already submitted');
    if (Date.now() > Date.parse(a.deadline)) throw new BadRequestException('time is up');

    const assessment = this.row(a.assessment_id);
    const questions = JSON.parse(assessment.questions) as Question[];
    const q = questions.find((x) => x.id === questionId);
    if (!q || q.type !== 'code') throw new BadRequestException('not a code question');

    const results = await this.codeRunner.run((code ?? '').slice(0, 20_000), q.tests);
    // Candidate sees pass/fail + errors, never the expected values
    return {
      results: results.map((r) => ({ call: r.call, pass: r.pass, error: r.error })),
      passed: results.filter((r) => r.pass).length,
      total: results.length,
    };
  }

  /** Submit answers; score; return templated candidate feedback. */
  async submit(
    attemptId: string,
    attemptKey: string,
    answers: Record<string, string | number>,
    events: Array<{ type: string; at?: string }>,
    typingStats?: Array<{ questionId: string; totalChars: number; burstChars: number }>,
  ) {
    const a = this.attemptRow(attemptId);
    if (a.attempt_key !== attemptKey) throw new ForbiddenException('invalid attempt key');
    if (a.status !== 'in_progress') throw new BadRequestException('attempt already submitted');
    const late = Date.now() > Date.parse(a.deadline);

    const assessment = this.row(a.assessment_id);
    const questions = JSON.parse(assessment.questions) as Question[];

    // Score per section
    const sections = new Map<string, { earned: number; max: number }>();
    const bump = (section: string, earned: number, max: number) => {
      const s = sections.get(section) ?? { earned: 0, max: 0 };
      s.earned += earned;
      s.max += max;
      sections.set(section, s);
    };

    for (const q of questions) {
      const ans = answers?.[q.id];
      if (q.type === 'mcq') {
        bump(q.section, Number(ans) === q.answerIndex ? MCQ_POINTS : 0, MCQ_POINTS);
      } else if (q.type === 'code') {
        const code = (ans ?? '').toString().slice(0, 20_000);
        let earned = 0;
        if (code.trim()) {
          const results = await this.codeRunner.run(code, q.tests);
          const passed = results.filter((r) => r.pass).length;
          earned = Math.round(CODE_POINTS * (passed / Math.max(1, results.length)));
        }
        bump(q.section, earned, CODE_POINTS);
      } else {
        const text = (ans ?? '').toString().slice(0, 4000);
        let earned = 0;
        if (text.trim() && this.llm.configured) {
          try {
            const graded = await this.llm.completeJson<{ points: number }>(
              `You grade a short-answer response against grading notes. Award 0 (missing/wrong), 1 (partially covers the key points), or 2 (covers the key points). Be consistent and strict.`,
              `Question: ${q.prompt}\nGrading notes: ${q.expected}\nAnswer: ${text}\nReturn {"points": 0|1|2}.`,
              { points: 0 },
              100,
            );
            earned = Math.max(0, Math.min(TEXT_POINTS, Number(graded.points) || 0));
          } catch (e) {
            this.logger.warn(`text grading failed: ${(e as Error).message}`);
          }
        }
        bump(q.section, earned, TEXT_POINTS);
      }
    }

    const sectionScores = [...sections.entries()].map(([section, s]) => ({
      section,
      earned: s.earned,
      max: s.max,
      pct: Math.round((s.earned / Math.max(1, s.max)) * 100),
    }));
    const score = sectionScores.reduce((n, s) => n + s.earned, 0);
    const maxScore = sectionScores.reduce((n, s) => n + s.max, 0);

    // Integrity: keep only known event types, cap volume
    const cleanEvents = (events ?? [])
      .filter((e) => ['tab_hidden', 'window_blur', 'paste'].includes(e?.type))
      .slice(0, 200);
    const flags: string[] = [];
    const count = (t: string) => cleanEvents.filter((e) => e.type === t).length;
    if (count('tab_hidden') >= 3) flags.push(`left the tab ${count('tab_hidden')} times`);
    if (count('paste') >= 1) flags.push(`pasted content ${count('paste')} time(s)`);
    if (late) flags.push('submitted after the deadline');
    // Typing-pattern integrity: code that mostly appeared in large bursts
    for (const ts of typingStats ?? []) {
      if (
        ts?.totalChars > 100 &&
        ts.burstChars / ts.totalChars > 0.6 &&
        questions.some((q) => q.id === ts.questionId && q.type === 'code')
      ) {
        flags.push(`code for ${ts.questionId} appeared mostly in large bursts (possible external paste)`);
      }
    }

    const feedback = this.templateFeedback(assessment.role_title, sectionScores);

    this.database.db
      .prepare(
        `UPDATE assessment_attempts SET answers=?, events=?, score=?, max_score=?, section_scores=?,
         status=?, feedback=?, completed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      )
      .run(
        JSON.stringify(answers ?? {}),
        JSON.stringify({ events: cleanEvents, flags }),
        score,
        maxScore,
        JSON.stringify(sectionScores),
        late ? 'submitted_late' : 'submitted',
        feedback,
        attemptId,
      );

    // Candidate response: instant, templated, no integrity details
    return { score, maxScore, sections: sectionScores, feedback, late };
  }

  /**
   * Template-governed candidate feedback (plan §6: rejection-reason liability).
   * Built ONLY from section percentages — no AI free-text reaches candidates.
   */
  private templateFeedback(
    role: string,
    sections: Array<{ section: string; pct: number }>,
  ): string {
    const strong = sections.filter((s) => s.pct >= 80).map((s) => s.section);
    const adequate = sections.filter((s) => s.pct >= 50 && s.pct < 80).map((s) => s.section);
    const weak = sections.filter((s) => s.pct < 50).map((s) => s.section);
    const parts: string[] = [
      `Thank you for completing the assessment for ${role}. Here is your section-level result:`,
    ];
    if (strong.length) parts.push(`Strong performance: ${strong.join(', ')}.`);
    if (adequate.length) parts.push(`Adequate with room to grow: ${adequate.join(', ')}.`);
    if (weak.length) parts.push(`Below the bar this time: ${weak.join(', ')} — focused practice here would make the biggest difference.`);
    parts.push(
      'A human reviewer sees every result before any decision is made. If you believe something went wrong technically, reply to your invitation email to request a review.',
    );
    return parts.join(' ');
  }

  /** Recruiter: ranked results with integrity flags. */
  results(id: string, recruiterKey: string) {
    const r = this.row(id);
    if (r.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');
    const rows = this.database.db
      .prepare('SELECT * FROM assessment_attempts WHERE assessment_id = ? ORDER BY score DESC')
      .all(id) as unknown as Array<Record<string, any>>;
    return {
      id: r.id,
      roleTitle: r.role_title,
      durationMinutes: r.duration_minutes,
      humanDecisionRequired: true,
      attempts: rows.map((a) => ({
        attemptId: a.id,
        candidateName: a.candidate_name,
        status: a.status,
        score: a.score,
        maxScore: a.max_score,
        sections: a.section_scores ? JSON.parse(a.section_scores) : [],
        integrityFlags: a.events ? (JSON.parse(a.events).flags ?? []) : [],
        startedAt: a.started_at,
        completedAt: a.completed_at,
      })),
    };
  }
}
