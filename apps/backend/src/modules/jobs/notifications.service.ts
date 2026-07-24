import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';

export interface Notification {
  id: string;
  applicationId: string;
  kind: string;
  subject: string;
  body: string;
  actionUrl: string | null;
  delivery: string;
  createdAt: string;
}

/**
 * Notification outbox for the hiring funnel. Every candidate-facing event is
 * recorded durably here, then pushed through a delivery channel. Today the
 * channel is an optional webhook (NOTIFY_WEBHOOK_URL) — e.g. the company's own
 * email/ATS integration — and the candidate feed on the status page. Email/SMS
 * are drop-in channels later; the outbox record and the feed don't change.
 *
 * Design: the outbox is the source of truth. Delivery is best-effort and its
 * status is logged; a failed webhook never blocks or loses the notification.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  /** Record a notification and attempt delivery (fire-and-forget). */
  async enqueue(input: {
    applicationId: string;
    jobId: string;
    kind: string;
    subject: string;
    body: string;
    actionUrl?: string;
  }): Promise<Notification> {
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO notifications (id, application_id, job_id, kind, subject, body, action_url, delivery, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(id, input.applicationId, input.jobId, input.kind, input.subject, input.body, input.actionUrl ?? null);

    await this.deliver(id, input);
    return this.get(id)!;
  }

  private async deliver(id: string, payload: Record<string, unknown>) {
    const url = this.config.get<string>('NOTIFY_WEBHOOK_URL');
    if (!url) {
      // No channel configured — the candidate feed on the status page is the
      // delivery surface. Mark accordingly (not a failure).
      this.setDelivery(id, 'feed_only');
      return;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...payload }),
        signal: AbortSignal.timeout(5000),
      });
      this.setDelivery(id, res.ok ? 'delivered' : `failed_${res.status}`);
    } catch (e) {
      this.logger.warn(`notification webhook failed: ${(e as Error).message}`);
      this.setDelivery(id, 'failed_network');
    }
  }

  private setDelivery(id: string, status: string) {
    this.database.db.prepare('UPDATE notifications SET delivery = ? WHERE id = ?').run(status, id);
  }

  private get(id: string): Notification | null {
    const r = this.database.db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    return r ? this.toNotification(r) : null;
  }

  private toNotification(r: Record<string, any>): Notification {
    return {
      id: r.id,
      applicationId: r.application_id,
      kind: r.kind,
      subject: r.subject,
      body: r.body,
      actionUrl: r.action_url,
      delivery: r.delivery,
      createdAt: r.created_at,
    };
  }

  /** Candidate-facing feed for one application. */
  forApplication(applicationId: string): Notification[] {
    const rows = this.database.db
      .prepare('SELECT * FROM notifications WHERE application_id = ? ORDER BY created_at')
      .all(applicationId) as unknown as Array<Record<string, any>>;
    return rows.map((r) => this.toNotification(r));
  }
}
