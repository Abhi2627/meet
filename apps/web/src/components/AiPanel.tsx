import { useMemo, useState } from 'react';
import { useQa, Question } from '../hooks/useQa';
import { api, GovernanceReport, ParticipantEngagement } from '../api';

interface Props {
  room: string;
  identity: string;
  name: string;
  hostKey?: string;
  isHost: boolean;
  joinedAt: string; // ISO — "catch me up" summarizes from here
  agenda: string[];
}

const REC_LABEL: Record<GovernanceReport['recommendation'], string> = {
  on_track: 'On track',
  wrap_up: 'Consider wrapping up',
  extend: 'Worth extending',
  refocus: 'Discussion has drifted — refocus',
};

const AGENDA_ICON = { done: '✓', in_progress: '›', not_started: '○' } as const;

async function fetchSummary(room: string, since?: string): Promise<string> {
  const res = await fetch(`/api/ai/${room}/summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(since ? { since } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message ?? 'Summary failed');
  return data.summary as string;
}

const STATUS_LABEL: Record<Question['status'], string> = {
  open: 'Thinking…',
  ai_answered: 'AI',
  escalated: 'Waiting for host',
  host_answered: 'Host',
  duplicate: 'Duplicate',
};

export default function AiPanel({ room, identity, name, hostKey, isHost, joinedAt, agenda }: Props) {
  const { questions, ask, hostAnswer } = useQa(room, identity, name, hostKey);
  const [draft, setDraft] = useState('');
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [hostDraft, setHostDraft] = useState('');
  const [gov, setGov] = useState<GovernanceReport | null>(null);
  const [govBusy, setGovBusy] = useState(false);
  const [govError, setGovError] = useState<string | null>(null);
  const [eng, setEng] = useState<ParticipantEngagement[] | null>(null);
  const [engReport, setEngReport] = useState<string | null>(null);
  const [engBusy, setEngBusy] = useState(false);

  const visible = useMemo(() => questions.filter((q) => q.status !== 'duplicate'), [questions]);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);

  async function getSummary(since?: string) {
    setSummaryBusy(true);
    setSummaryError(null);
    try {
      setSummary(await fetchSummary(room, since));
    } catch (e) {
      setSummaryError((e as Error).message);
    } finally {
      setSummaryBusy(false);
    }
  }

  function submitQuestion() {
    const text = draft.trim();
    if (!text) return;
    ask(text);
    setDraft('');
  }

  function submitHostAnswer(id: string) {
    const text = hostDraft.trim();
    if (!text) return;
    hostAnswer(id, text);
    setAnswering(null);
    setHostDraft('');
  }

  async function checkProgress() {
    if (!hostKey) return;
    setGovBusy(true);
    setGovError(null);
    try {
      setGov(await api.governance(room, hostKey));
    } catch (e) {
      setGovError((e as Error).message);
    } finally {
      setGovBusy(false);
    }
  }

  async function loadEngagement(withReport: boolean) {
    if (!hostKey) return;
    setEngBusy(true);
    try {
      if (withReport) {
        const r = await api.meetingReport(room, hostKey);
        setEng(r.engagement);
        setEngReport(r.report);
      } else {
        const r = await api.engagement(room, hostKey);
        setEng(r.participants);
      }
    } catch (e) {
      setEngReport((e as Error).message);
    } finally {
      setEngBusy(false);
    }
  }

  return (
    <div className="ai-panel">
      <div className="panel-title">AI co-host</div>

      {isHost && (
        <div className="gov-section">
          <div className="ai-actions">
            <button disabled={engBusy} onClick={() => loadEngagement(false)}>
              {engBusy ? 'Working…' : 'Engagement'}
            </button>
            <button disabled={engBusy} onClick={() => loadEngagement(true)}>
              Meeting report
            </button>
          </div>
          {eng && (
            <div className="eng-table">
              {eng.map((p) => (
                <div key={p.identity} className="eng-row">
                  <span className="p-name" title={p.identity}>{p.name}</span>
                  <span className="eng-stats">
                    {p.minutesPresent}m · {p.spokenWords}w · {p.chatMessages}💬 · {p.questionsAsked}?
                  </span>
                  <span className="eng-score"><span style={{ width: `${p.engagementScore}%` }} /></span>
                </div>
              ))}
            </div>
          )}
          {engReport && <div className="ai-summary-text">{engReport}</div>}
        </div>
      )}

      {isHost && agenda.length > 0 && (
        <div className="gov-section">
          <div className="ai-actions">
            <button disabled={govBusy} onClick={checkProgress}>
              {govBusy ? 'Checking…' : 'Check agenda progress'}
            </button>
          </div>
          {govError && <p className="error">{govError}</p>}
          {gov && (
            <div className="gov-report">
              <div className={`gov-rec r-${gov.recommendation}`}>{REC_LABEL[gov.recommendation]}</div>
              <div className="gov-note">{gov.note}</div>
              <ul className="gov-agenda">
                {gov.agendaStatus.map((a, i) => (
                  <li key={i} className={`a-${a.status}`}>
                    <span className="a-icon">{AGENDA_ICON[a.status]}</span> {a.item}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="ai-summary">
        <div className="ai-actions">
          <button disabled={summaryBusy} onClick={() => getSummary()}>
            {summaryBusy ? 'Working…' : 'Summarize meeting'}
          </button>
          <button disabled={summaryBusy} onClick={() => getSummary(joinedAt)}>
            Catch me up
          </button>
        </div>
        {summaryError && <p className="error">{summaryError}</p>}
        {summary && <div className="ai-summary-text">{summary}</div>}
      </div>

      <div className="panel-title">Q&amp;A</div>
      <div className="qa-list">
        {visible.length === 0 && <div className="lobby-empty">No questions yet — ask anything.</div>}
        {visible.map((q) => (
          <div key={q.id} className="qa-item">
            <div className="chat-meta">
              <span className="chat-sender">{q.askerId === identity ? 'You' : q.askerName}</span>
              {q.askCount > 1 && <span className="qa-count">×{q.askCount}</span>}
              <span className={`qa-status s-${q.status}`}>{STATUS_LABEL[q.status]}</span>
            </div>
            <div className="chat-body">{q.text}</div>
            {q.answer && (
              <div className={`qa-answer ${q.answerSource === 'ai' ? 'from-ai' : 'from-host'}`}>
                <strong>{q.answerSource === 'ai' ? 'AI:' : 'Host:'}</strong> {q.answer}
              </div>
            )}
            {isHost && q.status === 'escalated' && (
              answering === q.id ? (
                <div className="chat-input" style={{ padding: '6px 0 0' }}>
                  <input
                    value={hostDraft}
                    onChange={(e) => setHostDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitHostAnswer(q.id)}
                    placeholder="Your answer…"
                    autoFocus
                  />
                  <button onClick={() => submitHostAnswer(q.id)}>Send</button>
                </div>
              ) : (
                <div className="chat-actions" style={{ opacity: 1 }}>
                  <button onClick={() => { setAnswering(q.id); setHostDraft(''); }}>Answer</button>
                </div>
              )
            )}
            {q.duplicateOf && byId.get(q.duplicateOf)?.answer && (
              <div className="chat-quote">Already answered above</div>
            )}
          </div>
        ))}
      </div>

      <div className="chat-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submitQuestion()}
          placeholder="Ask a question…"
          maxLength={2000}
        />
        <button onClick={submitQuestion}>Ask</button>
      </div>
    </div>
  );
}
