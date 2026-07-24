// E2E Phase 2: summary + Q&A pipeline against a mock Anthropic-shaped LLM.
// The mock inspects the prompt to decide its reply, letting us exercise:
// AI answer (confident), escalation (unconfident), dedupe, host answer, summary.
import { createServer } from 'http';
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));

// ---- Mock LLM (Anthropic messages API shape) ----
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const payload = JSON.parse(body);
    const user = payload.messages[0].content;
    const system = payload.system ?? '';
    let text;

    if (system.includes('deduplicate')) {
      // Mark as duplicate when the new question mentions "deadline" AND an existing one does too
      const m = user.match(/NEW: "(.*?)"/);
      const isDupCase = m && /deadline again/i.test(m[1]);
      const existingId = (user.match(/^([0-9a-f-]{36}): .*deadline/im) ?? [])[1];
      text = JSON.stringify({ duplicate_of: isDupCase && existingId ? existingId : null });
    } else if (system.includes('answering an audience question')) {
      if (user.includes('quantum')) {
        text = JSON.stringify({ confident: false, answer: '' }); // force escalation
      } else {
        text = JSON.stringify({ confident: true, answer: 'The deadline is Friday, as Abhay said.' });
      }
    } else {
      text = 'Overview: the team discussed the launch. Decisions: ship Friday (Abhay).';
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => mock.listen(9999, r));

// ---- Setup room + transcript ----
const { room, hostKey } = await (await fetch(`${BASE}/api/meetings`, { method: 'POST' })).json();
console.log('room:', room);

const cap = io(`${BASE}/captions`, { auth: { room, identity: 'abhay-1', name: 'Abhay' } });
await sleep(300);
cap.emit('caption:final', { text: 'The launch deadline is Friday.' });
cap.emit('caption:final', { text: 'We will ship the beta to ten customers.' });
await sleep(400);

// ---- Summary ----
const sum = await (await fetch(`${BASE}/api/ai/${room}/summary`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
})).json();
check('summary returned', typeof sum.summary === 'string' && sum.summary.includes('launch'));
check('summary counted segments', sum.segments === 2);

// catch-me-up with future timestamp → nothing new
const catchup = await (await fetch(`${BASE}/api/ai/${room}/summary`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ since: new Date(Date.now() + 60_000).toISOString() }),
})).json();
check('catch-up with nothing new handled', catchup.segments === 0);

// ---- Q&A ----
const host = io(`${BASE}/qa`, { auth: { room, identity: 'abhay-1', name: 'Abhay', hostKey } });
const guest = io(`${BASE}/qa`, { auth: { room, identity: 'guest-1', name: 'Guest' } });
const updates = [];
guest.on('qa:update', (q) => {
  const i = updates.findIndex((x) => x.id === q.id);
  i === -1 ? updates.push(q) : (updates[i] = q);
});
await sleep(300);

// 1. answerable question → AI answers
guest.emit('qa:ask', { text: 'What is the deadline?' });
await sleep(600);
const q1 = updates.find((q) => q.text === 'What is the deadline?');
check('AI answered confident question', q1?.status === 'ai_answered');
check('answer grounded text present', q1?.answer?.includes('Friday'));

// 2. unanswerable → escalated
guest.emit('qa:ask', { text: 'How does quantum computing work?' });
await sleep(600);
const q2 = updates.find((q) => q.text.includes('quantum'));
check('unconfident → escalated to host', q2?.status === 'escalated');

// 3. duplicate detection
guest.emit('qa:ask', { text: 'what is the deadline again please?' });
await sleep(600);
const q3 = updates.find((q) => q.text.includes('again'));
check('duplicate detected', q3?.status === 'duplicate' && q3?.duplicateOf === q1?.id);
const q1after = updates.find((q) => q.id === q1?.id);
check('ask count incremented on original', q1after?.askCount === 2);

// 4. host answers the escalated one
host.emit('qa:hostAnswer', { id: q2.id, answer: 'Out of scope for this meeting.' });
await sleep(400);
const q2after = updates.find((q) => q.id === q2.id);
check('host answer recorded', q2after?.status === 'host_answered' && q2after?.answerSource === 'host');

// 5. guest cannot host-answer
guest.emit('qa:hostAnswer', { id: q1.id, answer: 'hijack' });
await sleep(400);
check('guest cannot host-answer', updates.find((q) => q.id === q1.id)?.answer !== 'hijack');

// 6. history for late joiner
const late = io(`${BASE}/qa`, { auth: { room, identity: 'late-1', name: 'Late' } });
let history = null;
late.on('qa:history', (h) => (history = h));
await sleep(400);
check('late joiner gets Q&A history', (history?.length ?? 0) >= 3);

console.log(`\n${pass} passed, ${fail} failed`);
[cap, host, guest, late].forEach((s) => s.disconnect());
mock.close();
process.exit(fail ? 1 : 0);
