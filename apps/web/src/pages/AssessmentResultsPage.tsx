import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface AttemptRow {
  attemptId: string;
  candidateName: string;
  status: string;
  score: number | null;
  maxScore: number | null;
  sections: Array<{ section: string; earned: number; max: number; pct: number }>;
  integrityFlags: string[];
  completedAt: string | null;
}

interface Results {
  roleTitle: string;
  attempts: AttemptRow[];
}

export default function AssessmentResultsPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/assessments/${id}/results?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'failed to load');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [id, key]);

  if (error) return <main className="home"><h1>Results unavailable</h1><p className="error">{error}</p></main>;
  if (!data) return <main className="home"><p>Loading…</p></main>;

  return (
    <main className="home wide report">
      <h1>Assessment results</h1>
      <p className="tagline">{data.roleTitle} · {data.attempts.length} attempt(s) · ranked by score</p>
      <p className="setup-hint">
        AI-scored ranking with integrity signals. Flags are review prompts, never automatic
        rejection — a human makes every decision.
      </p>
      {data.attempts.length === 0 && (
        <div className="setup-box"><p style={{ margin: 0 }}>No attempts yet.</p></div>
      )}
      {data.attempts.map((a, rank) => (
        <div key={a.attemptId} className="setup-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>#{rank + 1} {a.candidateName}</strong>
            <span className="time-chip">{a.score ?? '—'}/{a.maxScore ?? '—'}</span>
            <span className="qa-status">{a.status}</span>
          </div>
          {a.sections.map((s, i) => (
            <div key={i}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#9aa0a6' }}>
                <span>{s.section}</span><span>{s.earned}/{s.max}</span>
              </div>
              <div className="score-bar"><div style={{ width: `${s.pct}%` }} /></div>
            </div>
          ))}
          {a.integrityFlags.length > 0 && (
            <p style={{ margin: 0, color: '#f2b880', fontSize: '0.8rem' }}>
              ⚠ {a.integrityFlags.join(' · ')}
            </p>
          )}
        </div>
      ))}
    </main>
  );
}
