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
  ) {}

  // ---------- Jobs ----------

  async create(input: { roleTitle: string; jd?: string; withAssessment?: boolean }) {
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
        `INSERT INTO jobs (id, role_title, jd, recruiter_key, apply_key, assessment_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        input.roleTitle.trim().slice(0, 200),
        (input.jd ?? '').slice(0, 10_000),
        recruiterKey,
        applyKey,
        assessmentId ? JSON.stringify({ id: assessmentId, path: assessmentCandidatePath }) : null,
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
    input: { name: string; email: string; links: Array<{ url: string }>; consent: boolean },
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

    // Layer 1: profile intelligence (synchronous v1)
    const report = await this.profileIntel.analyze(job.role_title, job.jd, links);

    const id = `app-${randomUUID().slice(0, 8)}`;
    const statusKey = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO job_applications
           (id, job_id, status_key, name, email, links, consent, profile_report, stage, history, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'applied', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        id,
        jobId,
        statusKey,
        input.name.trim().slice(0, 100),
        input.email.trim().slice(0, 200),
        JSON.stringify(links),
        JSON.stringify(report),
        JSON.stringify([this.event('applied', 'application received; profile analysis completed')]),
      );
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
    return {
      roleTitle: job.role_title,
      name: a.name,
      stage: a.stage as Stage,
      feedback: a.feedback,
      oaPath: a.oa_path,
      interviewPath: a.interview_path,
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

    const apps = rows
      .map((a) => ({
        applicationId: a.id,
        name: a.name,
        email: a.email,
        stage: a.stage as Stage,
        links: JSON.parse(a.links),
        profileReport: a.profile_report ? JSON.parse(a.profile_report) : null,
        interviewId: a.interview_id ? JSON.parse(a.interview_id) : null,
        history: JSON.parse(a.history),
        appliedAt: a.created_at,
      }))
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

    switch (action) {
      case 'invite_oa': {
        const oa = job.assessment_id ? JSON.parse(job.assessment_id) : null;
        if (!oa) throw new BadRequestException('this job has no assessment configured');
        set({ oa_path: oa.path }, 'oa_invited', 'invited to online assessment');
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
        return { ok: true, stage: 'rejected', feedback };
      }
      case 'advance': {
        set({}, 'advanced', 'advanced to human rounds');
        return { ok: true, stage: 'advanced' };
      }
      default:
        throw new BadRequestException('unknown action');
    }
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
