// E2E: notification outbox — event per stage, webhook delivery, feed, gating.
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
    if (sys.includes('profile intelligence')) text = JSON.stringify({ fitScore: 60, summary: 's', verifiedSignals: [], declaredUnverified: [], gaps: [] });
    else if (sys.includes('online-assessment questions')) text = JSON.stringify({ questions: [
      { type: 'mcq', section: 'B', prompt: 'q1', options: ['a', 'b'], answerIndex: 0 },
      { type: 'mcq', section: 'B', prompt: 'q2', options: ['a', 'b'], answerIndex: 1 },
    ]});
    else if (sys.includes('questions for an AI interview PANEL')) text = JSON.stringify({ questions: [{ text: 'Q?', panelist: 'Panelist A' }] });
    else text = '{}';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

// Webhook receiver to prove delivery
const received = [];
const hook = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => { received.push(JSON.parse(b)); res.writeHead(200); res.end('ok'); });
});
await new Promise((r) => hook.listen(9998, r));

const job = await (await post('/api/jobs', { roleTitle: 'Engineer', jd: 'x', withAssessment: true })).json();
const jobId = job.id;
const applyKey = new URL('http://x' + job.applyPath).searchParams.get('key');
const recruiterKey = job.recruiterKey;

const app = await (await post(`/api/jobs/${jobId}/apply`, {
  key: applyKey, name: 'Dev', email: 'dev@x.com', links: [], consent: true, resumeText: 'engineer',
})).json();
const appId = app.applicationId;
const statusKey = new URL('http://x' + app.statusPath).searchParams.get('key');

// apply → 'applied' notification (delivered to webhook)
check('applied notification delivered to webhook', received.some((n) => n.kind === 'applied'));

const act = (action, reason) => post(`/api/jobs/${jobId}/applications/${appId}/action`, { recruiterKey, action, reason });
await act('invite_oa');
await act('invite_interview');
await act('advance');

// feed gating
check('feed wrong key → 403', (await fetch(`${BASE}/api/jobs/applications/${appId}/notifications?key=w`)).status === 403);

const feed = await (await fetch(`${BASE}/api/jobs/applications/${appId}/notifications?key=${statusKey}`)).json();
check('feed has 4 notifications', feed.length === 4);
check('feed ordered by time', feed.map((n) => n.kind).join(',') === 'applied,oa_invited,interview_invited,advanced');
check('oa notification has action url', feed.find((n) => n.kind === 'oa_invited').actionUrl.includes('/assessment/'));
check('interview notification has action url', feed.find((n) => n.kind === 'interview_invited').actionUrl.includes('/interview/'));
check('advance notification (no url) delivered', feed.find((n) => n.kind === 'advanced')?.subject.includes('Good news'));
check('all delivered via webhook', feed.every((n) => n.delivery === 'delivered'));
check('webhook received all 4', received.filter((n) => n.jobId === jobId).length === 4);

// second application: reject path
const app2 = await (await post(`/api/jobs/${jobId}/apply`, {
  key: applyKey, name: 'D2', email: 'd2@x.com', links: [], consent: true,
})).json();
await post(`/api/jobs/${jobId}/applications/${app2.applicationId}/action`, { recruiterKey, action: 'reject', reason: 'profile_fit' });
const feed2 = await (await fetch(`${BASE}/api/jobs/applications/${app2.applicationId}/notifications?key=${new URL('http://x' + app2.statusPath).searchParams.get('key')}`)).json();
check('rejected candidate gets notification with reason', feed2.some((n) => n.kind === 'rejected' && n.body.includes('alignment between your experience')));

console.log(`\n${pass} passed, ${fail} failed`);
llm.close(); hook.close();
process.exit(fail ? 1 : 0);
