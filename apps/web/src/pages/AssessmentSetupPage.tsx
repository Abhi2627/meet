import { useState } from 'react';

interface Created {
  id: string;
  candidatePath: string;
  resultsPath: string;
  questionCount: number;
}

export default function AssessmentSetupPage() {
  const [role, setRole] = useState('');
  const [jd, setJd] = useState('');
  const [duration, setDuration] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  async function create() {
    if (!role.trim()) return setError('Role title is required');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/assessments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roleTitle: role,
          jobDescription: jd,
          durationMinutes: parseInt(duration, 10) || 30,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'creation failed');
      setCreated(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    const base = window.location.origin;
    return (
      <main className="home wide">
        <h1>Assessment created</h1>
        <p className="tagline">{role} · {created.questionCount} questions (AI-generated from the JD)</p>
        <div className="setup-box">
          <label>
            Candidate link — same for all candidates; each gets a shuffled question order
            <input readOnly value={base + created.candidatePath} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Results link — keep private (recruiter only)
            <input readOnly value={base + created.resultsPath} onFocus={(e) => e.target.select()} />
          </label>
        </div>
        <button onClick={() => { setCreated(null); setRole(''); setJd(''); }}>Create another</button>
      </main>
    );
  }

  return (
    <main className="home wide">
      <h1>New online assessment</h1>
      <p className="tagline">
        Live, timed, proctored. AI generates the questions from the JD; every candidate gets the
        same set in a per-candidate shuffled order. Candidates receive instant section-level
        feedback; you get a ranked list. A human makes the decision.
      </p>
      <label>
        Role title *
        <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Data Analyst" maxLength={200} />
      </label>
      <label>
        Job description (question generation source)
        <textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={5} placeholder="Paste the JD…" />
      </label>
      <label>
        Time limit (minutes)
        <input value={duration} onChange={(e) => setDuration(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
      </label>
      <button onClick={create} disabled={busy}>{busy ? 'Generating questions…' : 'Create assessment'}</button>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
