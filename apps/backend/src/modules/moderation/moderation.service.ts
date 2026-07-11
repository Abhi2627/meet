import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from 'obscenity';
import { LlmService } from '../ai/llm.service';

export interface ModerationVerdict {
  flagged: boolean;
  severity: 'none' | 'moderate' | 'severe';
  reason?: string;
}

/**
 * Speech moderation, two tiers (plan §Pillar B, content safety):
 *  1. Cheap deterministic tripwire — profanity matcher + threat phrases.
 *  2. Context confirmation (when AI configured) — the LLM sees the flagged
 *     line WITH surrounding transcript and judges intent: abuse directed at a
 *     person vs clinical/educational/quoted usage (the "biology lecture"
 *     case). Works in any language the transcript is in. Only a confirmed
 *     verdict leads to action; if the LLM is unavailable, we fall back to the
 *     conservative tier-1 behavior. Auto-mute is always host-reversible.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);
  private matcher = new RegExpMatcher({
    ...englishDataset.build(),
    ...englishRecommendedTransformers,
  });

  private severePhrases = [/\bkill (you|him|her|them)\b/i, /\bi('?ll| will) hurt you\b/i];

  /** identity strikes: `${room}:${identity}` → timestamps */
  private strikes = new Map<string, number[]>();
  private readonly windowMs = 5 * 60_000;

  constructor(
    private readonly config: ConfigService,
    private readonly llm: LlmService,
  ) {}

  /**
   * Tier 2: contextual confirmation of a tier-1 flag.
   * Returns the final verdict — possibly downgraded to none.
   */
  async confirm(
    verdict: ModerationVerdict,
    text: string,
    context: string,
  ): Promise<ModerationVerdict> {
    if (!verdict.flagged || !this.llm.configured) return verdict;
    try {
      const result = await this.llm.completeJson<{ abusive: boolean; reason: string }>(
        `You review a flagged line from a live meeting transcript. Decide if it is genuinely abusive/harassing/threatening toward a person, or benign in context (clinical, educational, technical, quoted speech, song lyrics, self-directed frustration). Judge in whatever language the text is in. Err toward benign unless abuse is clear.`,
        `Recent transcript:\n${context || '(none)'}\n\nFlagged line: ${JSON.stringify(text)}\nInitial flag reason: ${verdict.reason}\n\nReturn {"abusive": true|false, "reason": "..."}.`,
        { abusive: true, reason: verdict.reason ?? 'unconfirmed' }, // parse failure → keep conservative tier-1 verdict
        200,
      );
      if (!result.abusive) return { flagged: false, severity: 'none' };
      return { ...verdict, reason: result.reason || verdict.reason };
    } catch (e) {
      // LLM down → conservative tier-1 behavior stands
      this.logger.warn(`context confirmation failed: ${(e as Error).message}`);
      return verdict;
    }
  }

  check(text: string): ModerationVerdict {
    for (const p of this.severePhrases) {
      if (p.test(text)) return { flagged: true, severity: 'severe', reason: 'threatening language' };
    }
    // Test/deploy-time extension without code changes
    const extra = (this.config.get<string>('MODERATION_EXTRA_WORDS') ?? '')
      .split(',')
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    if (extra.some((w) => text.toLowerCase().includes(w))) {
      return { flagged: true, severity: 'moderate', reason: 'flagged term' };
    }
    if (this.matcher.hasMatch(text)) {
      return { flagged: true, severity: 'moderate', reason: 'abusive language' };
    }
    return { flagged: false, severity: 'none' };
  }

  /** Record a strike; returns true when the threshold for action is crossed. */
  shouldAct(room: string, identity: string, severity: 'moderate' | 'severe'): boolean {
    if (severity === 'severe') return true;
    const key = `${room}:${identity}`;
    const now = Date.now();
    const list = (this.strikes.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.strikes.set(key, list);
    return list.length >= 2; // second moderate strike within 5 min → act
  }
}
