import { useState } from 'react';

interface Created {
  id: string;
  candidatePath: string;
  reportPath: string;
  questions: string[];
}

export default function InterviewSetupPage() {
  const [role, setRole] = useState('');
  const [jd, setJd] = useState('');
  const [rubricText, setRubricText] = useState('Communication\nRole knowledge\nProblem solving');
  const [questionsText, setQuestionsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  async function create() {
    if (!role.trim()) return setError('Role title is required');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roleTitle: role,
          jobDescription: jd,
          rubric: rubricText.split('\n').map((l) => l.trim()).filter(Boolean),
          questions: questionsText.split('\n').map((l) => l.trim()).filter(Boolean),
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
        <h1>Interview created</h1>
        <p className="tagline">{role}</p>
        <div className="setup-box">
          <label>
            Candidate link — send this to the candidate
            <input readOnly value={base + created.candidatePath} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Report link — keep private (recruiter only)
            <input readOnly value={base + created.reportPath} onFocus={(e) => e.target.select()} />
          </label>
          <div>
            <strong style={{ fontSize: '0.85rem' }}>Questions ({created.questions.length}):</strong>
            <ul className="gov-agenda" style={{ marginTop: 6 }}>
              {created.questions.map((q, i) => (
                <li key={i}>{i + 1}. {q}</li>
              ))}
            </ul>
          </div>
        </div>
        <button onClick={() => { setCreated(null); setRole(''); setJd(''); setQuestionsText(''); }}>
          Create another
        </button>
      </main>
    );
  }

  return (
    <main className="home wide">
      <h1>New AI interview</h1>
      <p className="tagline">
        The AI conducts and scores; you make the decision. Every candidate for a role gets the same
        questions.
      </p>
      <label>
        Role title *
        <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Backend Engineer" maxLength={200} />
      </label>
      <label>
        Job description (used to generate questions if you leave the question list empty)
        <textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={4} placeholder="Paste the JD…" />
      </label>
      <label>
        Rubric — one criterion per line
        <textarea value={rubricText} onChange={(e) => setRubricText(e.target.value)} rows={3} />
      </label>
      <label>
        Questions — one per line (leave empty to let AI generate from the JD)
        <textarea value={questionsText} onChange={(e) => setQuestionsText(e.target.value)} rows={4} placeholder="Leave empty for AI-generated questions" />
      </label>
      <button onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create interview'}</button>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
