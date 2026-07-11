export interface JoinInfo {
  serverUrl: string;
  token: string;
  room: string;
  identity: string;
  role: 'host' | 'participant';
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    // Only send the JSON header when there is a body — an empty body with
    // this content-type is rejected by the server's body parser.
    ...(body
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

export interface RoomInfo {
  topic: string | null;
  agenda: string[];
  durationMinutes: number | null;
  createdAt: string;
}

export interface ParticipantEngagement {
  identity: string;
  name: string;
  minutesPresent: number;
  sessions: number;
  spokenSegments: number;
  spokenWords: number;
  chatMessages: number;
  questionsAsked: number;
  engagementScore: number;
}

export interface GovernanceReport {
  onTopic: boolean;
  note: string;
  agendaStatus: Array<{ item: string; status: 'done' | 'in_progress' | 'not_started' }>;
  recommendation: 'on_track' | 'wrap_up' | 'extend' | 'refocus';
  elapsedMinutes: number;
  plannedMinutes: number | null;
}

export const api = {
  createRoom: (setup?: { topic?: string; agenda?: string[]; durationMinutes?: number }) =>
    post<{ room: string; hostKey: string }>('/api/meetings', setup),
  roomInfo: async (room: string): Promise<RoomInfo> => {
    const res = await fetch(`/api/meetings/${room}/info`);
    if (!res.ok) throw new Error('room info failed');
    return res.json();
  },
  governance: (room: string, hostKey: string) =>
    post<GovernanceReport>(`/api/ai/${room}/governance`, { hostKey }),
  engagement: (room: string, hostKey: string) =>
    post<{ participants: ParticipantEngagement[] }>(`/api/analytics/${room}/engagement`, { hostKey }),
  meetingReport: (room: string, hostKey: string) =>
    post<{ report: string; engagement: ParticipantEngagement[] }>(`/api/analytics/${room}/report`, { hostKey }),
  join: (room: string, identity: string, name?: string, hostKey?: string) =>
    post<JoinInfo>('/api/meetings/join', { room, identity, name, hostKey }),
  mute: (room: string, hostKey: string, identity: string, muted: boolean) =>
    post(`/api/meetings/${room}/mute`, { hostKey, identity, muted }),
  remove: (room: string, hostKey: string, identity: string) =>
    post(`/api/meetings/${room}/remove`, { hostKey, identity }),
  setWaitingRoom: (room: string, hostKey: string, enabled: boolean) =>
    post<{ waitingRoom: boolean }>(`/api/meetings/${room}/waiting-room`, { hostKey, enabled }),
  recording: (room: string, hostKey: string, action: 'start' | 'stop') =>
    post<{ recording: boolean }>(`/api/meetings/${room}/recording`, { hostKey, action }),
};

export const hostKeys = {
  save: (room: string, key: string) => sessionStorage.setItem(`hostKey:${room}`, key),
  get: (room: string) => sessionStorage.getItem(`hostKey:${room}`) ?? undefined,
};
