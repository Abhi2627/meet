import { Injectable } from '@nestjs/common';
import { LlmService } from './llm.service';
import { CaptionsService } from '../captions/captions.service';
import { MeetingsService } from '../meetings/meetings.service';

export interface GovernanceReport {
  onTopic: boolean;
  note: string;
  agendaStatus: Array<{ item: string; status: 'done' | 'in_progress' | 'not_started' }>;
  recommendation: 'on_track' | 'wrap_up' | 'extend' | 'refocus';
  elapsedMinutes: number;
  plannedMinutes: number | null;
}

const WINDOW_CHARS = 14_000;

/**
 * Meeting-time governance (plan §Pillar B): compares what's actually being
 * discussed against the host's declared agenda. AI recommends; the host
 * decides — nothing here auto-ends or auto-extends a meeting.
 */
@Injectable()
export class GovernanceService {
  constructor(
    private readonly llm: LlmService,
    private readonly captions: CaptionsService,
    private readonly meetings: MeetingsService,
  ) {}

  async analyze(room: string): Promise<GovernanceReport> {
    const info = this.meetings.roomInfo(room);
    const elapsedMinutes = Math.max(
      0,
      Math.round((Date.now() - Date.parse(info.createdAt)) / 60_000),
    );
    const base = {
      elapsedMinutes,
      plannedMinutes: info.durationMinutes,
    };

    const segments = this.captions.transcript(room);
    if (segments.length === 0) {
      return {
        ...base,
        onTopic: true,
        note: 'No transcript yet — enable captions (CC) so I can follow the discussion.',
        agendaStatus: info.agenda.map((item) => ({ item, status: 'not_started' as const })),
        recommendation: 'on_track',
      };
    }

    let transcript = segments.map((s) => `${s.speakerName}: ${s.text}`).join('\n');
    if (transcript.length > WINDOW_CHARS) transcript = '…\n' + transcript.slice(-WINDOW_CHARS);

    const result = await this.llm.completeJson<{
      onTopic: boolean;
      note: string;
      agendaStatus: Array<{ item: string; status: 'done' | 'in_progress' | 'not_started' }>;
      recommendation: 'on_track' | 'wrap_up' | 'extend' | 'refocus';
    }>(
      `You are the AI co-host tracking a meeting against its agenda. Judge ONLY from the transcript.
- agendaStatus: one entry per agenda item, status done | in_progress | not_started.
- onTopic: false if the recent discussion has drifted away from the topic/agenda.
- recommendation: wrap_up if agenda is essentially done or discussion is circling with no new value;
  extend if valuable discussion is clearly still in progress near/over planned time;
  refocus if off-topic; otherwise on_track.
- note: one or two sentences for the host, specific and actionable.`,
      `Topic: ${info.topic ?? '(none set)'}
Agenda:
${info.agenda.length ? info.agenda.map((a, i) => `${i + 1}. ${a}`).join('\n') : '(none set)'}
Planned duration: ${info.durationMinutes ?? 'not set'} minutes; elapsed: ${elapsedMinutes} minutes.

Transcript (recent):
${transcript}

Return {"onTopic": bool, "note": "...", "agendaStatus": [{"item": "...", "status": "..."}], "recommendation": "on_track|wrap_up|extend|refocus"}.`,
      {
        onTopic: true,
        note: 'Could not analyze the discussion this time.',
        agendaStatus: info.agenda.map((item) => ({ item, status: 'not_started' as const })),
        recommendation: 'on_track',
      },
      800,
    );

    return { ...base, ...result };
  }
}
