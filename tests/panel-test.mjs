// E2E: company-focused funnel v2 — resume privacy wall, AI panel interview
// with independent scoring, full candidate feedback, human round + fairness observer.
import { createServer } from 'http';
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));
const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Mock LLM
const llm = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    const user = p.messages[0].content;
    let text;
    if (sys.includes('profile intelligence')) {
      const hasResume = user.includes('built a payments api at acme');
      text = JSON.stringify({
        fitScore: hasResume ? 78 : 40,
        summary: hasResume ? 'Resume claims align with role.' : 'Sparse evidence.',
        verifiedSignals: [],
        declaredUnverified: ['leetcode profile declared'],
        gaps: ['claims payments API — verify in interview'],
      });
    } else if (sys.includes('questions for an AI interview PANEL')) {
      const names = [...user.matchAll(/- (Panelist \w+):/g)].map((m) => m[1]);
      text = JSON.stringify({ questions: names.slice(0, 4).map((n, i) => ({ text: `PQ${i + 1} from ${n}?`, panelist: n })) });
    } else if (sys.includes('on an interview panel')) {
      text = JSON.stringify({ action: 'next' });
    } else if (/You are Panelist \w+, an interview panelist/.test(sys)) {
      const name = sys.match(/You are (Panelist \w+)/)[1];
      const score = { 'Panelist A': 5, 'Panelist B': 4, 'Panelist C': 3, 'Panelist D': 4 }[name] ?? 3;
      text = JSON.stringify({ score, evidence: `said "payments api" (${name})`, notes: `${name} notes` });
    } else if (sys.includes('aggregate an interview panel')) {
      text = JSON.stringify({
        recommendation: 'advance',
        summary: 'Consistent panel signal.',
        candidateFeedback: {
          summary: 'You explained your work clearly.',
          strengths: ['clear communication', 'real project ownership'],
          improvements: ['add measurable outcomes', 'practice system-design breadth'],
        },
      });
    } else if (sys.includes('fairness observer')) {
      const biased = user.includes('are you planning to have children');
      text = JSON.stringify({
        interviewerFlags: biased ? ['asked "are you planning to have children" — protected characteristic'] : [],
        candidateFlags: [],
        overall: biased ? 'concerns' : 'fair',
        notes: biased ? 'Interviewer asked a prohibited personal question.' : 'Session appears fair.',
      });
    } else if (sys.includes('online-assessment questions')) {
      text = JSON.stringify({ questions: [
        { type: 'mcq', section: 'Basics', prompt: 'Q?', options: ['a', 'b'], answerIndex: 0 },
        { type: 'text', section: 'Basics', prompt: 'Explain', expected: 'stuff' },
      ]});
    } else {
      text = JSON.stringify({});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

// --- Job + apply with resume ---
const job = await (await post('/api/jobs', { roleTitle: 'Backend Engineer', jd: 'Node', withAssessment: true })).json();
const jobId = job.id;
const applyKey = new URL('http://x' + job.applyPath).searchParams.get('key');
const recruiterKey = job.recruiterKey;

const app1 = await (await post(`/api/jobs/${jobId}/apply`, {
  key: applyKey, name: 'Priya K', email: 'priya@x.com',
  links: [{ url: 'https://leetcode.com/priyak' }],
  consent: true,
  resumeText: 'built a payments api at acme corp, 3 years node.js',
})).json();
check('apply with resume accepted', !!app1.applicationId);
const s1key = new URL('http://x' + app1.statusPath).searchParams.get('key');

// --- Privacy wall ---
let dash = await (await fetch(`${BASE}/api/jobs/${jobId}/dashboard?key=${recruiterKey}`)).json();
let row = dash.applications[0];
check('resume influenced fit score', row.profileReport.fitScore === 78);
check('WALL: email hidden pre-advance', row.email === null && row.contactLocked === true);
check('WALL: links hidden pre-advance', row.links.length === 0);
check('WALL: declared-unverified (raw links) hidden', !JSON.stringify(row.profileReport).includes('leetcode'));
check('WALL: resume never in dashboard payload', !JSON.stringify(dash).includes('acme corp'));

// --- Panel interview ---
const act = (action, reason) => post(`/api/jobs/${jobId}/applications/${app1.applicationId}/action`, { recruiterKey, action, reason });
const iv = await (await act('invite_interview')).json();
const ivId = iv.interviewPath.split('/interview/')[1].split('?')[0];
const ivKey = new URL('http://x' + iv.interviewPath).searchParams.get('key');

const meta = await (await fetch(`${BASE}/api/interviews/${ivId}/meta?key=${ivKey}`)).json();
check('panel of 4 in meta', meta.panel.length === 4);

const sock = io(`${BASE}/interview`, { auth: { interviewId: ivId, candidateKey: ivKey, name: 'Priya K' } });
const events = [];
sock.on('interview:question', (q) => events.push({ type: 'q', ...q }));
sock.on('interview:completed', (d) => events.push({ type: 'done', ...d }));
await sleep(300);
sock.emit('interview:start');
await sleep(500);
check('question attributed to panelist', events[0]?.panelist?.startsWith('Panelist') && !!events[0]?.panelistFocus);

// answer all 4 panel questions
for (let i = 0; i < 4; i++) {
  sock.emit('interview:answer', { text: `answer ${i + 1} about my payments api work` });
  await sleep(700);
}
const done = events.find((e) => e.type === 'done');
check('interview completed', !!done);
check('turn-taking across panelists', new Set(events.filter((e) => e.type === 'q').map((e) => e.panelist)).size === 4);

// --- Full-disclosure candidate feedback ---
check('candidate sees overall score', done.overallScore === 4);
check('candidate sees all 4 panel scores', done.panelScores?.length === 4 && done.panelScores.some((s) => s.score === 5));
check('candidate gets improvement plan', done.feedback?.improvements?.length === 2);
check('no integrity data leaked to candidate', !JSON.stringify(done).includes('integrity'));

// recruiter report: independent panel scores + aggregate
const report = await (await fetch(`${BASE}/api/interviews/${ivId}/report?key=${iv.reportPath.split('key=')[1]}`)).json();
check('recruiter sees per-panelist evidence', report.report.panelScores.every((s) => s.evidence.includes('payments')));
check('aggregate is mean of panel', report.report.overallScore === 4);

// --- Human round + fairness observer ---
check('human round requires advanced stage', (await post(`/api/jobs/${jobId}/applications/${app1.applicationId}/human-round`, { recruiterKey })).status === 400);
await act('advance');

dash = await (await fetch(`${BASE}/api/jobs/${jobId}/dashboard?key=${recruiterKey}`)).json();
row = dash.applications[0];
check('WALL unlocks after advance (email + links)', row.email === 'priya@x.com' && row.links.length === 1);

const hr = await (await post(`${'/api/jobs/'}${jobId}/applications/${app1.applicationId}/human-round`, { recruiterKey })).json();
check('human round room created', hr.room?.startsWith('meet-'));
const status = await (await fetch(`${BASE}/api/jobs/applications/${app1.applicationId}/status?key=${s1key}`)).json();
check('candidate sees human round room', status.humanRoundRoom === hr.room);

// simulate the human interview with a biased interviewer question (captions)
const capI = io(`${BASE}/captions`, { auth: { room: hr.room, identity: 'int-1', name: 'Interviewer' } });
const capC = io(`${BASE}/captions`, { auth: { room: hr.room, identity: 'cand-1', name: 'Priya' } });
await sleep(300);
capI.emit('caption:final', { text: 'tell me about your payments project' });
capC.emit('caption:final', { text: 'I built it with node and postgres' });
capI.emit('caption:final', { text: 'are you planning to have children soon' });
await sleep(500);

const fr = await (await post(`/api/jobs/${jobId}/applications/${app1.applicationId}/human-round/report`, { recruiterKey })).json();
check('fairness observer flags interviewer bias', fr.report.overall === 'concerns' && fr.report.interviewerFlags.length === 1);
check('candidate not falsely flagged', fr.report.candidateFlags.length === 0);

// resume-extract endpoint (text file path)
const fd = new FormData();
fd.append('file', new Blob(['my plain text resume'], { type: 'text/plain' }), 'resume.txt');
const ext = await (await fetch(`${BASE}/api/jobs/resume-extract`, { method: 'POST', body: fd })).json();
check('resume-extract works for text files', ext.resumeText === 'my plain text resume');

console.log(`\n${pass} passed, ${fail} failed`);
sock.disconnect(); capI.disconnect(); capC.disconnect();
llm.close();
process.exit(fail ? 1 : 0);
