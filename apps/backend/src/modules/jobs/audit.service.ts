import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';

export interface AuditExport {
  jobId: string;
  roleTitle: string;
  generatedAt: string;
  funnel: {
    totalApplications: number;
    reachedStage: Record<string, number>; // ever reached this stage
    rejectedAtStage: Record<string, number>;
    currentStage: Record<string, number>;
    passThroughRate: Record<string, number>; // % of applicants that advanced past a stage
  };
  fitScore: { count: number; mean: number; min: number; max: number; buckets: Record<string, number> };
  decisionLog: Array<{
    applicationRef: string; // anonymized (app id only, no name/contact)
    fitScore: number | null;
    stage: string;
    events: Array<{ stage: string; note: string; at: string }>;
  }>;
  notes: string;
}

const STAGES = ['applied', 'oa_invited', 'interview_invited', 'advanced', 'rejected'];

/**
 * Compliance / bias-audit export (plan §6). Produces the artifacts an
 * independent bias audit needs (EU AI Act Art. 14 human-oversight records;
 * NYC Local Law 144 AEDT audit data): stage funnel metrics, score
 * distributions, and an anonymized per-application decision log.
 *
 * Deliberately identity-free: no names, emails, or profile links — audits run
 * on outcomes and scores, not on who the candidate is. (Protected-attribute
 * data for disparate-impact testing is intentionally NOT collected here; the
 * platform never asks for it. If an org supplies its own attribute mapping
 * externally, it can join on applicationRef.)
 */
@Injectable()
export class AuditService {
  constructor(private readonly database: DatabaseService) {}

  private jobRow(id: string) {
    const r = this.database.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!r) throw new NotFoundException('job not found');
    return r;
  }

  build(jobId: string, recruiterKey: string): AuditExport {
    const job = this.jobRow(jobId);
    if (job.recruiter_key !== recruiterKey) throw new ForbiddenException('recruiter key required');

    const rows = this.database.db
      .prepare('SELECT id, stage, profile_report, history FROM job_applications WHERE job_id = ? ORDER BY created_at')
      .all(jobId) as unknown as Array<Record<string, any>>;

    const reachedStage: Record<string, number> = {};
    const rejectedAtStage: Record<string, number> = {};
    const currentStage: Record<string, number> = {};
    for (const s of STAGES) {
      reachedStage[s] = 0;
      currentStage[s] = 0;
    }

    const fits: number[] = [];
    const decisionLog: AuditExport['decisionLog'] = [];

    for (const r of rows) {
      const history = JSON.parse(r.history ?? '[]') as Array<{ stage: string; note: string; at: string }>;
      const report = r.profile_report ? JSON.parse(r.profile_report) : null;
      const fit = typeof report?.fitScore === 'number' ? report.fitScore : null;
      if (fit != null) fits.push(fit);

      currentStage[r.stage] = (currentStage[r.stage] ?? 0) + 1;

      // Which stages this application ever reached (from its history)
      const reached = new Set<string>(['applied']);
      for (const h of history) if (STAGES.includes(h.stage)) reached.add(h.stage);
      for (const s of reached) reachedStage[s] = (reachedStage[s] ?? 0) + 1;

      if (r.stage === 'rejected') {
        // Stage it was rejected FROM = the stage before the reject event
        const rejectEvt = [...history].reverse().find((h) => h.note?.includes("rejected at stage"));
        const m = rejectEvt?.note.match(/rejected at stage '(\w+)'/);
        const from = m?.[1] ?? 'applied';
        rejectedAtStage[from] = (rejectedAtStage[from] ?? 0) + 1;
      }

      decisionLog.push({
        applicationRef: r.id,
        fitScore: fit,
        stage: r.stage,
        events: history,
      });
    }

    const total = rows.length;
    const advancedCount = reachedStage['advanced'] ?? 0;
    const interviewedCount = reachedStage['interview_invited'] ?? 0;
    const oaCount = reachedStage['oa_invited'] ?? 0;
    const pct = (n: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);

    // Fit-score distribution
    const buckets: Record<string, number> = { '0-20': 0, '21-40': 0, '41-60': 0, '61-80': 0, '81-100': 0 };
    for (const f of fits) {
      if (f <= 20) buckets['0-20']++;
      else if (f <= 40) buckets['21-40']++;
      else if (f <= 60) buckets['41-60']++;
      else if (f <= 80) buckets['61-80']++;
      else buckets['81-100']++;
    }
    const mean = fits.length ? Math.round((fits.reduce((a, b) => a + b, 0) / fits.length) * 10) / 10 : 0;

    return {
      jobId: job.id,
      roleTitle: job.role_title,
      generatedAt: new Date().toISOString(),
      funnel: {
        totalApplications: total,
        reachedStage,
        rejectedAtStage,
        currentStage,
        passThroughRate: {
          to_oa: pct(oaCount),
          to_interview: pct(interviewedCount),
          to_human_rounds: pct(advancedCount),
        },
      },
      fitScore: {
        count: fits.length,
        mean,
        min: fits.length ? Math.min(...fits) : 0,
        max: fits.length ? Math.max(...fits) : 0,
        buckets,
      },
      decisionLog,
      notes:
        'Identity-free export for independent bias/compliance audit. AI produces scores and recommendations only; every stage transition was actioned by a human (see decisionLog). No protected-attribute data is collected by the platform.',
    };
  }

  toCsv(exportData: AuditExport): string {
    const header = ['application_ref', 'fit_score', 'current_stage', 'num_events', 'last_event'];
    const rows = exportData.decisionLog.map((d) => {
      const last = d.events[d.events.length - 1];
      return [
        d.applicationRef,
        d.fitScore ?? '',
        d.stage,
        d.events.length,
        last ? `${last.stage}: ${last.note.replace(/"/g, "'")}` : '',
      ]
        .map((v) => `"${String(v)}"`)
        .join(',');
    });
    return [header.join(','), ...rows].join('\n');
  }
}
