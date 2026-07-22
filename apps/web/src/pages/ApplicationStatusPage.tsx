import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface Status {
  roleTitle: string;
  name: string;
  stage: string;
  feedback: string | null;
  oaPath: string | null;
  interviewPath: string | null;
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
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!appId) return;
    fetch(`/api/jobs/applications/${appId}/status?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid link');
        setStatus(d);
      })
      .catch((e) => setError(e.message));
  }, [appId, key]);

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
          <strong style={{ fontSize: '0.9rem' }}>AI interview</strong>
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6' }}>
            Voice interview with the AI interviewer — about 15 minutes.
          </p>
          <a href={status.interviewPath}><button>Start interview</button></a>
        </div>
      )}

      <p className="setup-hint">
        Applied {new Date(status.appliedAt).toLocaleDateString()} · outcomes appear here instantly ·
        every decision is reviewed by a human
      </p>
    </main>
  );
}
