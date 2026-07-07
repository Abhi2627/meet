import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, hostKeys } from '../api';

export default function HomePage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const identity = () =>
    name.trim().replace(/[^\w-]/g, '_').slice(0, 40) || `guest-${Math.floor(Math.random() * 1e4)}`;

  async function createMeeting() {
    setBusy(true);
    setError(null);
    try {
      const { room, hostKey } = await api.createRoom();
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
