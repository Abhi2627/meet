import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface CandidateQuestion {
  id: string;
  type: 'mcq' | 'text' | 'code';
  section: string;
  prompt: string;
  options?: string[];
  starterCode?: string;
  testCalls?: string[];
}

interface RunResult {
  results: Array<{ call: string; pass: boolean; error?: string }>;
  passed: number;
  total: number;
}

interface AttemptData {
  attemptId: string;
  attemptKey: string;
  deadline: string;
  durationMinutes: number;
  questions: CandidateQuestion[];
}

interface Result {
  score: number;
  maxScore: number;
  sections: Array<{ section: string; earned: number; max: number; pct: number }>;
  feedback: string;
  late: boolean;
}

export default function AssessmentPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';

  const [stage, setStage] = useState<'intro' | 'active' | 'done' | 'error'>('intro');
  const [roleTitle, setRoleTitle] = useState('');
  const [durationMin, setDurationMin] = useState(0);
  const [qCount, setQCount] = useState(0);
  const [name, setName] = useState('');
  const [attempt, setAttempt] = useState<AttemptData | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [remaining, setRemaining] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const eventsRef = useRef<Array<{ type: string; at: string }>>([]);
  const submittedRef = useRef(false);
  // Typing-pattern integrity: chars typed vs chars arriving in large bursts
  const typingRef = useRef<Map<string, { totalChars: number; burstChars: number }>>(new Map());
  const [runResults, setRunResults] = useState<Record<string, RunResult>>({});
  const [running, setRunning] = useState<string | null>(null);

  function trackTyping(qid: string, oldVal: string, newVal: string) {
    const delta = newVal.length - oldVal.length;
    if (delta <= 0) return;
    const s = typingRef.current.get(qid) ?? { totalChars: 0, burstChars: 0 };
    s.totalChars += delta;
    if (delta > 30) s.burstChars += delta; // one keystroke never inserts 30+ chars
    typingRef.current.set(qid, s);
  }

  async function runTests(q: CandidateQuestion) {
    if (!attempt) return;
    setRunning(q.id);
    try {
      const res = await fetch(`/api/assessments/attempts/${attempt.attemptId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptKey: attempt.attemptKey,
          questionId: q.id,
          code: (answers[q.id] as string) ?? q.starterCode ?? '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'run failed');
      setRunResults((r) => ({ ...r, [q.id]: data }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(null);
    }
  }

  useEffect(() => {
    if (!id) return;
    fetch(`/api/assessments/${id}/meta?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid link');
        setRoleTitle(d.roleTitle);
        setDurationMin(d.durationMinutes);
        setQCount(d.questionCount);
      })
      .catch((e) => {
        setError(e.message);
        setStage('error');
      });
  }, [id, key]);

  // Integrity beacons while active
  useEffect(() => {
    if (stage !== 'active') return;
    const log = (type: string) => eventsRef.current.push({ type, at: new Date().toISOString() });
    const onVis = () => document.hidden && log('tab_hidden');
    const onBlur = () => log('window_blur');
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
    };
  }, [stage]);

  // Countdown + auto-submit at deadline
  useEffect(() => {
    if (stage !== 'active' || !attempt) return;
    const t = setInterval(() => {
      const ms = Date.parse(attempt.deadline) - Date.now() - 30_000; // hide the grace period
      if (ms <= 0) {
        clearInterval(t);
        setRemaining('0:00');
        submit(); // auto-submit on time-up
        return;
      }
      const m = Math.floor(ms / 60_000);
      const s = Math.floor((ms % 60_000) / 1000);
      setRemaining(`${m}:${s.toString().padStart(2, '0')}`);
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, attempt]);

  async function start() {
    try {
      const res = await fetch(`/api/assessments/${id}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'could not start');
      setAttempt(data);
      setStage('active');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function submit() {
    if (!attempt || submittedRef.current) return;
    submittedRef.current = true;
    try {
      const res = await fetch(`/api/assessments/attempts/${attempt.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptKey: attempt.attemptKey,
          answers,
          events: eventsRef.current,
          typingStats: [...typingRef.current.entries()].map(([questionId, s]) => ({ questionId, ...s })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'submit failed');
      setResult(data);
      setStage('done');
    } catch (e) {
      submittedRef.current = false;
      setError((e as Error).message);
    }
  }

  if (stage === 'error') {
    return <main className="home"><h1>Assessment unavailable</h1><p className="error">{error}</p></main>;
  }

  if (stage === 'done' && result) {
    return (
      <main className="home wide">
        <h1>Assessment submitted</h1>
        <p className="tagline">{roleTitle}{result.late ? ' · submitted after the deadline' : ''}</p>
        <div className="setup-box">
          <div>
            <span className="time-chip">Score {result.score}/{result.maxScore}</span>
          </div>
          {result.sections.map((s, i) => (
            <div key={i}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                <span>{s.section}</span><span>{s.earned}/{s.max}</span>
              </div>
              <div className="score-bar"><div style={{ width: `${s.pct}%` }} /></div>
            </div>
          ))}
          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>{result.feedback}</p>
        </div>
      </main>
    );
  }

  if (stage === 'intro') {
    return (
      <main className="home wide">
        <h1>Online assessment</h1>
        <p className="tagline">{roleTitle || '…'} · {qCount} questions · {durationMin} minutes</p>
        <div className="setup-box">
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6', lineHeight: 1.5 }}>
            The timer starts when you begin and the assessment auto-submits when time is up.
            Integrity notice: tab switching, window focus, and paste events are recorded. You'll
            see your section-level result immediately; a human reviews every result before any
            decision.
          </p>
        </div>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </label>
        <button onClick={start} disabled={!name.trim()}>Begin — timer starts now</button>
        {error && <p className="error">{error}</p>}
      </main>
    );
  }

  return (
    <main className="home wide">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: '1.4rem' }}>{roleTitle}</h1>
        <span className={`time-chip ${remaining.startsWith('0:') || remaining === '1:00' ? 'over' : ''}`}>⏱ {remaining}</span>
      </div>
      {attempt?.questions.map((q, i) => (
        <div key={q.id} className="setup-box">
          <strong style={{ fontSize: '0.9rem' }}>
            {i + 1}. <span style={{ color: '#8ab4f8' }}>[{q.section}]</span> {q.prompt}
          </strong>
          {q.type === 'mcq' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {q.options!.map((opt, oi) => (
                <label key={oi} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name={q.id}
                    checked={answers[q.id] === oi}
                    onChange={() => setAnswers((a) => ({ ...a, [q.id]: oi }))}
                  />
                  <span style={{ color: '#e8eaed', fontSize: '0.9rem' }}>{opt}</span>
                </label>
              ))}
            </div>
          ) : q.type === 'code' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                rows={10}
                spellCheck={false}
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: '0.85rem' }}
                value={(answers[q.id] as string) ?? q.starterCode ?? ''}
                onChange={(e) => {
                  const oldVal = (answers[q.id] as string) ?? q.starterCode ?? '';
                  trackTyping(q.id, oldVal, e.target.value);
                  setAnswers((a) => ({ ...a, [q.id]: e.target.value }));
                }}
                onPaste={() => eventsRef.current.push({ type: 'paste', at: new Date().toISOString() })}
              />
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <button disabled={running === q.id} onClick={() => runTests(q)} style={{ padding: '6px 14px', fontSize: '0.8rem' }}>
                  {running === q.id ? 'Running…' : '▶ Run tests'}
                </button>
                {runResults[q.id] && (
                  <span style={{ fontSize: '0.85rem', color: runResults[q.id].passed === runResults[q.id].total ? '#81c995' : '#f2b880' }}>
                    {runResults[q.id].passed}/{runResults[q.id].total} tests passing
                  </span>
                )}
              </div>
              {runResults[q.id]?.results.map((r, ri) => (
                <div key={ri} style={{ fontSize: '0.75rem', fontFamily: 'ui-monospace, monospace', color: r.pass ? '#81c995' : '#f28b82' }}>
                  {r.pass ? '✓' : '✗'} {r.call}{r.error ? ` — ${r.error}` : ''}
                </div>
              ))}
            </div>
          ) : (
            <textarea
              rows={4}
              value={(answers[q.id] as string) ?? ''}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
              onPaste={() => eventsRef.current.push({ type: 'paste', at: new Date().toISOString() })}
              placeholder="Your answer…"
            />
          )}
        </div>
      ))}
      <button onClick={submit}>Submit assessment</button>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
