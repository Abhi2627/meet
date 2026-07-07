import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { LiveKitRoom, VideoConference } from '@livekit/components-react';
import '@livekit/components-styles';
import { api, JoinInfo } from '../api';

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [join, setJoin] = useState<JoinInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId) return;
    const name = params.get('name') ?? `guest-${Math.floor(Math.random() * 1e4)}`;
    // Identity must be unique per participant in a room
    const identity = `${name}-${Math.random().toString(36).slice(2, 7)}`;
    api
      .join(roomId, identity, name)
      .then(setJoin)
      .catch((e) => setError(e.message));
  }, [roomId, params]);

  if (error) {
    return (
      <main className="home">
        <h1>Could not join</h1>
        <p className="error">{error}</p>
        <button onClick={() => navigate('/')}>Back home</button>
      </main>
    );
  }

  if (!join) return <main className="home"><p>Connecting…</p></main>;

  return (
    <div style={{ height: '100vh' }}>
      <LiveKitRoom
        serverUrl={join.serverUrl}
        token={join.token}
        connect
        video
        audio
        onDisconnected={() => navigate('/')}
        data-lk-theme="default"
      >
        {/* VideoConference = prebuilt grid + controls + chat.
            Will be replaced by a custom layout in Phase 1. */}
        <VideoConference />
      </LiveKitRoom>
    </div>
  );
}
