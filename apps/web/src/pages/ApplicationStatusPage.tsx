import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface Status {
  roleTitle: string;
  name: string;
  stage: string;
  feedback: string | null;
  oaPath: string | null;
  interviewPath: string | null;
  humanRoundRoom: string | null;
  appliedAt: string;
}

const STAGE_LABEL: Record<string, string> = {
  applied: 'Application received — profile under review',
  oa_invited: 'Invited to the online assessment',
  interview_invited: 'Invited to the AI interview',
  advanced: 'Advanced to interviews with the team 🎉',
  rejected: 'Not moving forward',
};

export default function ApplicationStatusPage() {
  const { appId } = useParams<{ appId: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';
  const [status, setStatus] = useState<Status | null>(null);
  const [notifications, setNotifications] = useState<Array<{ id: string; kind: string; subject: string; body: string; actionUrl: string | null; createdAt: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [dataInfo, setDataInfo] = useState<{ erased: boolean; held: any; note: string } | null>(null);
  const [erasing, setErasing] = useState(false);

  useEffect(() => {
    if (!appId) return;
    fetch(`/api/jobs/applications/${appId}/status?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid link');
        setStatus(d);
      })
      .catch((e) => setError(e.message));
    fetch(`/api/jobs/applications/${appId}/notifications?key=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setNotifications)
      .catch(() => undefined);
    loadData();
  }, [appId, key]);

  function loadData() {
    fetch(`/api/jobs/applications/${appId}/data?key=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setDataInfo)
      .catch(() => undefined);
  }

  async function eraseData() {
    if (!window.confirm('Erase your personal data (name, email, resume, links)? This cannot be undone. An anonymized record of the decision is kept for audit only.')) return;
    setErasing(true);
    try {
      const res = await fetch(`/api/jobs/applications/${appId}/erase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      if (!res.ok) throw new Error((await res.json()).message ?? 'failed');
      loadData();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setErasing(false);
    }
  }

  if (error) return <main className="home"><h1>Status unavailable</h1><p className="error">{error}</p></main>;
  if (!status) return <main className="home"><p>Loading…</p></main>;

  return (
    <main className="home wide">
      <h1>Application status</h1>
      <p className="tagline">{status.roleTitle} · {status.name}</p>
      <div className="setup-box">
        <span className={`gov-rec ${status.stage === 'advanced' ? 'r-on_track' : status.stage === 'rejected' ? 'r-refocus' : 'r-extend'}`}>
          {STAGE_LABEL[status.stage] ?? status.stage}
        </span>
        {status.feedback && (
          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55 }}>{status.feedback}</p>
        )}
      </div>

      {status.oaPath && status.stage !== 'rejected' && (
        <div className="setup-box">
          <strong style={{ fontSize: '0.9rem' }}>Online assessment</strong>
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6' }}>
            Timed and proctored — start when you have uninterrupted time.
          </p>
          <a href={status.oaPath}><button>Start assessment</button></a>
        </div>
      )}

      {status.interviewPath && status.stage !== 'rejected' && (
        <div className="setup-box">
          <strong style={{ fontSize: '0.9rem' }}>AI panel interview</strong>
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6' }}>
            A panel of AI interviewers takes turns asking questions — about 15–20 minutes. You'll
            see your full scores and feedback immediately after.
          </p>
          <a href={status.interviewPath}><button>Start interview</button></a>
        </div>
      )}

      {status.humanRoundRoom && status.stage !== 'rejected' && (
        <div className="setup-box">
          <strong style={{ fontSize: '0.9rem' }}>Human interview round</strong>
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6' }}>
            Live video interview with the team. For fairness, an AI observer monitors the session
            on both sides — including the interviewer's conduct. Turn captions (CC) on when you join.
          </p>
          <a href={`/room/${status.humanRoundRoom}?name=${encodeURIComponent(status.name)}`}>
            <button>Join interview room</button>
          </a>
        </div>
      )}

      {notifications.length > 0 && (
        <>
          <h2 style={{ fontSize: '1rem', margin: '10px 0 0' }}>Updates</h2>
          {[...notifications].reverse().map((n) => (
            <div key={n.id} className="setup-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: '0.85rem' }}>{n.subject}</strong>
                <span style={{ fontSize: '0.75rem', color: '#5f6368', whiteSpace: 'nowrap' }}>
                  {new Date(n.createdAt).toLocaleString()}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6', lineHeight: 1.5 }}>{n.body}</p>
              {n.actionUrl && status.stage !== 'rejected' && (
                <a href={n.actionUrl} style={{ color: '#8ab4f8', fontSize: '0.8rem' }}>Open →</a>
              )}
            </div>
          ))}
        </>
      )}

      {dataInfo && (
        <>
          <h2 style={{ fontSize: '1rem', margin: '10px 0 0' }}>Your data & privacy</h2>
          <div className="setup-box">
            <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6', lineHeight: 1.5 }}>{dataInfo.note}</p>
            {!dataInfo.erased && (
              <>
                <div style={{ fontSize: '0.8rem', color: '#9aa0a6' }}>
                  Held: {[
                    dataInfo.held.name && 'name',
                    dataInfo.held.email && 'email',
                    dataInfo.held.resume && 'resume',
                    dataInfo.held.profileLinks ? `${dataInfo.held.profileLinks} profile link(s)` : null,
                  ].filter(Boolean).join(' · ')}
                </div>
                <button
                  onClick={eraseData}
                  disabled={erasing}
                  style={{ background: '#5c2b29', alignSelf: 'flex-start', padding: '7px 14px', fontSize: '0.85rem' }}
                >
                  {erasing ? 'Erasing…' : 'Erase my data'}
                </button>
              </>
            )}
          </div>
        </>
      )}

      <p className="setup-hint">
        Applied {new Date(status.appliedAt).toLocaleDateString()} · outcomes appear here instantly ·
        every decision is reviewed by a human
      </p>
    </main>
  );
}
