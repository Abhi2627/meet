import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';

export interface TranscriptSegment {
  id: string;
  room: string;
  speakerId: string;
  speakerName: string;
  text: string;
  createdAt: string;
}

/**
 * Transcript store. This is the data every future AI feature reads:
 * live summary, catch-me-up, Q&A grounding, meeting-time governance.
 */
@Injectable()
export class CaptionsService {
  constructor(private readonly database: DatabaseService) {}

  append(room: string, speakerId: string, speakerName: string, text: string): TranscriptSegment {
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO transcripts (id, room, speaker_id, speaker_name, text, created_at)
         VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, room, speakerId, speakerName, text);
    return {
      id,
      room,
      speakerId,
      speakerName,
      text,
      createdAt: new Date().toISOString(),
    };
  }

  recordJoin(room: string, identity: string, name: string): string {
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO attendance (id, room, identity, name, joined_at)
         VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, room, identity, name);
    return id;
  }

  recordLeave(attendanceId: string) {
    this.database.db
      .prepare(
        `UPDATE attendance SET left_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND left_at IS NULL`,
      )
      .run(attendanceId);
  }

  transcript(room: string, limit = 1000): TranscriptSegment[] {
    const rows = this.database.db
      .prepare(
        'SELECT * FROM transcripts WHERE room = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      )
      .all(room, limit) as unknown as Array<{
      id: string;
      room: string;
      speaker_id: string;
      speaker_name: string;
      text: string;
      created_at: string;
    }>;
    return rows.reverse().map((r) => ({
      id: r.id,
      room: r.room,
      speakerId: r.speaker_id,
      speakerName: r.speaker_name,
      text: r.text,
      createdAt: r.created_at,
    }));
  }
}
