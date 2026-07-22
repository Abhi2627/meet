import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

interface PanelScore {
  panelist: string;
  focus: string;
  score: number;
  evidence: string;
  notes: string;
}

interface ReportData {
  roleTitle: string;
  status: string;
  candidateName: string | null;
  completedAt: string | null;
  report: {
    panelScores: PanelScore[];
    overallScore: number;
    recommendation: 'advance' | 'borderline' | 'reject';
    summary: string;
    candidateFeedback?: { summary: string; strengths: string[]; improvements: string[] };
    integrity: {
      counts: Record<string, number>;
      durationsSec: number[];
      flags: string[];
      riskLevel?: 'clear' | 'low' | 'medium' | 'high';
    };
  } | null;
  turns: Array<{ question: string; answer: string | null; isFollowUp: boolean; panelist: string | null }>;
}

const REC_STYLE: Record<string, string> = {
  advance: 'r-on_track',
  borderline: 'r-wrap_up',
  reject: 'r-refocus',
};

export default function InterviewReportPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/interviews/${id}/report?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'failed to load');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [id, key]);

  if (error) return <main className="home"><h1>Report unavailable</h1><p className="error">{error}</p></main>;
  if (!data) return <main className="home"><p>Loading…</p></main>;

  const rep = data.report;

  return (
    <main className="home wide report">
      <h1>Interview report</h1>
      <p className="tagline">
        {data.roleTitle} · {data.candidateName ?? 'candidate'} · {data.status}
      </p>

      {data.status !== 'completed' && (
        <div className="setup-box"><p style={{ margin: 0 }}>Interview not completed yet — check back later.</p></div>
      )}

      {rep && (
        <>
          <div className="setup-box">
            <div>
              <span className={`gov-rec ${REC_STYLE[rep.recommendation] ?? ''}`}>
                AI recommendation: {rep.recommendation}
              </span>
              <span className="time-chip" style={{ marginLeft: 8 }}>overall {rep.overallScore}/5</span>
            </div>
            <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>{rep.summary}</p>
            <p className="setup-hint">
              This is an AI recommendation with evidence. The hiring decision must be made by a human
              reviewer.
            </p>
          </div>

          <h2 style={{ fontSize: '1.1rem', margin: '10px 0 0' }}>Panel scores (independent)</h2>
          {rep.panelScores.map((c, i) => (
            <div key={i} className="setup-box">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '0.9rem' }}>{c.panelist} · {c.focus}</strong>
                <span className="time-chip">{c.score}/5</span>
              </div>
              <div className="score-bar"><div style={{ width: `${(c.score / 5) * 100}%` }} /></div>
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6', lineHeight: 1.5 }}>{c.evidence}</p>
              {c.notes && <p style={{ margin: 0, fontSize: '0.8rem', color: '#d5d8dc' }}>{c.notes}</p>}
            </div>
          ))}

          {rep.candidateFeedback && (
            <div className="setup-box">
              <strong style={{ fontSize: '0.85rem' }}>Feedback shared with the candidate</strong>
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#9aa0a6', lineHeight: 1.5 }}>
                {rep.candidateFeedback.summary}
              </p>
            </div>
          )}

          <h2 style={{ fontSize: '1.1rem', margin: '10px 0 0' }}>
            Integrity signals{' '}
            {rep.integrity.riskLevel && (
              <span
                className={`gov-rec ${
                  rep.integrity.riskLevel === 'clear' ? 'r-on_track'
                  : rep.integrity.riskLevel === 'high' ? 'r-refocus'
                  : 'r-wrap_up'
                }`}
                style={{ fontSize: '0.7rem', verticalAlign: 'middle' }}
              >
                risk: {rep.integrity.riskLevel}
              </span>
            )}
          </h2>
          <div className="setup-box">
            {rep.integrity.flags.length === 0 ? (
              <p style={{ margin: 0, color: '#81c995', fontSize: '0.9rem' }}>No integrity flags.</p>
            ) : (
              <ul className="gov-agenda">
                {rep.integrity.flags.map((f, i) => (
                  <li key={i} style={{ color: '#f2b880' }}>⚠ {f}</li>
                ))}
              </ul>
            )}
            <p className="setup-hint">
              Events: {Object.entries(rep.integrity.counts).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none'}
              {rep.integrity.durationsSec.length > 0 &&
                ` · answer durations (s): ${rep.integrity.durationsSec.join(', ')}`}
            </p>
            <p className="setup-hint">
              Flags are signals for review, never automatic rejection.
            </p>
          </div>
        </>
      )}

      <h2 style={{ fontSize: '1.1rem', margin: '10px 0 0' }}>Transcript</h2>
      {data.turns.map((t, i) => (
        <div key={i} className="setup-box">
          <strong style={{ fontSize: '0.85rem' }}>
            {t.panelist ?? 'Panel'}{t.isFollowUp ? ' (follow-up)' : ''}: {t.question}
          </strong>
          <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.5 }}>{t.answer ?? '(no answer)'}</p>
        </div>
      ))}
    </main>
  );
}
