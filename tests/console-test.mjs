// E2E: recruiter accounts + multi-job console.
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
    if (sys.includes('profile intelligence')) text = JSON.stringify({ fitScore: 55, summary: 's', verifiedSignals: [], declaredUnverified: [], gaps: [] });
    else if (sys.includes('online-assessment questions')) text = JSON.stringify({ questions: [
      { type: 'mcq', section: 'B', prompt: 'q1', options: ['a', 'b'], answerIndex: 0 },
      { type: 'mcq', section: 'B', prompt: 'q2', options: ['a', 'b'], answerIndex: 1 },
    ]});
    else text = '{}';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

// --- Create account ---
const acct = await (await post('/api/recruiters', { orgName: 'Acme Corp' })).json();
check('account created with key', !!acct.accountKey && acct.consolePath.includes('key='));
const accountKey = acct.accountKey;

// --- Console gating ---
check('console wrong key → 403', (await fetch(`${BASE}/api/recruiters/console?key=wrong`)).status === 403);

// empty console
let con = await (await fetch(`${BASE}/api/recruiters/console?key=${accountKey}`)).json();
check('empty console', con.orgName === 'Acme Corp' && con.jobs.length === 0);

// --- Create jobs under the account ---
const job1 = await (await post('/api/jobs', { roleTitle: 'Backend Engineer', jd: 'node', withAssessment: true, accountKey })).json();
const job2 = await (await post('/api/jobs', { roleTitle: 'Data Analyst', jd: 'sql', withAssessment: false, accountKey })).json();
check('jobs created under account', !!job1.id && !!job2.id);

// standalone job (no account) still works
const standalone = await (await post('/api/jobs', { roleTitle: 'Standalone', withAssessment: false })).json();
check('standalone job (no account) works', !!standalone.id);

// invalid accountKey on job create → 403
check('job create with bad accountKey → 403', (await post('/api/jobs', { roleTitle: 'X', accountKey: 'bad' })).status === 403);

// --- Applications to job1 ---
const applyKey1 = new URL('http://x' + job1.applyPath).searchParams.get('key');
for (const name of ['A', 'B', 'C']) {
  await post(`/api/jobs/${job1.id}/apply`, { key: applyKey1, name, email: `${name}@x.com`, links: [], consent: true, resumeText: 'x' });
}
// advance one
const dash = await (await fetch(`${BASE}/api/jobs/${job1.id}/dashboard?key=${job1.recruiterKey}`)).json();
await post(`/api/jobs/${job1.id}/applications/${dash.applications[0].applicationId}/action`, { recruiterKey: job1.recruiterKey, action: 'advance' });

// --- Console aggregation ---
con = await (await fetch(`${BASE}/api/recruiters/console?key=${accountKey}`)).json();
check('console lists both account jobs (not standalone)', con.jobs.length === 2 && !con.jobs.some((j) => j.roleTitle === 'Standalone'));
const j1 = con.jobs.find((j) => j.roleTitle === 'Backend Engineer');
check('console counts applications', j1.totalApplications === 3);
check('console per-stage breakdown', j1.byStage.advanced === 1 && j1.byStage.applied === 2);
check('console provides management links', j1.dashboardPath.includes('/dashboard?key=') && j1.applyPath.includes('/apply/'));
check('newest job first', con.jobs[0].roleTitle === 'Data Analyst');

console.log(`\n${pass} passed, ${fail} failed`);
llm.close();
process.exit(fail ? 1 : 0);
