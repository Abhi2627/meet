import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

export default function ApplyPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const key = params.get('key') ?? '';

  const [roleTitle, setRoleTitle] = useState('');
  const [jd, setJd] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [linksText, setLinksText] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusPath, setStatusPath] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/jobs/${id}/meta?key=${encodeURIComponent(key)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? 'invalid link');
        setRoleTitle(d.roleTitle);
        setJd(d.jd);
      })
      .catch((e) => setError(e.message));
  }, [id, key]);

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const links = linksText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((url) => ({ url }));
      const res = await fetch(`/api/jobs/${id}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, name, email, links, consent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'application failed');
      setStatusPath(data.statusPath);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (statusPath) {
    const url = window.location.origin + statusPath;
    return (
      <main className="home wide">
        <h1>Application submitted</h1>
        <p className="tagline">{roleTitle}</p>
        <div className="setup-box">
          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>
            Your profile analysis is complete. Track your application — including assessment and
            interview invitations, and the outcome — at your personal status link. Outcomes appear
            there instantly; you will never wait months for an answer.
          </p>
          <label>
            Your status link (save it!)
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </label>
        </div>
        <a href={statusPath}><button>Open my status page</button></a>
      </main>
    );
  }

  return (
    <main className="home wide">
      <h1>Apply: {roleTitle || '…'}</h1>
      {jd && <p className="tagline" style={{ whiteSpace: 'pre-wrap' }}>{jd.slice(0, 600)}</p>}
      <label>
        Full name *
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      </label>
      <label>
        Email *
        <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={200} />
      </label>
      <label>
        Profile links — one per line (GitHub, LinkedIn, LeetCode, Codeforces, portfolio, …)
        <textarea
          value={linksText}
          onChange={(e) => setLinksText(e.target.value)}
          rows={4}
          placeholder={'https://github.com/yourname\nhttps://linkedin.com/in/yourname\nhttps://leetcode.com/yourname'}
        />
      </label>
      <div className="setup-box">
        <label style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3 }} />
          <span style={{ fontSize: '0.85rem', lineHeight: 1.5 }}>
            I authorize the review of the public profiles I've linked above for the purpose of
            evaluating this application. Only publicly available information is used; GitHub data
            is verified via its public API, other platforms are recorded as declared. A human
            reviews every decision. *
          </span>
        </label>
      </div>
      <button onClick={apply} disabled={busy || !consent || !name.trim() || !email.trim()}>
        {busy ? 'Analyzing profile…' : 'Submit application'}
      </button>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
