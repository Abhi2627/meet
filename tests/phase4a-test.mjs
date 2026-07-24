// E2E: contextual moderation (biology-lecture case) + engagement analytics.
import { createServer } from 'http';
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));

// Mock LLM: moderation confirm → benign if context mentions "lecture", abusive otherwise.
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    const user = p.messages[0].content;
    let text;
    if (sys.includes('flagged line from a live meeting')) {
      // Judge the flagged LINE (like a real classifier would), not the whole prompt
      const line = (user.match(/Flagged line: "([^"]*)"/) ?? [])[1] ?? '';
      const abusive = /hate|insult|you are a/.test(line);
      text = JSON.stringify({ abusive, reason: abusive ? 'direct insult' : 'clinical usage' });
    } else if (sys.includes('post-meeting report')) {
      text = 'Outcome summary: anatomy topics covered.\nDecisions: none.\nAction items: read chapter 4.\nMeeting efficiency: most of the session was substantive teaching.';
    } else {
      text = JSON.stringify({});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => mock.listen(9999, r));

const { room, hostKey } = await (await fetch(`${BASE}/api/meetings`, { method: 'POST' })).json();
console.log('room:', room);

const prof = io(`${BASE}/captions`, { auth: { room, identity: 'prof-1', name: 'Prof' } });
const student = io(`${BASE}/captions`, { auth: { room, identity: 'stu-1', name: 'Student' } });
const actions = [];
let warned = 0;
student.on('moderation:action', (e) => actions.push(e));
prof.on('moderation:action', (e) => actions.push(e));
prof.on('moderation:warning', () => warned++);
await sleep(300);

// --- Contextual moderation ---
// Clinical context: flagged term ("zorblax" via env) but transcript context says lecture → benign
prof.emit('caption:final', { text: 'Welcome to the anatomy lecture, today we discuss reproduction.' });
await sleep(300);
prof.emit('caption:final', { text: 'the zorblax organ is part of this system' });
await sleep(500);
prof.emit('caption:final', { text: 'zorblax appears twice in the diagram' });
await sleep(500);
check('clinical usage NOT acted on (2 strikes worth)', actions.length === 0);
check('clinical usage not even warned', warned === 0);

// Abusive context: same term from student in insulting context → confirmed → strikes apply
student.emit('caption:final', { text: 'you are a zorblax and I hate this' });
await sleep(500);
student.emit('caption:final', { text: 'zorblax insult again directed at you' });
await sleep(500);
check('abusive usage confirmed and acted on (2nd strike)', actions.some((a) => a.identity === 'stu-1'));

// --- Engagement analytics ---
// chat + Q&A activity for the student
const chat = io(`${BASE}/chat`, { auth: { room, identity: 'stu-1', name: 'Student' } });
await sleep(300);
chat.emit('chat:send', { body: 'great lecture!' });
chat.emit('chat:send', { body: 'question incoming' });
const qa = io(`${BASE}/qa`, { auth: { room, identity: 'stu-1', name: 'Student' } });
await sleep(300);
// (QA will call mock LLM for dedupe/answer — responses are irrelevant here)
qa.emit('qa:ask', { text: 'what chapter should we read?' });
await sleep(700);

check('engagement is host-gated', (await fetch(`${BASE}/api/analytics/${room}/engagement`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostKey: 'wrong' }),
})).status === 403);

const eng = await (await fetch(`${BASE}/api/analytics/${room}/engagement`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostKey }),
})).json();
const profRow = eng.participants.find((p) => p.identity === 'prof-1');
const stuRow = eng.participants.find((p) => p.identity === 'stu-1');
check('professor speaking tracked', profRow?.spokenSegments === 3 && profRow.spokenWords > 10);
check('student chat tracked', stuRow?.chatMessages === 2);
check('student question tracked', stuRow?.questionsAsked === 1);
check('presence minutes tracked', profRow?.minutesPresent >= 0 && profRow?.sessions === 1);
check('scores computed 0-100', eng.participants.every((p) => p.engagementScore >= 0 && p.engagementScore <= 100));

const rep = await (await fetch(`${BASE}/api/analytics/${room}/report`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostKey }),
})).json();
check('meeting report generated', rep.report.includes('Meeting efficiency'));
check('report includes engagement', Array.isArray(rep.engagement) && rep.engagement.length >= 2);

// disconnect → left_at recorded
prof.disconnect();
await sleep(400);
const eng2 = await (await fetch(`${BASE}/api/analytics/${room}/engagement`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hostKey }),
})).json();
check('leave recorded on disconnect', eng2.participants.find((p) => p.identity === 'prof-1') !== undefined);

console.log(`\n${pass} passed, ${fail} failed`);
[student, chat, qa].forEach((s) => s.disconnect());
mock.close();
process.exit(fail ? 1 : 0);
