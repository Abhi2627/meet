// E2E: camera proctoring integrity — event ingestion, thresholds, risk levels.
import { createServer } from 'http';
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));
const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Mock LLM: single-question interview, panel scoring
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    let text;
    if (sys.includes('questions for an AI interview PANEL')) {
      text = JSON.stringify({ questions: [{ text: 'Q1?', panelist: 'Panelist A' }] });
    } else if (sys.includes('on an interview panel')) {
      text = JSON.stringify({ action: 'next' });
    } else if (/You are Panelist/.test(sys)) {
      text = JSON.stringify({ score: 4, evidence: 'ok', notes: 'n' });
    } else if (sys.includes('aggregate an interview panel')) {
      text = JSON.stringify({ recommendation: 'advance', summary: 's', candidateFeedback: { summary: 's', strengths: [], improvements: [] } });
    } else {
      text = JSON.stringify({});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => mock.listen(9999, r));

async function runInterview(events) {
  const iv = await (await post('/api/interviews', { roleTitle: 'Engineer', questions: ['Q1?'], panel: [{ name: 'Panelist A', focus: 'Tech' }] })).json();
  const ck = iv.candidatePath ? new URL('http://x' + iv.candidatePath).searchParams.get('key') : null;
  // create() via /api/interviews returns candidatePath? No — controller returns id/recruiterKey/candidatePath
  const candidateKey = new URL('http://x' + iv.candidatePath).searchParams.get('key');
  const rk = new URL('http://x' + iv.reportPath).searchParams.get('key');
  const sock = io(`${BASE}/interview`, { auth: { interviewId: iv.id, candidateKey, name: 'C' } });
  const evs = [];
  sock.on('interview:question', (q) => evs.push(q));
  let done = false;
  sock.on('interview:completed', () => (done = true));
  await sleep(300);
  sock.emit('interview:start');
  await sleep(400);
  for (const e of events) sock.emit('integrity:event', e);
  await sleep(200);
  sock.emit('interview:answer', { text: 'my answer to the question' });
  await sleep(600);
  sock.disconnect();
  const report = await (await fetch(`${BASE}/api/interviews/${iv.id}/report?key=${rk}`)).json();
  return report.report.integrity;
}

// 1. Clean interview → clear
let integ = await runInterview([]);
check('clean interview → risk clear', integ.riskLevel === 'clear' && integ.flags.length === 0);

// 2. Multiple faces (>=2) → flagged, medium+
integ = await runInterview([{ type: 'multiple_faces' }, { type: 'multiple_faces' }]);
check('multiple faces flagged', integ.flags.some((f) => f.includes('another person')));
check('multiple faces → medium risk', integ.riskLevel === 'medium');

// 3. Below threshold (1 multiple_faces, 3 no_face) → not flagged
integ = await runInterview([{ type: 'multiple_faces' }, { type: 'no_face' }, { type: 'no_face' }, { type: 'no_face' }]);
check('sub-threshold camera events not flagged', integ.riskLevel === 'clear');

// 4. no_face >=4 → flagged low
integ = await runInterview([{ type: 'no_face' }, { type: 'no_face' }, { type: 'no_face' }, { type: 'no_face' }]);
check('sustained off-camera flagged', integ.flags.some((f) => f.includes('off-camera')) && integ.riskLevel === 'low');

// 5. second_voice → flagged
integ = await runInterview([{ type: 'second_voice' }]);
check('second voice flagged', integ.flags.some((f) => f.includes('second voice')));

// 6. camera_denied → flagged
integ = await runInterview([{ type: 'camera_denied' }]);
check('camera denied flagged', integ.flags.some((f) => f.includes('camera access was denied')));

// 7. combined high risk: multiple_faces + second_voice → high
integ = await runInterview([{ type: 'multiple_faces' }, { type: 'multiple_faces' }, { type: 'second_voice' }]);
check('combined serious signals → high risk', integ.riskLevel === 'high');

// 8. unknown event types ignored
integ = await runInterview([{ type: 'made_up_camera_event' }, { type: 'made_up_camera_event' }]);
check('unknown proctor events ignored', integ.riskLevel === 'clear' && !('made_up_camera_event' in integ.counts));

console.log(`\n${pass} passed, ${fail} failed`);
mock.close();
process.exit(fail ? 1 : 0);
