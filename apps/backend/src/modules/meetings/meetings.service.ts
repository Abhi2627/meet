import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken } from 'livekit-server-sdk';
import { randomUUID } from 'crypto';

export interface JoinInfo {
  serverUrl: string;
  token: string;
  room: string;
  identity: string;
}

@Injectable()
export class MeetingsService {
  constructor(private readonly config: ConfigService) {}

  /** Create a new meeting room id. Later: persist to Postgres with agenda/prerequisites. */
  createRoom(): { room: string } {
    return { room: `meet-${randomUUID().slice(0, 8)}` };
  }

  /** Mint a LiveKit access token for a participant. */
  async issueToken(room: string, identity: string, name?: string): Promise<JoinInfo> {
    const apiKey = this.config.getOrThrow<string>('LIVEKIT_API_KEY');
    const apiSecret = this.config.getOrThrow<string>('LIVEKIT_API_SECRET');
    const serverUrl = this.config.getOrThrow<string>('LIVEKIT_URL');

    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: name ?? identity,
      ttl: '2h',
    });
    at.addGrant({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true, // chat/data channel
    });

    return { serverUrl, token: await at.toJwt(), room, identity };
  }
}
