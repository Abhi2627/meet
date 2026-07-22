import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface ProfileReport {
  fitScore: number;
  summary: string;
  verifiedSignals: string[];
  declaredUnverified: string[];
  gaps: string[];
}

interface AppRow {
  applicationId: string;
  name: string;
  email: string;
  stage: string;
  links: Array<{ platform: string; url: string }>;
  profileReport: ProfileReport | null;
  history: Array<{ stage: string; note: string; at: string }>;
}

interface Dashboard {
  roleTitle: string;
  assessment: { id: string; path: string } | null;
  applications: AppRow[];
}

export default function JobDashboardPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    fetch(`/api/jobs/${id}/dashboard?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'failed to load');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [id, key]);

  useEffect(load, [load]);

  async function act(appId: string, action: string, reason?: string) {
    setBusy(appId);
    setNotice(null);
    try {
      const res = await fetch(`/api/jobs/${id}/applications/${appId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recruiterKey: key, action, reason }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'action failed');
      if (d.reportPath) {
        setNotice(`Interview created — report will be at: ${window.location.origin}${d.reportPath}`);
      }
      load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (error) return <main className="home"><h1>Dashboard unavailable</h1><p className="error">{error}</p></main>;
  if (!data) return <main className="home"><p>Loading…</p></main>;

  return (
    <main className="home wide report">
      <h1>{data.roleTitle}</h1>
      <p className="tagline">
        {data.applications.length} application(s) · ranked by profile fit · every decision is yours
      </p>
      {notice && <div className="setup-box"><p style={{ margin: 0, fontSize: '0.85rem' }}>{notice}</p></div>}

      {data.applications.map((a) => (
        <div key={a.applicationId} className="setup-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong>{a.name}</strong>
            <span style={{ color: '#9aa0a6', fontSize: '0.8rem' }}>{a.email}</span>
            {a.profileReport && <span className="time-chip">fit {a.profileReport.fitScore}/100</span>}
            <span className="qa-status">{a.stage}</span>
          </div>

          {a.links.length > 0 && (
            <p style={{ margin: 0, fontSize: '0.8rem' }}>
              {a.links.map((l, i) => (
                <a key={i} href={l.url} target="_blank" rel="noreferrer" style={{ color: '#8ab4f8', marginRight: 10 }}>
                  {l.platform}
                </a>
              ))}
            </p>
          )}

          {a.profileReport && (
            <>
              <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.5 }}>{a.profileReport.summary}</p>
              {a.profileReport.verifiedSignals.length > 0 && (
                <p style={{ margin: 0, fontSize: '0.8rem', color: '#81c995' }}>
                  ✓ {a.profileReport.verifiedSignals.join(' · ')}
                </p>
              )}
              {a.profileReport.gaps.length > 0 && (
                <p style={{ margin: 0, fontSize: '0.8rem', color: '#f2b880' }}>
                  probe: {a.profileReport.gaps.join(' · ')}
                </p>
              )}
              {a.profileReport.declaredUnverified.length > 0 && (
                <p style={{ margin: 0, fontSize: '0.75rem', color: '#9aa0a6' }}>
                  declared (unverified): {a.profileReport.declaredUnverified.join(' · ')}
                </p>
              )}
            </>
          )}

          {a.stage !== 'rejected' && a.stage !== 'advanced' && (
            <div className="iv-controls" style={{ flexWrap: 'wrap' }}>
              {data.assessment && a.stage === 'applied' && (
                <button disabled={busy === a.applicationId} onClick={() => act(a.applicationId, 'invite_oa')}>
                  Invite to OA
                </button>
              )}
              <button disabled={busy === a.applicationId} onClick={() => act(a.applicationId, 'invite_interview')}>
                Invite to AI interview
              </button>
              <button disabled={busy === a.applicationId} onClick={() => act(a.applicationId, 'advance')}>
                Advance to human rounds
              </button>
              <button
                className="danger"
                style={{ background: '#5c2b29' }}
                disabled={busy === a.applicationId}
                onClick={() => {
                  const reason =
                    a.stage === 'applied' ? 'profile_fit'
                    : a.stage === 'oa_invited' ? 'assessment_score'
                    : 'interview_evaluation';
                  act(a.applicationId, 'reject', reason);
                }}
              >
                Reject (instant notice)
              </button>
            </div>
          )}

          <details>
            <summary style={{ fontSize: '0.75rem', color: '#5f6368', cursor: 'pointer' }}>audit history</summary>
            <ul className="gov-agenda">
              {a.history.map((h, i) => (
                <li key={i}>{new Date(h.at).toLocaleString()} — {h.note}</li>
              ))}
            </ul>
          </details>
        </div>
      ))}
      {data.applications.length === 0 && (
        <div className="setup-box"><p style={{ margin: 0 }}>No applications yet — share the apply link.</p></div>
      )}
    </main>
  );
}
