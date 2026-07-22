import { useState } from 'react';

interface Created {
  id: string;
  applyPath: string;
  dashboardPath: string;
}

export default function JobSetupPage() {
  const [role, setRole] = useState('');
  const [jd, setJd] = useState('');
  const [withOa, setWithOa] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  async function create() {
    if (!role.trim()) return setError('Role title is required');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleTitle: role, jd, withAssessment: withOa }),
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
        <h1>Job created</h1>
        <p className="tagline">{role}</p>
        <div className="setup-box">
          <label>
            Application link — share with candidates
            <input readOnly value={base + created.applyPath} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Dashboard link — keep private (recruiter only)
            <input readOnly value={base + created.dashboardPath} onFocus={(e) => e.target.select()} />
          </label>
        </div>
        <button onClick={() => { setCreated(null); setRole(''); setJd(''); }}>Create another</button>
      </main>
    );
  }

  return (
    <main className="home wide">
      <h1>New job (AI hiring funnel)</h1>
      <p className="tagline">
        Candidates apply with their profile links (with consent) → AI profile analysis ranks fit →
        you invite to the assessment and AI interview from one dashboard. Humans make every
        decision; rejections are instant and template-based.
      </p>
      <label>
        Role title *
        <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Backend Engineer" maxLength={200} />
      </label>
      <label>
        Job description
        <textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={5} placeholder="Paste the JD…" />
      </label>
      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input type="checkbox" checked={withOa} onChange={(e) => setWithOa(e.target.checked)} />
        <span>Auto-create an online assessment from the JD (Layer 2)</span>
      </label>
      <button onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create job'}</button>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
