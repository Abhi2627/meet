import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, hostKeys } from '../api';

export default function HomePage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [topic, setTopic] = useState('');
  const [agendaText, setAgendaText] = useState('');
  const [duration, setDuration] = useState('');

  const identity = () =>
    name.trim().replace(/[^\w-]/g, '_').slice(0, 40) || `guest-${Math.floor(Math.random() * 1e4)}`;

  async function createMeeting() {
    setBusy(true);
    setError(null);
    try {
      const setup = showSetup
        ? {
            topic: topic.trim() || undefined,
            agenda: agendaText.split('\n').map((l) => l.trim()).filter(Boolean),
            durationMinutes: duration ? parseInt(duration, 10) || undefined : undefined,
          }
        : undefined;
      const { room, hostKey } = await api.createRoom(setup);
      hostKeys.save(room, hostKey); // creator becomes host on join
      navigate(`/room/${room}?name=${encodeURIComponent(identity())}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function joinMeeting() {
    if (!roomCode.trim()) return setError('Enter a room code to join');
    navigate(`/room/${roomCode.trim()}?name=${encodeURIComponent(identity())}`);
  }

  return (
    <main className="home">
      <h1>Meet</h1>
      <p className="tagline">AI-native video conferencing</p>

      <label>
        Your name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Abhay"
          maxLength={40}
        />
      </label>

      <button className="link-btn" onClick={() => setShowSetup(!showSetup)}>
        {showSetup ? '− Hide meeting setup' : '+ Meeting setup (topic, agenda, duration)'}
      </button>
      {showSetup && (
        <div className="setup-box">
          <label>
            Topic
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Q3 launch review" maxLength={200} />
          </label>
          <label>
            Agenda (one item per line)
            <textarea
              value={agendaText}
              onChange={(e) => setAgendaText(e.target.value)}
              placeholder={'Review timeline\nAssign owners\nDecide launch date'}
              rows={3}
            />
          </label>
          <label>
            Planned duration (minutes)
            <input value={duration} onChange={(e) => setDuration(e.target.value.replace(/\D/g, ''))} placeholder="30" inputMode="numeric" />
          </label>
          <p className="setup-hint">The AI co-host uses this to track progress and nudge when discussion drifts — only you (the host) see it.</p>
        </div>
      )}

      <button onClick={createMeeting} disabled={busy}>
        {busy ? 'Creating…' : 'New meeting'}
      </button>

      <div className="divider">or</div>

      <label>
        Room code
        <input
          value={roomCode}
          onChange={(e) => setRoomCode(e.target.value)}
          placeholder="meet-xxxxxxxx"
          onKeyDown={(e) => e.key === 'Enter' && joinMeeting()}
        />
      </label>
      <button onClick={joinMeeting} disabled={busy}>
        Join
      </button>

      {error && <p className="error">{error}</p>}
    </main>
  );
}
