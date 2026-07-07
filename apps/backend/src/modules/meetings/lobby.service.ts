import { Injectable } from '@nestjs/common';

/**
 * In-memory admission state for waiting rooms.
 * (Per-node is fine until multi-instance deploy — then this moves to Redis.)
 */
@Injectable()
export class LobbyService {
  private approvals = new Map<string, Set<string>>();

  approve(room: string, identity: string) {
    if (!this.approvals.has(room)) this.approvals.set(room, new Set());
    this.approvals.get(room)!.add(identity);
  }

  isApproved(room: string, identity: string): boolean {
    return this.approvals.get(room)?.has(identity) ?? false;
  }

  revoke(room: string, identity: string) {
    this.approvals.get(room)?.delete(identity);
  }
}
