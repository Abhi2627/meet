// E2E Phase 2.5: agenda/info, governance (host-gated, mock LLM), speech moderation.
import { createServer } from 'http';
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));

// Mock LLM (Anthropic shape)
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    let text;
    if (sys.includes('tracking a meeting against its agenda')) {
      text = JSON.stringify({
        onTopic: false,
        note: 'Discussion drifted to lunch plans; item 2 not started.',
        agendaStatus: [
          { item: 'Review timeline', status: 'done' },
          { item: 'Assign owners', status: 'not_started' },
        ],
        recommendation: 'refocus',
      });
    } else {
      text = JSON.stringify({ confident: true, answer: 'ok' });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => mock.listen(9999, r));

// --- Room with setup fields ---
const created = await (await fetch(`${BASE}/api/meetings`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    topic: 'Q3 launch review',
    agenda: ['Review timeline', 'Assign owners', '', '   '],
    durationMinutes: 30,
  }),
})).json();
const { room, hostKey } = created;
console.log('room:', room);

const info = await (await fetch(`${BASE}/api/meetings/${room}/info`)).json();
check('topic stored', info.topic === 'Q3 launch review');
check('agenda stored & cleaned', info.agenda.length === 2 && info.agenda[1] === 'Assign owners');
check('duration stored', info.durationMinutes === 30);

// --- Governance ---
const denied = await fetch(`${BASE}/api/ai/${room}/governance`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey: 'wrong' }),
});
check('governance is host-only (403)', denied.status === 403);

// no transcript yet → graceful, no LLM call
const govEmpty = await (await fetch(`${BASE}/api/ai/${room}/governance`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey }),
})).json();
check('governance without transcript graceful', govEmpty.agendaStatus.length === 2 && govEmpty.recommendation === 'on_track');

// seed transcript then real (mocked) analysis
const cap = io(`${BASE}/captions`, { auth: { room, identity: 'a-1', name: 'Abhay' } });
await sleep(300);
cap.emit('caption:final', { text: 'Timeline looks good, we finished reviewing it.' });
await sleep(300);
const gov = await (await fetch(`${BASE}/api/ai/${room}/governance`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey }),
})).json();
check('governance returns agenda statuses', gov.agendaStatus?.[0]?.status === 'done');
check('governance recommendation surfaced', gov.recommendation === 'refocus');
check('elapsed minutes computed', typeof gov.elapsedMinutes === 'number' && gov.plannedMinutes === 30);

// NOTE: speech moderation (tripwire + contextual confirmation) is covered by
// phase4a-test.mjs, whose mock handles the LLM confirmation prompt. This suite
// focuses on meeting-time governance.

console.log(`\n${pass} passed, ${fail} failed`);
cap.disconnect();
mock.close();
process.exit(fail ? 1 : 0);
