import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ControlBar,
  GridLayout,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import '@livekit/components-styles';
import { api, hostKeys, JoinInfo } from '../api';
import ChatPanel from '../components/ChatPanel';
import ParticipantsPanel from '../components/ParticipantsPanel';

function Stage() {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  return (
    <GridLayout tracks={tracks} style={{ height: '100%' }}>
      <ParticipantTile />
    </GridLayout>
  );
}

type SidePanel = 'chat' | 'people' | null;

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [join, setJoin] = useState<JoinInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<SidePanel>('chat');
  const [displayName] = useState(() => params.get('name') ?? `guest-${Math.floor(Math.random() * 1e4)}`);

  const hostKey = roomId ? hostKeys.get(roomId) : undefined;

  useEffect(() => {
    if (!roomId) return;
    // Identity must be unique per participant in a room
    const identity = `${displayName}-${Math.random().toString(36).slice(2, 7)}`;
    api
      .join(roomId, identity, displayName, hostKey)
      .then(setJoin)
      .catch((e) => setError(e.message));
  }, [roomId, displayName, hostKey]);

  if (error) {
    return (
      <main className="home">
        <h1>Could not join</h1>
        <p className="error">{error}</p>
        <button onClick={() => navigate('/')}>Back home</button>
      </main>
    );
  }

  if (!join || !roomId) return <main className="home"><p>Connecting…</p></main>;

  const isHost = join.role === 'host';

  return (
    <LiveKitRoom
      serverUrl={join.serverUrl}
      token={join.token}
      connect
      video
      audio
      onDisconnected={() => navigate('/')}
      data-lk-theme="default"
      style={{ height: '100vh' }}
    >
      <div className="room-shell">
        <div className="room-main">
          <div className="room-topbar">
            <span className="room-code">{roomId}</span>
            {isHost && <span className="p-badge">host</span>}
            <span className="spacer" />
            <button className={panel === 'chat' ? 'active' : ''} onClick={() => setPanel(panel === 'chat' ? null : 'chat')}>
              Chat
            </button>
            <button className={panel === 'people' ? 'active' : ''} onClick={() => setPanel(panel === 'people' ? null : 'people')}>
              People
            </button>
          </div>
          <div className="room-stage">
            <Stage />
          </div>
          <ControlBar variation="minimal" controls={{ camera: true, microphone: true, screenShare: true, leave: true }} />
        </div>

        {panel && (
          <aside className="room-side">
            {panel === 'chat' ? (
              <ChatPanel
                room={roomId}
                identity={join.identity}
                name={displayName}
                hostKey={hostKey}
                isHost={isHost}
              />
            ) : (
              <ParticipantsPanel
                room={roomId}
                hostKey={hostKey}
                isHost={isHost}
                selfIdentity={join.identity}
              />
            )}
          </aside>
        )}
      </div>
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}
