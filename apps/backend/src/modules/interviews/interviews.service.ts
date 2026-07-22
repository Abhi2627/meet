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

export interface Panelist {
  name: string;
  focus: string;
}

export interface PanelQuestion {
  text: string;
  panelist: string; // panelist name
}

export interface Turn {
  id: string;
  turnIndex: number;
  question: string;
  panelist: string | null;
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
  panel: Panelist[];
}

/**
 * Default AI panel — like a 4-person interview panel, each with a focus.
 * All clearly labeled AI to the candidate.
 */
const DEFAULT_PANEL: Panelist[] = [
  { name: 'Panelist A', focus: 'Technical depth' },
  { name: 'Panelist B', focus: 'Problem solving' },
  { name: 'Panelist C', focus: 'Behavioral & teamwork' },
  { name: 'Panelist D', focus: 'Role knowledge & motivation' },
];

const DEFAULT_QUESTIONS = [
  'Tell me about yourself and why this role interests you.',
  'Describe a challenging problem you solved recently — walk me through your approach.',
  'Tell me about a time you worked through a disagreement in a team.',
  'What would you focus on in your first month in this role?',
];
const MAX_FOLLOWUPS_PER_QUESTION = 1;

/**
 * AI panel interview engine (plan §Pillar C, Layer 3).
 * A panel of 3-5 AI interviewers takes turns asking; each panelist scores the
 * full interview INDEPENDENTLY; the ranking uses the aggregate. Candidates
 * receive their full scores and a concrete improvement plan (transparency).
 * The AI recommends; a human decides.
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
    panel?: Panelist[];
  }) {
    const id = `iv-${randomUUID().slice(0, 8)}`;
    const recruiterKey = randomUUID();
    const candidateKey = randomUUID();

    const panel = (input.panel?.length ? input.panel : DEFAULT_PANEL)
      .slice(0, 5)
      .map((p) => ({ name: String(p.name).slice(0, 60), focus: String(p.focus).slice(0, 100) }));

    // Interviews get their own media room (camera/proctoring/recording-ready).
    const { room } = this.meetings.createRoom({ topic: `Interview: ${input.roleTitle}` });
    this.database.db.prepare('UPDATE rooms SET waiting_room = 0 WHERE room = ?').run(room);

    const rubric = (input.rubric ?? []).map((r) => r.trim()).filter(Boolean).slice(0, 12);
    let questions: PanelQuestion[];
    if (input.questions?.length) {
      // Recruiter-provided questions: assign panelists round-robin
      questions = input.questions
        .map((q) => q.trim())
        .filter(Boolean)
        .slice(0, 15)
        .map((text, i) => ({ text, panelist: panel[i % panel.length].name }));
    } else {
      questions = await this.generateQuestions(input.roleTitle, input.jobDescription ?? '', panel);
    }

    this.database.db
      .prepare(
        `INSERT INTO interviews
           (id, room, role_title, job_description, rubric, questions, panel, recruiter_key, candidate_key, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        room,
        input.roleTitle.trim().slice(0, 200),
        (input.jobDescription ?? '').slice(0, 8000),
        JSON.stringify(rubric),
        JSON.stringify(questions),
        JSON.stringify(panel),
        recruiterKey,
        candidateKey,
      );

    return { id, recruiterKey, candidateKey, room, questions, panel };
  }

  private async generateQuestions(
    role: string,
    jd: string,
    panel: Panelist[],
  ): Promise<PanelQuestion[]> {
    const fallback = DEFAULT_QUESTIONS.map((text, i) => ({
      text,
      panelist: panel[i % panel.length].name,
    }));
    if (!this.llm.configured) return fallback;
    try {
      const result = await this.llm.completeJson<{
        questions: Array<{ text: string; panelist: string }>;
      }>(
        `You prepare questions for an AI interview PANEL. Each panelist has a focus area; write 1-2 concise questions per panelist matching their focus. Every candidate for this role gets the SAME questions (fairness).`,
        `Role: ${role}\nJob description: ${jd || '(none)'}\nPanel:\n${panel
          .map((p) => `- ${p.name}: ${p.focus}`)
          .join('\n')}\nReturn {"questions": [{"text": "...", "panelist": "<panelist name>"}]}.`,
        { questions: [] },
        1200,
      );
      const valid = (result.questions ?? [])
        .filter((q) => q?.text?.trim() && panel.some((p) => p.name === q.panelist))
        .map((q) => ({ text: q.text.trim(), panelist: q.panelist }));
      return valid.length >= 3 ? valid.slice(0, 10) : fallback;
    } catch {
      return fallback;
    }
  }

  private row(id: string) {
    const r = this.database.db.prepare('SELECT * FROM interviews WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!r) throw new NotFoundException('interview not found');
    return r;
  }

  private parseQuestions(r: Record<string, any>): PanelQuestion[] {
    const raw = JSON.parse(r.questions) as Array<string | PanelQuestion>;
    return raw.map((q) =>
      typeof q === 'string' ? { text: q, panelist: 'Interviewer' } : q,
    );
  }

  private parsePanel(r: Record<string, any>): Panelist[] {
    try {
      const p = JSON.parse(r.panel ?? '[]') as Panelist[];
      return p.length ? p : [{ name: 'Interviewer', focus: 'General' }];
    } catch {
      return [{ name: 'Interviewer', focus: 'General' }];
    }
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
      panel: this.parsePanel(r),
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
      panelist: r.panelist,
      isFollowUp: !!r.is_follow_up,
      answer: r.answer,
      questionAt: r.question_at,
      firstSpeechAt: r.first_speech_at,
      answeredAt: r.answered_at,
    }));
  }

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
    const questions = this.parseQuestions(r);
    const askedBase = turns.filter((t) => !t.isFollowUp).length;
    if (askedBase >= questions.length) return { done: true as const };
    const q = questions[askedBase];
    const turn = this.insertTurn(id, turns.length, q.text, q.panelist, false);
    return { done: false as const, ...this.questionPayload(id, turn) };
  }

  private insertTurn(
    id: string,
    index: number,
    question: string,
    panelist: string | null,
    isFollowUp: boolean,
  ): Turn {
    const turnId = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO interview_turns (id, interview_id, turn_index, question, panelist, is_follow_up, question_at)
         VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(turnId, id, index, question, panelist, isFollowUp ? 1 : 0);
    return this.turns(id).find((t) => t.id === turnId)!;
  }

  private questionPayload(id: string, turn: Turn) {
    const r = this.row(id);
    const questions = this.parseQuestions(r);
    const panel = this.parsePanel(r);
    const panelist = panel.find((p) => p.name === turn.panelist);
    return {
      question: turn.question,
      isFollowUp: turn.isFollowUp,
      panelist: turn.panelist ?? 'Interviewer',
      panelistFocus: panelist?.focus ?? '',
      progress: {
        asked: this.turns(id).filter((t) => !t.isFollowUp).length,
        total: questions.length,
      },
    };
  }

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

    // Follow-up probe by the SAME panelist (max 1 per base question)
    if (!open.isFollowUp && this.llm.configured) {
      try {
        const panel = this.parsePanel(r);
        const panelist = panel.find((p) => p.name === open.panelist);
        const decision = await this.llm.completeJson<{
          action: 'followup' | 'next';
          followup?: string;
        }>(
          `You are ${open.panelist ?? 'an interviewer'} (${panelist?.focus ?? 'general'}) on an interview panel. Given your question and the candidate's answer, decide whether ONE probing follow-up would reveal depth (vague answer, claims without specifics) or whether to yield to the next panelist. Follow-ups must probe THEIR answer specifically.`,
          `Role: ${r.role_title}\nYour question: ${open.question}\nAnswer: ${text}\nReturn {"action": "followup", "followup": "..."} or {"action": "next"}.`,
          { action: 'next' },
          300,
        );
        if (decision.action === 'followup' && decision.followup?.trim()) {
          const turn = this.insertTurn(id, turns.length, decision.followup.trim(), open.panelist, true);
          return { done: false as const, ...this.questionPayload(id, turn) };
        }
      } catch (e) {
        this.logger.warn(`follow-up decision failed: ${(e as Error).message}`);
      }
    }

    const questions = this.parseQuestions(r);
    const askedBase = this.turns(id).filter((t) => !t.isFollowUp).length;
    if (askedBase < questions.length) {
      const q = questions[askedBase];
      const turn = this.insertTurn(id, this.turns(id).length, q.text, q.panelist, false);
      return { done: false as const, ...this.questionPayload(id, turn) };
    }

    await this.complete(id);
    return { done: true as const };
  }

  // ---------- Integrity ----------

  logIntegrity(id: string, candidateKey: string, type: string, detail?: string) {
    this.assertCandidate(id, candidateKey);
    const allowed = [
      // window/focus signals
      'tab_hidden', 'tab_visible', 'window_blur', 'window_focus', 'paste', 'fullscreen_exit',
      // camera-based proctoring signals (client-side face detection)
      'no_face', 'multiple_faces', 'looking_away', 'second_voice', 'camera_denied',
    ];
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
    // Each flag carries a weight; the total drives an overall risk level so a
    // reviewer sees severity at a glance. Flags are review signals, never an
    // automatic reject (plan §6).
    const flags: string[] = [];
    let risk = 0;
    const add = (msg: string, weight: number) => {
      flags.push(msg);
      risk += weight;
    };

    if ((counts['tab_hidden'] ?? 0) >= 2) add(`switched away from tab ${counts['tab_hidden']} times`, 1);
    if ((counts['paste'] ?? 0) >= 1) add(`pasted into answer ${counts['paste']} time(s)`, 1);
    // Camera-based signals (thresholds tolerate brief, innocent occurrences)
    if ((counts['multiple_faces'] ?? 0) >= 2)
      add(`another person was visible on camera ${counts['multiple_faces']} times`, 3);
    if ((counts['no_face'] ?? 0) >= 4)
      add(`candidate was off-camera ${counts['no_face']} times`, 2);
    if ((counts['looking_away'] ?? 0) >= 6)
      add(`looked away from the screen frequently (${counts['looking_away']}x)`, 1);
    if ((counts['second_voice'] ?? 0) >= 1)
      add(`a second voice was detected ${counts['second_voice']} time(s)`, 3);
    if ((counts['camera_denied'] ?? 0) >= 1)
      add('camera access was denied or unavailable during the interview', 1);
    if (durations.length >= 4) {
      const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
      const sd = Math.sqrt(durations.reduce((a, b) => a + (b - mean) ** 2, 0) / durations.length);
      if (mean > 0 && sd / mean < 0.25) {
        add('flatline timing: every answer took a suspiciously similar duration', 2);
      }
    }

    const riskLevel = risk === 0 ? 'clear' : risk <= 2 ? 'low' : risk <= 5 ? 'medium' : 'high';
    return { counts, durationsSec: durations.map((d) => Math.round(d)), flags, riskLevel };
  }

  // ---------- Panel scoring ----------

  private async complete(id: string) {
    const r = this.row(id);
    const panel = this.parsePanel(r);
    const rubric = JSON.parse(r.rubric ?? '[]') as string[];
    const turns = this.turns(id).filter((t) => t.answeredAt);
    const integrity = this.integritySummary(id);

    const qa = turns
      .map((t) => `[asked by ${t.panelist ?? 'panel'}${t.isFollowUp ? ', follow-up' : ''}] Q: ${t.question}\nA: ${t.answer}`)
      .join('\n\n');

    const fallbackReport = {
      panelScores: panel.map((p) => ({
        panelist: p.name,
        focus: p.focus,
        score: 0,
        evidence: 'scoring unavailable',
        notes: '',
      })),
      overallScore: 0,
      recommendation: 'borderline',
      summary: 'AI scoring unavailable — review the transcript manually.',
      candidateFeedback: {
        summary: 'Thank you for completing the panel interview. The team will review your responses.',
        strengths: [],
        improvements: [],
      },
    };

    let report: Record<string, any>;
    if (!this.llm.configured) {
      report = fallbackReport;
    } else {
      // 1. Each panelist scores INDEPENDENTLY through their own lens
      const panelScores = [];
      for (const p of panel) {
        try {
          const s = await this.llm.completeJson<{
            score: number;
            evidence: string;
            notes: string;
          }>(
            `You are ${p.name}, an interview panelist focused on "${p.focus}". Score this candidate 1-5 STRICTLY through your focus area, using only the transcript. Quote the candidate's actual words as evidence. Be independent — do not consider other areas.`,
            `Role: ${r.role_title}\nRubric hints: ${rubric.join(', ') || '(none)'}\n\nInterview:\n${qa}\n\nReturn {"score": 1-5, "evidence": "...", "notes": "one sentence for the hiring team"}.`,
            { score: 0, evidence: 'scoring failed', notes: '' },
            400,
          );
          panelScores.push({
            panelist: p.name,
            focus: p.focus,
            score: Math.max(0, Math.min(5, Number(s.score) || 0)),
            evidence: s.evidence ?? '',
            notes: s.notes ?? '',
          });
        } catch (e) {
          this.logger.warn(`panelist ${p.name} scoring failed: ${(e as Error).message}`);
          panelScores.push({ panelist: p.name, focus: p.focus, score: 0, evidence: 'scoring failed', notes: '' });
        }
      }
      const valid = panelScores.filter((s) => s.score > 0);
      const overallScore = valid.length
        ? Math.round((valid.reduce((n, s) => n + s.score, 0) / valid.length) * 10) / 10
        : 0;

      // 2. Aggregate: recommendation + full-transparency candidate feedback
      let agg;
      try {
        agg = await this.llm.completeJson<{
          recommendation: 'advance' | 'borderline' | 'reject';
          summary: string;
          candidateFeedback: { summary: string; strengths: string[]; improvements: string[] };
        }>(
          `You aggregate an interview panel's scores into a hiring-team summary AND candidate-facing feedback. Rules for candidateFeedback (the candidate WILL read it):
- summary: 2-3 constructive sentences on how the interview went.
- strengths: 2-3 specific things they did well, grounded in their answers.
- improvements: 2-3 specific, actionable things to work on ("practice X", "prepare concrete examples of Y") — this is the growth plan for candidates who don't advance.
- Professional, specific, kind. Never mention integrity signals or the recommendation.`,
          `Role: ${r.role_title}\nPanel scores:\n${panelScores
            .map((s) => `${s.panelist} (${s.focus}): ${s.score}/5 — ${s.notes}`)
            .join('\n')}\n\nInterview:\n${qa}\n\nReturn {"recommendation": "advance|borderline|reject", "summary": "...", "candidateFeedback": {"summary": "...", "strengths": ["..."], "improvements": ["..."]}}.`,
          {
            recommendation: 'borderline' as const,
            summary: 'Aggregate unavailable.',
            candidateFeedback: fallbackReport.candidateFeedback,
          },
          900,
        );
      } catch {
        agg = {
          recommendation: 'borderline' as const,
          summary: 'Aggregate unavailable.',
          candidateFeedback: fallbackReport.candidateFeedback,
        };
      }

      report = { panelScores, overallScore, ...agg };
    }

    report.integrity = integrity;
    this.database.db
      .prepare(
        `UPDATE interviews SET status='completed', report=?, completed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      )
      .run(JSON.stringify(report), id);
  }

  /** Recruiter report: panel breakdown, integrity, transcript. */
  report(id: string, recruiterKey: string) {
    const r = this.assertRecruiter(id, recruiterKey);
    return {
      id: r.id,
      roleTitle: r.role_title,
      status: r.status,
      candidateName: r.candidate_name,
      panel: this.parsePanel(r),
      createdAt: r.created_at,
      completedAt: r.completed_at,
      report: r.report ? JSON.parse(r.report) : null,
      turns: this.turns(id),
      humanDecisionRequired: true,
    };
  }

  /**
   * Candidate outcome: FULL transparency — panel scores + improvement plan.
   * (Integrity signals and the hiring recommendation stay internal.)
   */
  feedback(id: string, candidateKey: string) {
    const r = this.assertCandidate(id, candidateKey);
    const report = r.report ? JSON.parse(r.report) : null;
    return {
      status: r.status,
      roleTitle: r.role_title,
      overallScore: report?.overallScore ?? null,
      panelScores: (report?.panelScores ?? []).map((s: any) => ({
        panelist: s.panelist,
        focus: s.focus,
        score: s.score,
      })),
      feedback: report?.candidateFeedback ?? null,
    };
  }
}
