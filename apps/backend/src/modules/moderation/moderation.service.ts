import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from 'obscenity';

export interface ModerationVerdict {
  flagged: boolean;
  severity: 'none' | 'moderate' | 'severe';
  reason?: string;
}

/**
 * Speech moderation on the caption stream (plan §Pillar B, content safety).
 * Deterministic first pass: profanity matcher (obscenity's english dataset)
 * plus threat phrases. Strike-based: severe → immediate action, moderate →
 * action on repeat within a window.
 *
 * Production note: this is intentionally conservative and cheap. A learned
 * toxicity classifier (or LLM check) can be layered behind the same interface
 * later without touching callers. Auto-mute is always host-reversible.
 */
@Injectable()
export class ModerationService {
  private matcher = new RegExpMatcher({
    ...englishDataset.build(),
    ...englishRecommendedTransformers,
  });

  private severePhrases = [/\bkill (you|him|her|them)\b/i, /\bi('?ll| will) hurt you\b/i];

  /** identity strikes: `${room}:${identity}` → timestamps */
  private strikes = new Map<string, number[]>();
  private readonly windowMs = 5 * 60_000;

  constructor(private readonly config: ConfigService) {}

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
