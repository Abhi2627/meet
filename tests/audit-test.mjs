// E2E: compliance/bias-audit export — funnel metrics, anonymization, CSV, gating.
import { createServer } from 'http';

const BASE = 'http://localhost:5100';
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));
const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const llm = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    let text;
    if (sys.includes('profile intelligence')) {
      // fit score varies by resume content so we get a distribution
      const hi = p.messages[0].content.includes('senior');
      text = JSON.stringify({ fitScore: hi ? 85 : 30, summary: 's', verifiedSignals: [], declaredUnverified: [], gaps: [] });
    } else if (sys.includes('online-assessment questions')) {
      text = JSON.stringify({ questions: [
        { type: 'mcq', section: 'B', prompt: 'q1', options: ['a', 'b'], answerIndex: 0 },
        { type: 'mcq', section: 'B', prompt: 'q2', options: ['a', 'b'], answerIndex: 1 },
      ] });
    } else {
      text = JSON.stringify({});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

const job = await (await post('/api/jobs', { roleTitle: 'Engineer', jd: 'x', withAssessment: true })).json();
const jobId = job.id;
const applyKey = new URL('http://x' + job.applyPath).searchParams.get('key');
const recruiterKey = job.recruiterKey;

// 3 applicants: 1 senior (hi fit), 2 junior (lo fit)
const apps = [];
for (const [name, resume] of [['A', 'senior engineer'], ['B', 'junior'], ['C', 'junior']]) {
  const a = await (await post(`/api/jobs/${jobId}/apply`, {
    key: applyKey, name, email: `${name}@x.com`, links: [], consent: true, resumeText: resume,
  })).json();
  apps.push(a.applicationId);
}

const act = (appId, action, reason) => post(`/api/jobs/${jobId}/applications/${appId}/action`, { recruiterKey, action, reason });
// A → interview → advance; B → OA invite → reject at oa; C → reject at applied
await act(apps[0], 'invite_interview');
await act(apps[0], 'advance');
await act(apps[1], 'invite_oa');
await act(apps[1], 'reject', 'assessment_score');
await act(apps[2], 'reject', 'profile_fit');

// --- Gating ---
check('audit wrong key → 403', (await fetch(`${BASE}/api/jobs/${jobId}/audit?key=w`)).status === 403);

// --- JSON export ---
const audit = await (await fetch(`${BASE}/api/jobs/${jobId}/audit?key=${recruiterKey}`)).json();
check('total applications counted', audit.funnel.totalApplications === 3);
check('reached-stage: all applied', audit.funnel.reachedStage.applied === 3);
check('reached-stage: 1 advanced', audit.funnel.reachedStage.advanced === 1);
check('reached-stage: 1 interview_invited', audit.funnel.reachedStage.interview_invited === 1);
check('rejected-at: oa 1, applied 1', audit.funnel.rejectedAtStage.oa_invited === 1 && audit.funnel.rejectedAtStage.applied === 1);
check('pass-through to human rounds = 33.3%', audit.funnel.passThroughRate.to_human_rounds === 33.3);
check('fit score distribution', audit.fitScore.count === 3 && audit.fitScore.max === 85 && audit.fitScore.min === 30);
check('fit buckets populated', audit.fitScore.buckets['81-100'] === 1 && audit.fitScore.buckets['21-40'] === 2);

// --- Anonymization ---
const auditStr = JSON.stringify(audit);
check('no candidate names in export', !auditStr.includes('"A"') || !auditStr.includes('senior engineer'));
check('no emails in export', !auditStr.includes('@x.com'));
check('decision log uses application refs', audit.decisionLog.every((d) => d.applicationRef.startsWith('app-')));
check('decision log has stage transitions', audit.decisionLog.find((d) => d.stage === 'advanced').events.length >= 2);

// --- CSV export ---
const csvRes = await fetch(`${BASE}/api/jobs/${jobId}/audit?key=${recruiterKey}&format=csv`);
check('CSV content-type', csvRes.headers.get('content-type')?.includes('text/csv'));
const csv = await csvRes.text();
const lines = csv.trim().split('\n');
check('CSV header + 3 rows', lines.length === 4 && lines[0].includes('application_ref'));
check('CSV has fit scores', csv.includes('85') && csv.includes('30'));
check('CSV has no candidate names', !csv.includes('senior engineer') && !csv.includes('@x.com'));

console.log(`\n${pass} passed, ${fail} failed`);
llm.close();
process.exit(fail ? 1 : 0);
