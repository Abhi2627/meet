import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';
import { ProfileIntelService, ProfileLink } from './profile-intel.service';
import { AssessmentsService } from '../assessments/assessments.service';
import { InterviewsService } from '../interviews/interviews.service';
import { MeetingsService } from '../meetings/meetings.service';
import { LlmService } from '../ai/llm.service';
import { NotificationsService } from './notifications.service';

export type Stage =
  | 'applied'
  | 'oa_invited'
  | 'interview_invited'
  | 'advanced'
  | 'rejected';

/**
 * Funnel glue (plan §Pillar C): one pipeline from application to human
 * decision. Every stage change is appended to an audit history (fairness/
 * compliance requirement). Rejections are instant and template-governed.
 * Candidates see invites and outcomes on their status page immediately
 * (email hooks come with the platform phase).
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profileIntel: ProfileIntelService,
    private readonly assessments: AssessmentsService,
    private readonly interviews: InterviewsService,
    private readonly meetings: MeetingsService,
    private readonly llm: LlmService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------- Jobs ----------

  async create(input: {
    roleTitle: string;
    jd?: string;
    withAssessment?: boolean;
    recruiterId?: string;
  }) {
    const id = `job-${randomUUID().slice(0, 8)}`;
    const recruiterKey = randomUUID();
    const applyKey = randomUUID();

    let assessmentId: string | null = null;
    let assessmentCandidatePath: string | null = null;
    if (input.withAssessment) {
      const oa = await this.assessments.create({
        roleTitle: input.roleTitle,
        jobDescription: input.jd,
      });
      assessmentId = oa.id;
      assessmentCandidatePath = `/assessment/${oa.id}?key=${oa.candidateKey}`;
    }

    this.database.db
      .prepare(
        `INSERT INTO jobs (id, role_title, jd, recruiter_key, apply_key, assessment_id, recruiter_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        input.roleTitle.trim().slice(0, 200),
        (input.jd ?? '').slice(0, 10_000),
        recruiterKey,
        applyKey,
        assessmentId ? JSON.stringify({ id: assessmentId, path: assessmentCandidatePath }) : null,
        input.recruiterId ?? null,
      );
    return { id, recruiterKey, applyKey };
  }

  private jobRow(id: string) {
    const r = this.database.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!r) throw new NotFoundException('job not found');
    return r;
  }

  meta(id: string, applyKey: string) {
    const r = this.jobRow(id);
    if (r.apply_key !== applyKey) throw new ForbiddenException('invalid apply link');
    return { id: r.id, roleTitle: r.role_title, jd: r.jd };
  }

  // ---------- Applications ----------

  async apply(
    jobId: string,
    applyKey: string,
    input: {
      name: string;
      email: string;
      links: Array<{ url: string }>;
      consent: boolean;
      resumeText?: string;
    },
  ) {
    const job = this.jobRow(jobId);
    if (job.apply_key !== applyKey) throw new ForbiddenException('invalid apply link');
    if (!input.name?.trim() || !input.email?.trim()) {
      throw new BadRequestException('name and email are required');
    }
    if (input.consent !== true) {
      throw new BadRequestException(
        'consent is required: candidates must authorize review of the profiles they submit',
      );
    }

    const links: ProfileLink[] = (input.links ?? [])
      .map((l) => (l?.url ?? '').toString().trim())
      .filter((u) => /^https?:\/\/\S+$/.test(u))
      .slice(0, 10)
      .map((url) => ({ platform: this.profileIntel.detectPlatform(url), url }));

    // Layer 1: profile intelligence — resume + links analyzed INSIDE the
    // platform; the company only ever sees the evaluation, never the materials.
    const resumeText = (input.resumeText ?? '').slice(0, 50_000);
    const report = await this.profileIntel.analyze(job.role_title, job.jd, links, resumeText);

    const id = `app-${randomUUID().slice(0, 8)}`;
    const statusKey = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO job_applications
           (id, job_id, status_key, name, email, links, consent, resume_text, profile_report, stage, history, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'applied', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        jobId,
        statusKey,
        input.name.trim().slice(0, 100),
        input.email.trim().slice(0, 200),
        JSON.stringify(links),
        resumeText || null,
        JSON.stringify(report),
        JSON.stringify([this.event('applied', 'application received; profile analysis completed')]),
      );
    await this.notifications.enqueue({
      applicationId: id,
      jobId,
      kind: 'applied',
      subject: `Application received — ${job.role_title}`,
      body: 'Thanks for applying. Your resume and profiles have been analyzed. Track your progress and any next steps here.',
      actionUrl: `/application/${id}?key=${statusKey}`,
    });

    return { applicationId: id, statusKey, statusPath: `/application/${id}?key=${statusKey}` };
  }

  private event(stage: string, note: string) {
    return { stage, note, at: new Date().toISOString() };
  }

  private appRow(appId: string) {
    const r = this.database.db
      .prepare('SELECT * FROM job_applications WHERE id = ?')
      .get(appId) as Record<string, any> | undefined;
    if (!r) throw new NotFoundException('application not found');
    return r;
  }

  /** Candidate status page: stage, feedback, and any invite links. */
  status(appId: string, statusKey: string) {
    const a = this.appRow(appId);
    if (a.status_key !== statusKey) throw new ForbiddenException('invalid status link');
    const job = this.jobRow(a.job_id);
    const humanRound = a.human_round ? JSON.parse(a.human_round) : null;
    return {
      roleTitle: job.role_title,
      name: a.name,
      stage: a.stage as Stage,
      feedback: a.feedback,
      oaPath: a.oa_path,
      interviewPath: a.interview_path,
      humanRoundRoom: humanRound?.room ?? null,
      appliedAt: a.created_at,
    };
  }

  // ---------- Recruiter ----------

  dashboard(jobId: string, recruiterKey: string) {
    const job = this.jobRow(jobId);
    if (job.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');
    const rows = this.database.db
      .prepare('SELECT * FROM job_applications WHERE job_id = ? ORDER BY created_at')
      .all(jobId) as unknown as Array<Record<string, any>>;

    // PRIVACY WALL: the company sees evaluations, never candidate materials.
    // Contact details and links unlock only once a human advances the candidate
    // to human rounds. Resume text is NEVER exposed through this endpoint.
    const apps = rows
      .map((a) => {
        const unlocked = a.stage === 'advanced';
        const report = a.profile_report ? JSON.parse(a.profile_report) : null;
        if (report && !unlocked) delete report.declaredUnverified; // contains raw links
        return {
          applicationId: a.id,
          name: a.name,
          email: unlocked ? a.email : null,
          stage: a.stage as Stage,
          links: unlocked ? JSON.parse(a.links) : [],
          contactLocked: !unlocked,
          profileReport: report,
          interviewId: a.interview_id ? JSON.parse(a.interview_id) : null,
          humanRound: a.human_round ? JSON.parse(a.human_round) : null,
          history: JSON.parse(a.history),
          appliedAt: a.created_at,
        };
      })
      .sort((x, y) => (y.profileReport?.fitScore ?? 0) - (x.profileReport?.fitScore ?? 0));

    return {
      id: job.id,
      roleTitle: job.role_title,
      assessment: job.assessment_id ? JSON.parse(job.assessment_id) : null,
      humanDecisionRequired: true,
      applications: apps,
    };
  }

  /** Recruiter actions — every one appended to the audit history. */
  async action(
    jobId: string,
    recruiterKey: string,
    appId: string,
    action: 'invite_oa' | 'invite_interview' | 'reject' | 'advance',
    reason?: string,
  ) {
    const job = this.jobRow(jobId);
    if (job.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');
    const a = this.appRow(appId);
    if (a.job_id !== jobId) throw new BadRequestException('application does not belong to this job');
    if (a.stage === 'rejected') throw new BadRequestException('application already rejected');

    const history = JSON.parse(a.history) as unknown[];
    const set = (fields: Record<string, unknown>, stage: Stage, note: string) => {
      history.push(this.event(stage, note));
      const cols = Object.keys(fields);
      this.database.db
        .prepare(
          `UPDATE job_applications SET stage=?, history=?${cols.map((c) => `, ${c}=?`).join('')} WHERE id=?`,
        )
        .run(stage, JSON.stringify(history), ...cols.map((c) => fields[c] as any), appId);
    };

    const notify = (kind: string, subject: string, body: string, actionUrl?: string) =>
      this.notifications.enqueue({ applicationId: appId, jobId, kind, subject, body, actionUrl });

    switch (action) {
      case 'invite_oa': {
        const oa = job.assessment_id ? JSON.parse(job.assessment_id) : null;
        if (!oa) throw new BadRequestException('this job has no assessment configured');
        set({ oa_path: oa.path }, 'oa_invited', 'invited to online assessment');
        await notify(
          'oa_invited',
          `Online assessment — ${job.role_title}`,
          'You have been invited to a timed, proctored online assessment. Start when you have uninterrupted time.',
          oa.path,
        );
        return { ok: true, stage: 'oa_invited', oaPath: oa.path };
      }
      case 'invite_interview': {
        const iv = await this.interviews.create({
          roleTitle: job.role_title,
          jobDescription: job.jd,
        });
        const interviewPath = `/interview/${iv.id}?key=${iv.candidateKey}`;
        set(
          {
            interview_id: JSON.stringify({ id: iv.id, recruiterKey: iv.recruiterKey }),
            interview_path: interviewPath,
          },
          'interview_invited',
          'invited to AI interview',
        );
        await notify(
          'interview_invited',
          `AI panel interview — ${job.role_title}`,
          'You have been invited to an AI panel interview (~15–20 min). You will receive your full scores and feedback immediately after.',
          interviewPath,
        );
        return {
          ok: true,
          stage: 'interview_invited',
          interviewPath,
          reportPath: `/interviews/${iv.id}/report?key=${iv.recruiterKey}`,
        };
      }
      case 'reject': {
        // Template-governed instant rejection (plan §6) — reason is selected
        // from stage-appropriate templates, never AI free-text.
        const feedback = this.rejectionTemplate(job.role_title, a.stage, reason);
        set({ feedback }, 'rejected', `rejected at stage '${a.stage}'${reason ? ` (${reason})` : ''}`);
        await notify('rejected', `Update on your application — ${job.role_title}`, feedback);
        return { ok: true, stage: 'rejected', feedback };
      }
      case 'advance': {
        set({}, 'advanced', 'advanced to human rounds — contact details unlocked for recruiter');
        await notify(
          'advanced',
          `Good news — ${job.role_title}`,
          'You have advanced to human interview rounds with the team. Watch for your interview room link here.',
        );
        return { ok: true, stage: 'advanced' };
      }
      default:
        throw new BadRequestException('unknown action');
    }
  }

  /** Candidate notification feed (status-key gated). */
  notificationFeed(appId: string, statusKey: string) {
    const a = this.appRow(appId);
    if (a.status_key !== statusKey) throw new ForbiddenException('invalid status link');
    return this.notifications.forApplication(appId);
  }

  // ---------- Candidate data rights (GDPR/DPDP) ----------

  /** Transparency: what personal data is held for this application. */
  dataSummary(appId: string, statusKey: string) {
    const a = this.appRow(appId);
    if (a.status_key !== statusKey) throw new ForbiddenException('invalid status link');
    const links = JSON.parse(a.links ?? '[]') as Array<{ url: string }>;
    const erased = a.stage === 'erased' || a.name === '[erased]';
    return {
      erased,
      held: erased
        ? {}
        : {
            name: !!a.name,
            email: !!a.email,
            resume: !!a.resume_text,
            profileLinks: links.length,
          },
      note: erased
        ? 'Your personal data has been erased. An anonymized record of the hiring decision is retained for audit/compliance only.'
        : 'This data is used only to evaluate your application and is never shared with the company beyond scores and evaluations. You can erase it at any time.',
    };
  }

  /**
   * Right to erasure. Purges PII (name, email, resume, profile links) and the
   * raw profile evidence, replacing them with tombstones. The ANONYMIZED
   * decision record (application ref, fit score, stage history) is retained —
   * this is the lawful basis balance: erase personal data, keep the
   * non-identifying audit trail a bias audit legally requires.
   */
  eraseData(appId: string, statusKey: string) {
    const a = this.appRow(appId);
    if (a.status_key !== statusKey) throw new ForbiddenException('invalid status link');
    if (a.name === '[erased]') return { ok: true, alreadyErased: true };

    // Keep only the non-identifying fit score from the profile report
    let slimReport: Record<string, unknown> | null = null;
    if (a.profile_report) {
      try {
        const rep = JSON.parse(a.profile_report);
        slimReport = { fitScore: rep.fitScore ?? null };
      } catch {
        slimReport = null;
      }
    }
    const history = JSON.parse(a.history ?? '[]') as unknown[];
    history.push(this.event(a.stage, 'candidate exercised right to erasure — personal data purged, anonymized audit record retained'));

    this.database.db
      .prepare(
        `UPDATE job_applications
           SET name='[erased]', email='[erased]', resume_text=NULL, links='[]',
               profile_report=?, human_round=NULL, history=?
         WHERE id=?`,
      )
      .run(slimReport ? JSON.stringify(slimReport) : null, JSON.stringify(history), appId);

    // Purge notification bodies (may contain the role/personal context)
    this.database.db
      .prepare("UPDATE notifications SET body='[erased]', subject='[erased]', action_url=NULL WHERE application_id=?")
      .run(appId);

    return { ok: true, erased: true };
  }

  /**
   * Human round: a real meeting room on the platform, with the AI fairness
   * observer active. Both sides are told the session is monitored — the
   * observer watches the INTERVIEWER for bias/inappropriate questions and the
   * candidate for unfair means. Transparency by design.
   */
  scheduleHumanRound(jobId: string, recruiterKey: string, appId: string) {
    const job = this.jobRow(jobId);
    if (job.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');
    const a = this.appRow(appId);
    if (a.job_id !== jobId) throw new BadRequestException('application does not belong to this job');
    if (a.stage !== 'advanced') {
      throw new BadRequestException('advance the candidate before scheduling a human round');
    }
    const existing = a.human_round ? JSON.parse(a.human_round) : null;
    if (existing?.room) return { ok: true, room: existing.room, hostKey: existing.recruiterHostKey };

    const { room, hostKey } = this.meetings.createRoom({ topic: `Human round: ${job.role_title}` });
    const history = JSON.parse(a.history) as unknown[];
    history.push(this.event('advanced', `human round scheduled in room ${room} (fairness observer on)`));
    this.database.db
      .prepare('UPDATE job_applications SET human_round=?, history=? WHERE id=?')
      .run(JSON.stringify({ room, recruiterHostKey: hostKey }), JSON.stringify(history), appId);
    return { ok: true, room, hostKey };
  }

  /** Fairness report over the human round's transcript — both sides reviewed. */
  async fairnessReport(jobId: string, recruiterKey: string, appId: string) {
    const job = this.jobRow(jobId);
    if (job.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');
    const a = this.appRow(appId);
    const hr = a.human_round ? JSON.parse(a.human_round) : null;
    if (!hr?.room) throw new BadRequestException('no human round scheduled');

    const segments = this.database.db
      .prepare('SELECT speaker_name, text FROM transcripts WHERE room = ? ORDER BY created_at')
      .all(hr.room) as unknown as Array<{ speaker_name: string; text: string }>;
    if (segments.length === 0) {
      return {
        report: null,
        note: 'No transcript recorded for the human round yet — captions (CC) must be on during the session.',
      };
    }
    let transcript = segments.map((s) => `${s.speaker_name}: ${s.text}`).join('\n');
    if (transcript.length > 20_000) transcript = '…\n' + transcript.slice(-20_000);

    const report = await this.llm.completeJson<{
      interviewerFlags: string[];
      candidateFlags: string[];
      overall: 'fair' | 'concerns' | 'serious_concerns';
      notes: string;
    }>(
      `You are a fairness observer reviewing a human interview transcript. Review BOTH sides:
- interviewerFlags: bias or inappropriate questions (protected characteristics: age, religion, marital/family status, origin, health...), hostile or leading conduct, off-rubric personal probing. Quote the line.
- candidateFlags: signs of unfair means (answers read verbatim, coached interruptions, third-party voice). Be conservative — only clear signals.
- overall: fair | concerns | serious_concerns.
- notes: 1-2 sentences for the hiring team.
Empty arrays are the expected result for a normal interview.`,
      `Role: ${job.role_title}\n\nTranscript:\n${transcript}\n\nReturn {"interviewerFlags": [...], "candidateFlags": [...], "overall": "...", "notes": "..."}.`,
      { interviewerFlags: [], candidateFlags: [], overall: 'fair', notes: 'analysis unavailable' },
      700,
    );

    hr.fairnessReport = { ...report, at: new Date().toISOString() };
    const history = JSON.parse(a.history) as unknown[];
    history.push(this.event(a.stage, `fairness report generated: ${report.overall}`));
    this.database.db
      .prepare('UPDATE job_applications SET human_round=?, history=? WHERE id=?')
      .run(JSON.stringify(hr), JSON.stringify(history), appId);
    return { report: hr.fairnessReport };
  }

  private rejectionTemplate(role: string, atStage: string, reason?: string): string {
    const stageText: Record<string, string> = {
      applied:
        'After reviewing your profile against the role requirements, we will not be moving forward at this time.',
      oa_invited:
        'Based on the online assessment results, we will not be moving forward at this time.',
      interview_invited:
        'Based on the interview evaluation, we will not be moving forward at this time.',
    };
    const allowedReasons: Record<string, string> = {
      profile_fit: 'The main factor was alignment between your experience and the role requirements.',
      assessment_score: 'The main factor was the assessment result in one or more sections.',
      interview_evaluation: 'The main factor was the structured interview evaluation.',
      position_filled: 'The position has been filled.',
    };
    return [
      `Thank you for applying for ${role}.`,
      stageText[atStage] ?? stageText.applied,
      reason && allowedReasons[reason] ? allowedReasons[reason] : '',
      'This outcome was reviewed by a human. If you believe an error occurred, you can request a review by replying to your application confirmation.',
      'We encourage you to apply for future roles that match your experience.',
    ]
      .filter(Boolean)
      .join(' ');
  }
}
