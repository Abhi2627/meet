import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { useFaceProctor } from '../hooks/useFaceProctor';

interface QuestionPayload {
  question: string;
  isFollowUp: boolean;
  panelist?: string;
  panelistFocus?: string;
  progress: { asked: number; total: number };
}

interface DetailedFeedback {
  overallScore: number | null;
  panelScores: Array<{ panelist: string; focus: string; score: number }>;
  feedback: { summary: string; strengths: string[]; improvements: string[] } | null;
}

type Stage = 'intro' | 'active' | 'thinking' | 'done' | 'error';

function speak(text: string) {
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.0;
    window.speechSynthesis.speak(u);
  } catch {
    /* TTS optional */
  }
}

export default function InterviewPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';

  const [stage, setStage] = useState<Stage>('intro');
  const [roleTitle, setRoleTitle] = useState('');
  const [candidateName, setCandidateName] = useState('');
  const [q, setQ] = useState<QuestionPayload | null>(null);
  const [answer, setAnswer] = useState('');
  const [feedback, setFeedback] = useState<DetailedFeedback | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const recRef = useRef<any>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const spokeThisTurn = useRef(false);

  // Candidate-facing meta
  useEffect(() => {
    if (!id) return;
    fetch(`/api/interviews/${id}/meta?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid link');
        setRoleTitle(d.roleTitle);
        if (d.status === 'completed') setStage('done');
      })
      .catch((e) => {
        setError(e.message);
        setStage('error');
      });
  }, [id, key]);

  // Completed → fetch feedback
  useEffect(() => {
    if (stage !== 'done' || !id) return;
    fetch(`/api/interviews/${id}/feedback?key=${encodeURIComponent(key)}`)
      .then((r) => r.json())
      .then((d) => setFeedback(d))
      .catch(() => undefined);
  }, [stage, id, key]);

  // Camera preview + presence proctoring
  useEffect(() => {
    if (stage !== 'active' && stage !== 'thinking') return;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 320 }, audio: false })
      .then((s) => {
        stream = s;
        if (videoRef.current) videoRef.current.srcObject = s;
      })
      .catch(() => socketRef.current?.emit('integrity:event', { type: 'camera_denied' }));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [stage]);

  // In-browser face-presence proctoring (no video leaves the device; only beacons)
  useFaceProctor(
    videoRef.current,
    stage === 'active' || stage === 'thinking',
    (type) => socketRef.current?.emit('integrity:event', { type }),
  );

  function start() {
    if (!id) return;
    const socket = io('/interview', { auth: { interviewId: id, candidateKey: key, name: candidateName } });
    socketRef.current = socket;

    socket.on('interview:question', (payload: QuestionPayload) => {
      setQ(payload);
      setAnswer('');
      spokeThisTurn.current = false;
      setStage('active');
      speak(payload.question);
    });
    socket.on('interview:thinking', () => setStage('thinking'));
    socket.on('interview:completed', (d: DetailedFeedback) => {
      setFeedback(d);
      setStage('done');
      speak('That completes the panel interview. Thank you.');
    });
    socket.on('connect_error', () => {
      setError('Connection failed — check your link.');
      setStage('error');
    });

    // Integrity beacons — disclosed to the candidate on the intro screen
    const emit = (type: string, detail?: string) => socket.emit('integrity:event', { type, detail });
    const onVis = () => emit(document.hidden ? 'tab_hidden' : 'tab_visible');
    const onBlur = () => emit('window_blur');
    const onFocus = () => emit('window_focus');
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    socket.on('disconnect', () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    });

    socket.emit('interview:start');
  }

  // Voice input for answers
  function toggleMic() {
    if (micOn) {
      recRef.current?.stop();
      recRef.current = null;
      setMicOn(false);
      return;
    }
    const w = window as any;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setError('Voice input needs Chrome — you can type your answer instead.');
      return;
    }
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = (event: any) => {
      if (!spokeThisTurn.current) {
        spokeThisTurn.current = true;
        socketRef.current?.emit('interview:speaking');
      }
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          const text = res[0]?.transcript?.trim();
          if (text) setAnswer((a) => (a ? a + ' ' : '') + text);
        }
      }
    };
    rec.onend = () => {
      if (recRef.current === rec) {
        try { rec.start(); } catch { /* noop */ }
      }
    };
    recRef.current = rec;
    rec.start();
    setMicOn(true);
  }

  function submit() {
    const text = answer.trim();
    if (!text) return;
    recRef.current?.stop();
    recRef.current = null;
    setMicOn(false);
    socketRef.current?.emit('interview:answer', { text });
    setStage('thinking');
  }

  if (stage === 'error') {
    return (
      <main className="home">
        <h1>Interview unavailable</h1>
        <p className="error">{error}</p>
      </main>
    );
  }

  if (stage === 'done') {
    return (
      <main className="home wide">
        <h1>Interview complete</h1>
        <p className="tagline">{roleTitle}</p>
        {feedback?.overallScore != null && feedback.overallScore > 0 && (
          <div className="setup-box">
            <span className="time-chip">Overall {feedback.overallScore}/5</span>
            {feedback.panelScores.map((p, i) => (
              <div key={i}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                  <span>{p.panelist} · {p.focus}</span><span>{p.score}/5</span>
                </div>
                <div className="score-bar"><div style={{ width: `${(p.score / 5) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        )}
        <div className="setup-box">
          <p style={{ margin: 0, lineHeight: 1.5, fontSize: '0.9rem' }}>
            {feedback?.feedback?.summary ??
              'Thank you for completing the interview. The team will review your responses and follow up.'}
          </p>
          {!!feedback?.feedback?.strengths?.length && (
            <p style={{ margin: 0, fontSize: '0.85rem', color: '#81c995' }}>
              Strengths: {feedback.feedback.strengths.join(' · ')}
            </p>
          )}
          {!!feedback?.feedback?.improvements?.length && (
            <p style={{ margin: 0, fontSize: '0.85rem', color: '#f2b880' }}>
              Work on: {feedback.feedback.improvements.join(' · ')}
            </p>
          )}
        </div>
        <p className="setup-hint">
          Your scores are shared with you in full (transparency). A human reviewer makes the final
          decision.
        </p>
      </main>
    );
  }

  if (stage === 'intro') {
    return (
      <main className="home wide">
        <h1>AI Interview</h1>
        <p className="tagline">{roleTitle || '…'}</p>
        <div className="setup-box">
          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>
            You'll be interviewed by an AI: it asks questions (spoken aloud and shown on screen), you
            answer by voice or typing. It may ask follow-ups. Takes about 15 minutes.
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', color: '#9aa0a6', lineHeight: 1.5 }}>
            Integrity notice: this interview monitors tab switching, window focus, and paste events,
            analyzes response timing, and uses your camera to check that one person is present and
            attentive. Face detection runs entirely on your device — your video is never uploaded,
            only integrity signals are recorded. Your answers are scored against a fixed rubric; a
            human makes the final decision and you'll receive feedback immediately after finishing.
          </p>
        </div>
        <label>
          Your name
          <input value={candidateName} onChange={(e) => setCandidateName(e.target.value)} maxLength={100} />
        </label>
        <button onClick={start} disabled={!candidateName.trim()}>Start interview</button>
      </main>
    );
  }

  return (
    <main className="interview-room">
      <div className="iv-header">
        <span className="room-code">{roleTitle}</span>
        {q && <span className="time-chip">Question {q.progress.asked} of {q.progress.total}{q.isFollowUp ? ' · follow-up' : ''}</span>}
        <video ref={videoRef} autoPlay muted playsInline className="iv-cam" />
      </div>

      <div className="iv-question">
        {stage === 'thinking' ? (
          <span className="iv-thinking">The panel is considering your answer…</span>
        ) : (
          <>
            {q?.panelist && (
              <div style={{ fontSize: '0.75rem', color: '#8ab4f8', fontWeight: 500, marginBottom: 8 }}>
                {q.panelist} (AI) · {q.panelistFocus}{q.isFollowUp ? ' · follow-up' : ''}
              </div>
            )}
            {q?.question}
          </>
        )}
      </div>

      {stage === 'active' && (
        <div className="iv-answer">
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            onPaste={() => socketRef.current?.emit('integrity:event', { type: 'paste' })}
            rows={5}
            placeholder="Speak (mic button) or type your answer…"
          />
          <div className="iv-controls">
            <button className={micOn ? 'active' : ''} onClick={toggleMic}>
              {micOn ? '● Listening — click to stop' : '🎤 Answer by voice'}
            </button>
            <button onClick={submit} disabled={!answer.trim()}>Submit answer</button>
          </div>
        </div>
      )}
    </main>
  );
}
