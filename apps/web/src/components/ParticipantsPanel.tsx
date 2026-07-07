import { useState } from 'react';
import { useParticipants } from '@livekit/components-react';
import { api } from '../api';
import type { PendingGuest } from '../hooks/useLobby';

interface LobbyControls {
  pending: PendingGuest[];
  waitingRoom: boolean | null;
  setWaitingRoomState: (v: boolean) => void;
  admit: (identity: string) => void;
  deny: (identity: string) => void;
}

interface Props {
  room: string;
  hostKey?: string;
  isHost: boolean;
  selfIdentity: string;
  lobby?: LobbyControls;
}

export default function ParticipantsPanel({ room, hostKey, isHost, selfIdentity, lobby }: Props) {
  const participants = useParticipants();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(identity: string, action: 'mute' | 'unmute' | 'remove') {
    if (!hostKey) return;
    setBusy(identity);
    setError(null);
    try {
      if (action === 'remove') await api.remove(room, hostKey, identity);
      else await api.mute(room, hostKey, identity, action === 'mute');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function toggleWaitingRoom() {
    if (!hostKey || !lobby || lobby.waitingRoom === null) return;
    try {
      const res = await api.setWaitingRoom(room, hostKey, !lobby.waitingRoom);
      lobby.setWaitingRoomState(res.waitingRoom);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="participants-panel">
      <div className="panel-title">Participants ({participants.length})</div>

      {isHost && lobby && (
        <div className="lobby-section">
          <div className="lobby-header">
            <span>Waiting room</span>
            <button onClick={toggleWaitingRoom}>
              {lobby.waitingRoom === null ? '…' : lobby.waitingRoom ? 'On' : 'Off'}
            </button>
          </div>
          {lobby.pending.map((g) => (
            <div key={g.identity} className="lobby-request">
              <span className="p-name">{g.name}</span>
              <span className="p-actions">
                <button onClick={() => lobby.admit(g.identity)}>Admit</button>
                <button className="danger" onClick={() => lobby.deny(g.identity)}>Deny</button>
              </span>
            </div>
          ))}
          {lobby.pending.length === 0 && lobby.waitingRoom && (
            <div className="lobby-empty">No one waiting</div>
          )}
        </div>
      )}
      <ul>
        {participants.map((p) => {
          const self = p.identity === selfIdentity;
          const role = (() => {
            try {
              return JSON.parse(p.metadata || '{}').role as string | undefined;
            } catch {
              return undefined;
            }
          })();
          const canPublish = p.permissions?.canPublish !== false;
          return (
            <li key={p.identity}>
              <span className="p-name">
                {p.name || p.identity}
                {self && ' (you)'}
                {role === 'host' && <span className="p-badge">host</span>}
                {!canPublish && <span className="p-badge muted-badge">muted</span>}
                {p.isSpeaking && <span className="p-speaking">●</span>}
              </span>
              {isHost && !self && (
                <span className="p-actions">
                  <button
                    disabled={busy === p.identity}
                    onClick={() => act(p.identity, canPublish ? 'mute' : 'unmute')}
                  >
                    {canPublish ? 'Mute' : 'Unmute'}
                  </button>
                  <button
                    className="danger"
                    disabled={busy === p.identity}
                    onClick={() => act(p.identity, 'remove')}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
