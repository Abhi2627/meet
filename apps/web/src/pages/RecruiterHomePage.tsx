import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

interface JobSummary {
  id: string;
  roleTitle: string;
  createdAt: string;
  totalApplications: number;
  byStage: Record<string, number>;
  dashboardPath: string;
  applyPath: string;
}

interface Console {
  orgName: string;
  jobs: JobSummary[];
}

export default function RecruiterHomePage() {
  const [params, setParams] = useSearchParams();
  const key = params.get('key') ?? '';

  const [orgName, setOrgName] = useState('');
  const [data, setData] = useState<Console | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newRole, setNewRole] = useState('');
  const [newJd, setNewJd] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!key) return;
    fetch(`/api/recruiters/console?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid account key');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [key]);

  useEffect(load, [load]);

  async function createAccount() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/recruiters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgName }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'failed');
      setParams({ key: d.accountKey });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function createJob() {
    if (!newRole.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleTitle: newRole, jd: newJd, withAssessment: true, accountKey: key }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'failed');
      setNewRole('');
      setNewJd('');
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // No account yet — create one
  if (!key) {
    return (
      <main className="home wide">
        <h1>Recruiter console</h1>
        <p className="tagline">
          Create an account to post jobs and manage every application in one place. Save your
          account link — it's your key.
        </p>
        <label>
          Organization name
          <input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="e.g. Acme Corp" maxLength={120} />
        </label>
        <button onClick={createAccount} disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
        {error && <p className="error">{error}</p>}
      </main>
    );
  }

  if (error) return <main className="home"><h1>Console unavailable</h1><p className="error">{error}</p></main>;
  if (!data) return <main className="home"><p>Loading…</p></main>;

  const accountUrl = `${window.location.origin}/recruiter?key=${key}`;

  return (
    <main className="home wide report">
      <h1>{data.orgName}</h1>
      <p className="tagline">{data.jobs.length} job(s) · every AI decision is a recommendation; you decide</p>

      <div className="setup-box">
        <label>
          Your account link — bookmark this to return to the console
          <input readOnly value={accountUrl} onFocus={(e) => e.target.select()} />
        </label>
      </div>

      <div className="setup-box">
        <strong style={{ fontSize: '0.9rem' }}>Post a new job</strong>
        <label>
          Role title
          <input value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder="e.g. Backend Engineer" maxLength={200} />
        </label>
        <label>
          Job description
          <textarea value={newJd} onChange={(e) => setNewJd(e.target.value)} rows={3} placeholder="Paste the JD…" />
        </label>
        <button onClick={createJob} disabled={busy || !newRole.trim()}>{busy ? 'Creating…' : 'Post job (with AI assessment)'}</button>
      </div>

      {data.jobs.map((job) => (
        <div key={job.id} className="setup-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong>{job.roleTitle}</strong>
            <span className="time-chip">{job.totalApplications} applicant(s)</span>
            <span style={{ fontSize: '0.75rem', color: '#5f6368' }}>{new Date(job.createdAt).toLocaleDateString()}</span>
          </div>
          <div style={{ fontSize: '0.8rem', color: '#9aa0a6' }}>
            {Object.entries(job.byStage).filter(([, n]) => n > 0).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'no applications yet'}
          </div>
          <div className="iv-controls" style={{ flexWrap: 'wrap' }}>
            <a href={job.dashboardPath}><button style={{ padding: '5px 12px', fontSize: '0.8rem' }}>Open dashboard</button></a>
            <button
              style={{ padding: '5px 12px', fontSize: '0.8rem', background: '#23262c' }}
              onClick={() => navigator.clipboard?.writeText(`${window.location.origin}${job.applyPath}`)}
            >
              Copy apply link
            </button>
          </div>
        </div>
      ))}
      {data.jobs.length === 0 && (
        <div className="setup-box"><p style={{ margin: 0 }}>No jobs yet — post your first above.</p></div>
      )}
    </main>
  );
}
