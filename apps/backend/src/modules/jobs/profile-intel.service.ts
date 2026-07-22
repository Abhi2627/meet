import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmService } from '../ai/llm.service';

export interface ProfileLink {
  platform: string; // github | linkedin | leetcode | codeforces | portfolio | other
  url: string;
}

export interface ProfileReport {
  fitScore: number; // 0-100
  summary: string;
  verifiedSignals: string[]; // backed by fetched public data
  declaredUnverified: string[]; // links we recorded but could not verify
  gaps: string[]; // things to probe in OA/interview
}

/**
 * Funnel Layer 1: profile intelligence (plan §Pillar C).
 * Candidate-declared links with explicit consent — we never scrape accounts.
 * GitHub public API data is fetched and VERIFIED; other platforms (LinkedIn,
 * LeetCode, Codeforces, …) are recorded as declared-but-unverified and become
 * probe topics for later layers. (The parent application's own profile system
 * replaces this input method after the merge.)
 */
@Injectable()
export class ProfileIntelService {
  private readonly logger = new Logger(ProfileIntelService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly llm: LlmService,
  ) {}

  detectPlatform(url: string): string {
    const u = url.toLowerCase();
    if (u.includes('github.com')) return 'github';
    if (u.includes('linkedin.com')) return 'linkedin';
    if (u.includes('leetcode.com')) return 'leetcode';
    if (u.includes('codeforces.com')) return 'codeforces';
    if (u.includes('kaggle.com')) return 'kaggle';
    return 'other';
  }

  private async fetchGithub(url: string): Promise<string | null> {
    try {
      const username = new URL(url).pathname.split('/').filter(Boolean)[0];
      if (!username) return null;
      const base = this.config.get<string>('GITHUB_API_BASE') ?? 'https://api.github.com';
      const headers = { 'User-Agent': 'meet-profile-intel', Accept: 'application/vnd.github+json' };
      const [userRes, reposRes] = await Promise.all([
        fetch(`${base}/users/${username}`, { headers }),
        fetch(`${base}/users/${username}/repos?sort=pushed&per_page=15`, { headers }),
      ]);
      if (!userRes.ok || !reposRes.ok) return null;
      const user = (await userRes.json()) as Record<string, unknown>;
      const repos = (await reposRes.json()) as Array<Record<string, unknown>>;
      return JSON.stringify({
        user: {
          login: user.login,
          name: user.name,
          bio: user.bio,
          public_repos: user.public_repos,
          followers: user.followers,
          created_at: user.created_at,
        },
        recentRepos: repos.map((r) => ({
          name: r.name,
          language: r.language,
          stars: r.stargazers_count,
          forks: r.forks_count,
          description: r.description,
          pushed_at: r.pushed_at,
          fork: r.fork,
        })),
      });
    } catch (e) {
      this.logger.warn(`github fetch failed: ${(e as Error).message}`);
      return null;
    }
  }

  async analyze(
    roleTitle: string,
    jd: string,
    links: ProfileLink[],
    resumeText?: string,
  ): Promise<ProfileReport> {
    const declared: string[] = [];
    let githubData: string | null = null;

    for (const link of links) {
      if (link.platform === 'github' && !githubData) {
        githubData = await this.fetchGithub(link.url);
        if (!githubData) declared.push(`github: ${link.url} (fetch failed — unverified)`);
      } else {
        declared.push(`${link.platform}: ${link.url}`);
      }
    }

    const fallback: ProfileReport = {
      fitScore: 50,
      summary: 'Automatic profile analysis unavailable — review links manually.',
      verifiedSignals: [],
      declaredUnverified: declared,
      gaps: ['Full profile review needed'],
    };
    if (!this.llm.configured) return fallback;

    try {
      const report = await this.llm.completeJson<ProfileReport>(
        `You are Layer 1 of a hiring funnel: profile intelligence. Assess candidate fit for a role using ONLY the provided data. Rules:
- Cross-check RESUME CLAIMS against fetched GitHub data: claims with public evidence go to verifiedSignals (quote specifics); claims without any trace go to gaps as "claims X — verify in assessment/interview".
- declaredUnverified: platforms/links we could not verify — list as declared, never treat as evidence.
- gaps: concrete probe topics for later layers.
- fitScore 0-100 for the ROLE, weighting verified evidence over unverified claims.
- Never penalize a candidate for having few public repos alone; note it as a gap instead.
- NEVER include the candidate's name, email, or other contact/identity details in any output field (privacy wall).`,
        `Role: ${roleTitle}\nJob description: ${jd || '(none)'}\n\nResume (stays inside the platform):\n${(resumeText ?? '').slice(0, 12_000) || '(none provided)'}\n\nFetched GitHub data:\n${githubData ?? '(none)'}\n\nDeclared links (unverified):\n${declared.join('\n') || '(none)'}\n\nReturn {"fitScore": 0-100, "summary": "...", "verifiedSignals": ["..."], "declaredUnverified": ["..."], "gaps": ["..."]}.`,
        fallback,
        900,
      );
      report.fitScore = Math.max(0, Math.min(100, Number(report.fitScore) || 0));
      return report;
    } catch (e) {
      this.logger.warn(`profile analysis failed: ${(e as Error).message}`);
      return fallback;
    }
  }
}
