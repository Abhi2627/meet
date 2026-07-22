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
  email: string | null;
  stage: string;
  links: Array<{ platform: string; url: string }>;
  contactLocked: boolean;
  profileReport: ProfileReport | null;
  humanRound: { room: string; fairnessReport?: { interviewerFlags: string[]; candidateFlags: string[]; overall: string; notes: string } } | null;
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

  async function humanRound(appId: string) {
    setBusy(appId);
    try {
      const res = await fetch(`/api/jobs/${id}/applications/${appId}/human-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recruiterKey: key }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'failed');
      setNotice(`Human round room created: ${d.room} — candidate sees the join link on their status page. Turn CC on during the interview for the fairness observer.`);
      load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function fairness(appId: string) {
    setBusy(appId);
    try {
      const res = await fetch(`/api/jobs/${id}/applications/${appId}/human-round/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recruiterKey: key }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'failed');
      if (d.note) setNotice(d.note);
      load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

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

  const [audit, setAudit] = useState<any>(null);
  async function loadAudit() {
    try {
      const res = await fetch(`/api/jobs/${id}/audit?key=${encodeURIComponent(key)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.message ?? 'failed');
      setAudit(d);
    } catch (e) {
      setNotice((e as Error).message);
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

      <div className="setup-box">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '0.9rem' }}>Compliance / bias audit</strong>
          <button style={{ padding: '5px 12px', fontSize: '0.8rem' }} onClick={loadAudit}>View metrics</button>
          <a href={`/api/jobs/${id}/audit?key=${encodeURIComponent(key)}&format=csv`}>
            <button style={{ padding: '5px 12px', fontSize: '0.8rem', background: '#23262c' }}>Download CSV</button>
          </a>
          <a href={`/api/jobs/${id}/audit?key=${encodeURIComponent(key)}`} target="_blank" rel="noreferrer">
            <button style={{ padding: '5px 12px', fontSize: '0.8rem', background: '#23262c' }}>Download JSON</button>
          </a>
        </div>
        {audit && (
          <div style={{ fontSize: '0.8rem', color: '#9aa0a6', lineHeight: 1.6 }}>
            <div>Total applications: {audit.funnel.totalApplications}</div>
            <div>Pass-through — OA: {audit.funnel.passThroughRate.to_oa}% · interview: {audit.funnel.passThroughRate.to_interview}% · human rounds: {audit.funnel.passThroughRate.to_human_rounds}%</div>
            <div>Fit score — mean {audit.fitScore.mean}, range {audit.fitScore.min}–{audit.fitScore.max} (n={audit.fitScore.count})</div>
            <div>Rejected at: {Object.entries(audit.funnel.rejectedAtStage).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none'}</div>
            <p className="setup-hint" style={{ marginTop: 6 }}>{audit.notes}</p>
          </div>
        )}
      </div>
      {notice && <div className="setup-box"><p style={{ margin: 0, fontSize: '0.85rem' }}>{notice}</p></div>}

      {data.applications.map((a) => (
        <div key={a.applicationId} className="setup-box">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong>{a.name}</strong>
            {a.contactLocked ? (
              <span style={{ color: '#5f6368', fontSize: '0.75rem' }} title="Contact, links, and resume stay inside the platform until you advance this candidate">
                🔒 materials locked until advanced
              </span>
            ) : (
              <span style={{ color: '#9aa0a6', fontSize: '0.8rem' }}>{a.email}</span>
            )}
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
              {(a.profileReport.declaredUnverified?.length ?? 0) > 0 && (
                <p style={{ margin: 0, fontSize: '0.75rem', color: '#9aa0a6' }}>
                  declared (unverified): {a.profileReport.declaredUnverified.join(' · ')}
                </p>
              )}
            </>
          )}

          {a.stage === 'advanced' && (
            <div className="iv-controls" style={{ flexWrap: 'wrap' }}>
              {!a.humanRound ? (
                <button disabled={busy === a.applicationId} onClick={() => humanRound(a.applicationId)}>
                  Schedule human round (fairness-monitored)
                </button>
              ) : (
                <>
                  <a href={`/room/${a.humanRound.room}?name=Interviewer`} target="_blank" rel="noreferrer">
                    <button>Join human round ({a.humanRound.room})</button>
                  </a>
                  <button disabled={busy === a.applicationId} onClick={() => fairness(a.applicationId)}>
                    Fairness report
                  </button>
                </>
              )}
            </div>
          )}
          {a.humanRound?.fairnessReport && (
            <div className="setup-box" style={{ background: '#1b1e24' }}>
              <span className={`gov-rec ${a.humanRound.fairnessReport.overall === 'fair' ? 'r-on_track' : 'r-refocus'}`}>
                fairness: {a.humanRound.fairnessReport.overall}
              </span>
              <p style={{ margin: 0, fontSize: '0.8rem' }}>{a.humanRound.fairnessReport.notes}</p>
              {a.humanRound.fairnessReport.interviewerFlags.map((f, i) => (
                <p key={`i${i}`} style={{ margin: 0, fontSize: '0.75rem', color: '#f28b82' }}>interviewer: {f}</p>
              ))}
              {a.humanRound.fairnessReport.candidateFlags.map((f, i) => (
                <p key={`c${i}`} style={{ margin: 0, fontSize: '0.75rem', color: '#f2b880' }}>candidate: {f}</p>
              ))}
            </div>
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
