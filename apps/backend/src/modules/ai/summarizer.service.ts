import { Injectable } from '@nestjs/common';
import { LlmService } from './llm.service';
import { CaptionsService, TranscriptSegment } from '../captions/captions.service';

const MAX_TRANSCRIPT_CHARS = 24_000;

function renderTranscript(segments: TranscriptSegment[]): string {
  let text = segments.map((s) => `${s.speakerName}: ${s.text}`).join('\n');
  if (text.length > MAX_TRANSCRIPT_CHARS) {
    text = '…(earlier discussion truncated)\n' + text.slice(-MAX_TRANSCRIPT_CHARS);
  }
  return text;
}

@Injectable()
export class SummarizerService {
  constructor(
    private readonly llm: LlmService,
    private readonly captions: CaptionsService,
  ) {}

  /** Summary of the meeting so far (or since an ISO timestamp for catch-me-up). */
  async summarize(room: string, sinceIso?: string): Promise<{ summary: string; segments: number }> {
    let segments = this.captions.transcript(room);
    if (sinceIso) segments = segments.filter((s) => s.createdAt >= sinceIso);

    if (segments.length === 0) {
      return {
        summary: sinceIso
          ? 'Nothing has been said since then (or captions are off — ask participants to enable CC).'
          : 'No transcript yet. Captions (CC) must be on for the AI co-host to hear the meeting.',
        segments: 0,
      };
    }

    const mode = sinceIso ? 'catch-up for someone who just joined or stepped away' : 'running summary';
    const summary = await this.llm.complete(
      `You are the AI co-host of a live meeting. Produce a concise ${mode} from the transcript.
Rules:
- Only state things actually said in the transcript; never invent.
- Structure: 2-4 sentence overview, then "Decisions:" and "Action items:" lines only if any exist.
- Attribute decisions/actions to speakers by name.
- Plain text, no markdown headers.`,
      `Transcript:\n${renderTranscript(segments)}`,
      700,
    );
    return { summary: summary.trim(), segments: segments.length };
  }
}
