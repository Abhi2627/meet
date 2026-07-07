import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';

export interface ChatMessage {
  id: string;
  room: string;
  senderId: string;
  senderName: string;
  body: string;
  replyTo: string | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
}

interface Row {
  id: string;
  room: string;
  sender_id: string;
  sender_name: string;
  body: string;
  reply_to: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

function toMessage(r: Row): ChatMessage {
  return {
    id: r.id,
    room: r.room,
    senderId: r.sender_id,
    senderName: r.sender_name,
    // Deleted messages keep their slot ("message deleted") but never leak content
    body: r.deleted_at ? '' : r.body,
    replyTo: r.reply_to,
    createdAt: r.created_at,
    editedAt: r.edited_at,
    deleted: !!r.deleted_at,
  };
}

@Injectable()
export class ChatService {
  constructor(private readonly database: DatabaseService) {}

  history(room: string, limit = 200): ChatMessage[] {
    const rows = this.database.db
      .prepare(
        'SELECT * FROM messages WHERE room = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      )
      .all(room, limit) as unknown as Row[];
    return rows.reverse().map(toMessage);
  }

  create(room: string, senderId: string, senderName: string, body: string, replyTo?: string): ChatMessage {
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO messages (id, room, sender_id, sender_name, body, reply_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, room, senderId, senderName, body, replyTo ?? null);
    return this.get(id)!;
  }

  /** Edit own message. Returns null if not found / not owner / deleted. */
  edit(id: string, senderId: string, body: string): ChatMessage | null {
    const res = this.database.db
      .prepare(
        `UPDATE messages SET body = ?, edited_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ? AND sender_id = ? AND deleted_at IS NULL`,
      )
      .run(body, id, senderId);
    return Number(res.changes) > 0 ? this.get(id) : null;
  }

  /** Soft-delete. Owner can always delete; host can delete anything in their room. */
  delete(id: string, requesterId: string, isHost: boolean): ChatMessage | null {
    const clause = isHost ? '' : 'AND sender_id = ?';
    const args = isHost ? [id] : [id, requesterId];
    const res = this.database.db
      .prepare(
        `UPDATE messages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ? AND deleted_at IS NULL ${clause}`,
      )
      .run(...args);
    return Number(res.changes) > 0 ? this.get(id) : null;
  }

  private get(id: string): ChatMessage | null {
    const row = this.database.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row ? toMessage(row) : null;
  }
}
