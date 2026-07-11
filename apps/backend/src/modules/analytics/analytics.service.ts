import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import { LlmService } from '../ai/llm.service';

export interface ParticipantEngagement {
  identity: string;
  name: string;
  minutesPresent: number;
  sessions: number;
  spokenSegments: number;
  spokenWords: number;
  chatMessages: number;
  questionsAsked: number;
  engagementScore: number; // 0-100, relative composite
}

/**
 * Engagement & participation analytics (plan §Pillar B/B2).
 * Interaction-based by design: presence, speaking, chat, Q&A — no camera
 * surveillance. Host/professor sees everyone, not just the most vocal.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly llm: LlmService,
  ) {}

  engagement(room: string): ParticipantEngagement[] {
    const db = this.database.db;

    interface Agg {
      identity: string;
      name: string;
      minutesPresent: number;
      sessions: number;
      spokenSegments: number;
      spokenWords: number;
      chatMessages: number;
      questionsAsked: number;
    }
    const byId = new Map<string, Agg>();
    const get = (identity: string, name: string): Agg => {
      if (!byId.has(identity)) {
        byId.set(identity, {
          identity,
          name,
          minutesPresent: 0,
          sessions: 0,
          spokenSegments: 0,
          spokenWords: 0,
          chatMessages: 0,
          questionsAsked: 0,
        });
      }
      return byId.get(identity)!;
    };

    const att = db
      .prepare('SELECT identity, name, joined_at, left_at FROM attendance WHERE room = ?')
      .all(room) as unknown as Array<{
      identity: string;
      name: string;
      joined_at: string;
      left_at: string | null;
    }>;
    for (const a of att) {
      const e = get(a.identity, a.name);
      e.sessions += 1;
      const end = a.left_at ? Date.parse(a.left_at) : Date.now();
      e.minutesPresent += Math.max(0, (end - Date.parse(a.joined_at)) / 60_000);
    }

    const speech = db
      .prepare('SELECT speaker_id, speaker_name, text FROM transcripts WHERE room = ?')
      .all(room) as unknown as Array<{ speaker_id: string; speaker_name: string; text: string }>;
    for (const s of speech) {
      const e = get(s.speaker_id, s.speaker_name);
      e.spokenSegments += 1;
      e.spokenWords += s.text.split(/\s+/).filter(Boolean).length;
    }

    const chat = db
      .prepare('SELECT sender_id, sender_name, COUNT(*) as n FROM messages WHERE room = ? GROUP BY sender_id')
      .all(room) as unknown as Array<{ sender_id: string; sender_name: string; n: number }>;
    for (const c of chat) get(c.sender_id, c.sender_name).chatMessages = c.n;

    const qs = db
      .prepare('SELECT asker_id, asker_name, COUNT(*) as n FROM questions WHERE room = ? GROUP BY asker_id')
      .all(room) as unknown as Array<{ asker_id: string; asker_name: string; n: number }>;
    for (const q of qs) get(q.asker_id, q.asker_name).questionsAsked = q.n;

    // Relative composite: normalize each dimension against the room max.
    const all = [...byId.values()];
    const max = {
      words: Math.max(1, ...all.map((e) => e.spokenWords)),
      chat: Math.max(1, ...all.map((e) => e.chatMessages)),
      q: Math.max(1, ...all.map((e) => e.questionsAsked)),
      min: Math.max(1, ...all.map((e) => e.minutesPresent)),
    };
    return all
      .map((e) => ({
        ...e,
        minutesPresent: Math.round(e.minutesPresent * 10) / 10,
        engagementScore: Math.round(
          100 *
            (0.35 * (e.spokenWords / max.words) +
              0.25 * (e.chatMessages / max.chat) +
              0.2 * (e.questionsAsked / max.q) +
              0.2 * (e.minutesPresent / max.min)),
        ),
      }))
      .sort((a, b) => b.engagementScore - a.engagementScore);
  }

  /** Post-meeting report: outcomes + honest "decision content" accounting. */
  async meetingReport(room: string) {
    const segments = this.database.db
      .prepare('SELECT speaker_name, text FROM transcripts WHERE room = ? ORDER BY created_at')
      .all(room) as unknown as Array<{ speaker_name: string; text: string }>;
    const engagement = this.engagement(room);

    if (segments.length === 0) {
      return {
        report: 'No transcript recorded — captions were off, so no content analysis is possible.',
        engagement,
      };
    }

    let transcript = segments.map((s) => `${s.speaker_name}: ${s.text}`).join('\n');
    if (transcript.length > 20_000) transcript = '…\n' + transcript.slice(-20_000);

    const report = await this.llm.complete(
      `You write a post-meeting report. From the transcript produce, in plain text:
1. Outcome summary (2-3 sentences).
2. "Decisions:" — each decision with owner if stated.
3. "Action items:" — each with owner if stated.
4. "Meeting efficiency:" — estimate roughly what fraction of the discussion was decision/outcome content vs repetition, tangents, or logistics; one honest sentence (e.g. "Roughly a third of this meeting produced decisions or actions; the rest circled on X.").
Only use what's in the transcript.`,
      `Transcript:\n${transcript}`,
      900,
    );
    return { report: report.trim(), engagement };
  }
}
