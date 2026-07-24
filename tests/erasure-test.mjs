// E2E: candidate data rights — data summary, erasure purges PII, audit retained.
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
    if (sys.includes('profile intelligence')) text = JSON.stringify({ fitScore: 72, summary: 'strong node dev at acme', verifiedSignals: ['repo x'], declaredUnverified: [], gaps: [] });
    else text = '{}';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

const job = await (await post('/api/jobs', { roleTitle: 'Engineer', jd: 'x', withAssessment: false })).json();
const jobId = job.id;
const applyKey = new URL('http://x' + job.applyPath).searchParams.get('key');
const recruiterKey = job.recruiterKey;

const app = await (await post(`/api/jobs/${jobId}/apply`, {
  key: applyKey, name: 'Priya Kumar', email: 'priya@example.com',
  links: [{ url: 'https://github.com/priya' }], consent: true, resumeText: 'built payments at acme corp',
})).json();
const appId = app.applicationId;
const statusKey = new URL('http://x' + app.statusPath).searchParams.get('key');

// advance so there's a decision to retain
await post(`/api/jobs/${jobId}/applications/${appId}/action`, { recruiterKey, action: 'advance' });

// --- Data summary ---
check('data summary wrong key → 403', (await fetch(`${BASE}/api/jobs/applications/${appId}/data?key=w`)).status === 403);
let summary = await (await fetch(`${BASE}/api/jobs/applications/${appId}/data?key=${statusKey}`)).json();
check('summary shows held PII', summary.erased === false && summary.held.name && summary.held.email && summary.held.resume && summary.held.profileLinks === 1);

// --- Before erasure: recruiter can see (advanced → unlocked) PII ---
let dash = await (await fetch(`${BASE}/api/jobs/${jobId}/dashboard?key=${recruiterKey}`)).json();
check('recruiter sees name before erasure', dash.applications[0].name === 'Priya Kumar');

// --- Erasure ---
check('erase wrong key → 403', (await post(`/api/jobs/applications/${appId}/erase`, { key: 'w' })).status === 403);
const er = await (await post(`/api/jobs/applications/${appId}/erase`, { key: statusKey })).json();
check('erasure ok', er.erased === true);

// --- After erasure ---
summary = await (await fetch(`${BASE}/api/jobs/applications/${appId}/data?key=${statusKey}`)).json();
check('summary reflects erased', summary.erased === true);

dash = await (await fetch(`${BASE}/api/jobs/${jobId}/dashboard?key=${recruiterKey}`)).json();
const row = dash.applications[0];
check('recruiter name tombstoned', row.name === '[erased]');
check('recruiter email purged', !row.email || row.email === '[erased]');
check('links purged', row.links.length === 0);
check('no raw resume anywhere in dashboard', !JSON.stringify(dash).includes('acme corp'));
check('no verified-signal PII retained', !JSON.stringify(dash).includes('repo x'));

// --- Audit trail retained (anonymized) ---
const audit = await (await fetch(`${BASE}/api/jobs/${jobId}/audit?key=${recruiterKey}`)).json();
check('audit still counts the application', audit.funnel.totalApplications === 1);
check('audit retains fit score (anonymized)', audit.fitScore.count === 1 && audit.fitScore.mean === 72);
check('audit decision log retained', audit.decisionLog[0].applicationRef === appId && audit.decisionLog[0].events.some((e) => e.note.includes('right to erasure')));
check('audit has no candidate name', !JSON.stringify(audit).includes('Priya'));

// --- Notifications purged ---
const feed = await (await fetch(`${BASE}/api/jobs/applications/${appId}/notifications?key=${statusKey}`)).json();
check('notification bodies purged', feed.every((n) => n.body === '[erased]'));

// --- Idempotent ---
const again = await (await post(`/api/jobs/applications/${appId}/erase`, { key: statusKey })).json();
check('erasure idempotent', again.alreadyErased === true);

console.log(`\n${pass} passed, ${fail} failed`);
llm.close();
process.exit(fail ? 1 : 0);
