import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';

/**
 * Recruiter accounts + multi-job console. A lightweight org-account layer so a
 * recruiter can own many jobs and see them in one place. This is the seam the
 * platform-phase auth/SSO replaces after the parent-app merge — jobs created
 * without an account still work standalone (backward compatible).
 */
@Injectable()
export class RecruitersService {
  constructor(private readonly database: DatabaseService) {}

  create(orgName: string) {
    const id = `rec-${randomUUID().slice(0, 8)}`;
    const accountKey = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO recruiters (id, org_name, account_key, created_at)
         VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, orgName.trim().slice(0, 120) || 'My organization', accountKey);
    return { id, accountKey };
  }

  /** Resolve an account by key → its id (throws if invalid). */
  resolve(accountKey: string): { id: string; orgName: string } {
    const r = this.database.db
      .prepare('SELECT id, org_name FROM recruiters WHERE account_key = ?')
      .get(accountKey) as { id: string; org_name: string } | undefined;
    if (!r) throw new ForbiddenException('invalid account key');
    return { id: r.id, orgName: r.org_name };
  }

  /** Console: all jobs for the account with per-stage application counts. */
  console(accountKey: string) {
    const acct = this.resolve(accountKey);
    const jobs = this.database.db
      .prepare('SELECT * FROM jobs WHERE recruiter_id = ? ORDER BY created_at DESC')
      .all(acct.id) as unknown as Array<Record<string, any>>;

    const STAGES = ['applied', 'oa_invited', 'interview_invited', 'advanced', 'rejected'];
    const summaries = jobs.map((job) => {
      const rows = this.database.db
        .prepare('SELECT stage, COUNT(*) as n FROM job_applications WHERE job_id = ? GROUP BY stage')
        .all(job.id) as unknown as Array<{ stage: string; n: number }>;
      const byStage: Record<string, number> = {};
      for (const s of STAGES) byStage[s] = 0;
      let total = 0;
      for (const r of rows) {
        byStage[r.stage] = r.n;
        total += r.n;
      }
      return {
        id: job.id,
        roleTitle: job.role_title,
        createdAt: job.created_at,
        totalApplications: total,
        byStage,
        // recruiter's own management links (account holder is trusted)
        dashboardPath: `/jobs/${job.id}/dashboard?key=${job.recruiter_key}`,
        applyPath: `/apply/${job.id}?key=${job.apply_key}`,
      };
    });

    return { orgName: acct.orgName, jobs: summaries };
  }

  /** Called by JobsService when a job is created with an accountKey. */
  linkJob(jobId: string, accountKey: string) {
    const acct = this.resolve(accountKey);
    this.database.db.prepare('UPDATE jobs SET recruiter_id = ? WHERE id = ?').run(acct.id, jobId);
  }

  exists(id: string): boolean {
    return !!this.database.db.prepare('SELECT 1 FROM recruiters WHERE id = ?').get(id);
  }
}
