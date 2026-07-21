import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ControlBar,
  GridLayout,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useTracks,
} from '@livekit/components-react';
import { AudioPresets, ScreenSharePresets, Track, VideoPresets } from 'livekit-client';
import '@livekit/components-styles';
import { api, hostKeys, JoinInfo, RoomInfo } from '../api';
import ChatPanel from '../components/ChatPanel';
import ParticipantsPanel from '../components/ParticipantsPanel';
import CaptionsOverlay from '../components/CaptionsOverlay';
import AiPanel from '../components/AiPanel';
import { useLobbyGuest, useLobbyHost } from '../hooks/useLobby';
import { useCaptions } from '../hooks/useCaptions';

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

type SidePanel = 'chat' | 'people' | 'ai' | null;

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const [displayName] = useState(() => params.get('name') ?? `guest-${Math.floor(Math.random() * 1e4)}`);
  // Stable identity for this join attempt — the waiting-room approval is keyed to it
  const [identity] = useState(() => `${displayName}-${Math.random().toString(36).slice(2, 7)}`);

  const [join, setJoin] = useState<JoinInfo | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<SidePanel>('chat');
  const [ccOn, setCcOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [joinedAt] = useState(() => new Date().toISOString());
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [, forceTick] = useState(0);

  const hostKey = roomId ? hostKeys.get(roomId) : undefined;

  const tryJoin = useCallback(() => {
    if (!roomId) return;
    api
      .join(roomId, identity, displayName, hostKey)
      .then((info) => {
        setJoin(info);
        setWaiting(false);
      })
      .catch((e) => {
        if ((e as Error).message === 'WAITING') setWaiting(true);
        else setError((e as Error).message);
      });
  }, [roomId, identity, displayName, hostKey]);

  useEffect(() => {
    tryJoin();
  }, [tryJoin]);

  // Guest lobby: wait for host approval, then retry the join
  useLobbyGuest(
    roomId ?? '',
    identity,
    displayName,
    waiting && !denied,
    () => tryJoin(),
    () => {
      setWaiting(false);
      setDenied(true);
    },
  );

  // Host lobby: see and resolve pending requests (runs regardless of open panel)
  const isHost = join?.role === 'host';
  const lobby = useLobbyHost(roomId ?? '', hostKey, !!isHost);

  const { captions, supported: ccSupported } = useCaptions(
    roomId ?? '',
    identity,
    displayName,
    !!join && ccOn,
    (e) => flash(`${e.name} was flagged (${e.reason})${e.muted ? ' and muted' : ''} — host can unmute in People`),
    (reason) => flash(`Please keep it respectful (${reason}) — repeated violations will mute you`),
  );

  // Room info (topic/agenda/planned duration) + a minute tick for the timer chip
  useEffect(() => {
    if (!join || !roomId) return;
    api.roomInfo(roomId).then(setInfo).catch(() => undefined);
    const t = setInterval(() => forceTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [join, roomId]);

  const elapsedMin = info ? Math.max(0, Math.round((Date.now() - Date.parse(info.createdAt)) / 60_000)) : 0;
  const overTime = !!info?.durationMinutes && elapsedMin > info.durationMinutes;

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  async function toggleRecording() {
    if (!roomId || !hostKey) return;
    try {
      const res = await api.recording(roomId, hostKey, recording ? 'stop' : 'start');
      setRecording(res.recording);
    } catch (e) {
      flash((e as Error).message);
    }
  }

  if (error) {
    return (
      <main className="home">
        <h1>Could not join</h1>
        <p className="error">{error}</p>
        <button onClick={() => navigate('/')}>Back home</button>
      </main>
    );
  }

  if (denied) {
    return (
      <main className="home">
        <h1>Not admitted</h1>
        <p className="tagline">The host declined your request to join.</p>
        <button onClick={() => navigate('/')}>Back home</button>
      </main>
    );
  }

  if (waiting) {
    return (
      <main className="home">
        <h1>Waiting to join…</h1>
        <p className="tagline">The host has been notified. You'll join automatically once admitted.</p>
        <div className="pulse" />
        <button onClick={() => navigate('/')}>Leave</button>
      </main>
    );
  }

  if (!join || !roomId) return <main className="home"><p>Connecting…</p></main>;

  return (
    <LiveKitRoom
      serverUrl={join.serverUrl}
      token={join.token}
      connect
      video
      audio
      options={{
        // Receiver-side resilience: subscribe to the highest simulcast layer
        // the current connection can sustain; degrade resolution before freezing.
        adaptiveStream: true,
        // Sender-side: pause publishing layers nobody is consuming.
        dynacast: true,
        // Quality: capture at 1080p and publish high-bitrate layers; adaptive
        // streaming still downgrades gracefully on weak connections.
        videoCaptureDefaults: { resolution: VideoPresets.h1080.resolution },
        // Browser-native audio enhancement (echo cancellation, noise
        // suppression, auto gain) — free and effective for speech.
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        publishDefaults: {
          simulcast: true,
          videoEncoding: VideoPresets.h1080.encoding,
          screenShareEncoding: ScreenSharePresets.h1080fps30.encoding,
          // 48kbps Opus (double the 24kbps speech default) + DTX silence
          // suppression + RED redundancy for packet loss.
          audioPreset: AudioPresets.music,
          dtx: true,
          red: true,
        },
      }}
      onDisconnected={() => navigate('/')}
      data-lk-theme="default"
      style={{ height: '100vh' }}
    >
      <div className="room-shell">
        <div className="room-main">
          <div className="room-topbar">
            <span className="room-code">{roomId}</span>
            {isHost && <span className="p-badge">host</span>}
            {info?.topic && <span className="room-topic" title={info.topic}>{info.topic}</span>}
            {isHost && info && (
              <span className={`time-chip ${overTime ? 'over' : ''}`}>
                {elapsedMin}m{info.durationMinutes ? ` / ${info.durationMinutes}m` : ''}
              </span>
            )}
            {recording && <span className="rec-dot">● REC</span>}
            <span className="spacer" />
            <button
              className={ccOn ? 'active' : ''}
              title={ccSupported ? 'Live captions' : 'Captions not supported in this browser'}
              onClick={() => setCcOn(!ccOn)}
            >
              CC
            </button>
            {isHost && (
              <button className={recording ? 'active' : ''} onClick={toggleRecording}>
                {recording ? 'Stop rec' : 'Record'}
              </button>
            )}
            <button className={panel === 'ai' ? 'active' : ''} onClick={() => setPanel(panel === 'ai' ? null : 'ai')}>
              AI
            </button>
            <button className={panel === 'chat' ? 'active' : ''} onClick={() => setPanel(panel === 'chat' ? null : 'chat')}>
              Chat
            </button>
            <button className={panel === 'people' ? 'active' : ''} onClick={() => setPanel(panel === 'people' ? null : 'people')}>
              People{isHost && lobby.pending.length > 0 ? ` (${lobby.pending.length})` : ''}
            </button>
          </div>
          <div className="room-stage">
            <Stage />
            {ccOn && <CaptionsOverlay captions={captions} supported={ccSupported} />}
          </div>
          <ControlBar variation="minimal" controls={{ camera: true, microphone: true, screenShare: true, leave: true }} />
          {toast && <div className="toast">{toast}</div>}
        </div>

        {panel && (
          <aside className="room-side">
            {panel === 'chat' && (
              <ChatPanel
                room={roomId}
                identity={join.identity}
                name={displayName}
                hostKey={hostKey}
                isHost={!!isHost}
              />
            )}
            {panel === 'people' && (
              <ParticipantsPanel
                room={roomId}
                hostKey={hostKey}
                isHost={!!isHost}
                selfIdentity={join.identity}
                lobby={isHost ? lobby : undefined}
              />
            )}
            {panel === 'ai' && (
              <AiPanel
                room={roomId}
                identity={join.identity}
                name={displayName}
                hostKey={hostKey}
                isHost={!!isHost}
                joinedAt={joinedAt}
                agenda={info?.agenda ?? []}
              />
            )}
          </aside>
        )}
      </div>
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}
