// E2E: waiting room admission flow + captions/transcript pipeline.
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));

const { room, hostKey } = await (await fetch(`${BASE}/api/meetings`, { method: 'POST' })).json();
console.log('room:', room);

const joinReq = (identity, key) =>
  fetch(`${BASE}/api/meetings/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, identity, name: identity, hostKey: key }),
  });

// --- Waiting room ---
// 1. host joins immediately
check('host join bypasses waiting room', (await joinReq('host-1', hostKey)).ok);

// 2. guest is blocked with WAITING
const blocked = await joinReq('guest-1');
const blockedBody = await blocked.json();
check('guest blocked (403 WAITING)', blocked.status === 403 && blockedBody.message === 'WAITING');

// 3. guest enters lobby, host sees request
const hostLobby = io(`${BASE}/lobby`, { auth: { room, hostKey } });
let hostState = null, requests = [];
hostLobby.on('lobby:state', (s) => (hostState = s));
hostLobby.on('lobby:request', (g) => requests.push(g));
await sleep(300);
check('host receives lobby state', hostState?.waitingRoom === true);

let guestApproved = false, guestDenied = false;
const guestLobby = io(`${BASE}/lobby`, { auth: { room, identity: 'guest-1', name: 'Guest' } });
guestLobby.on('lobby:approved', () => (guestApproved = true));
await sleep(300);
check('host sees join request', requests.some((g) => g.identity === 'guest-1'));

// 4. host admits → guest approved → join succeeds
hostLobby.emit('lobby:approve', { identity: 'guest-1' });
await sleep(300);
check('guest notified of approval', guestApproved);
check('guest join now succeeds', (await joinReq('guest-1')).ok);

// 5. denial path
const guest2 = io(`${BASE}/lobby`, { auth: { room, identity: 'guest-2', name: 'G2' } });
guest2.on('lobby:denied', () => (guestDenied = true));
await sleep(300);
hostLobby.emit('lobby:deny', { identity: 'guest-2' });
await sleep(300);
check('denied guest notified', guestDenied);
check('denied guest still blocked', (await joinReq('guest-2')).status === 403);

// 6. waiting room toggle off → new guests join freely
const toggle = await fetch(`${BASE}/api/meetings/${room}/waiting-room`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey, enabled: false }),
});
check('waiting room toggled off', (await toggle.json()).waitingRoom === false);
check('guest joins freely when off', (await joinReq('guest-3')).ok);

// 7. non-host cannot toggle
const badToggle = await fetch(`${BASE}/api/meetings/${room}/waiting-room`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey: 'nope', enabled: true }),
});
check('non-host cannot toggle waiting room', badToggle.status === 403);

// --- Captions / transcript ---
const capA = io(`${BASE}/captions`, { auth: { room, identity: 'host-1', name: 'Host' } });
const capB = io(`${BASE}/captions`, { auth: { room, identity: 'guest-1', name: 'Guest' } });
const received = [];
capB.on('caption:live', (c) => received.push(c));
await sleep(300);

capA.emit('caption:interim', { text: 'hello wor' });
capA.emit('caption:final', { text: 'hello world this is a caption' });
await sleep(400);
check('interim caption broadcast', received.some((c) => !c.final && c.text === 'hello wor'));
check('final caption broadcast', received.some((c) => c.final && c.text.includes('hello world')));

const transcript = await (await fetch(`${BASE}/api/captions/${room}/transcript`)).json();
check('final persisted to transcript', transcript.some((t) => t.text.includes('hello world')));
check('interim NOT persisted', !transcript.some((t) => t.text === 'hello wor'));
check('transcript has speaker attribution', transcript[0]?.speakerName === 'Host');

// --- Recording (no egress worker in this env → expect clean 503) ---
const rec = await fetch(`${BASE}/api/meetings/${room}/recording`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey, action: 'start' }),
});
check('recording without egress → clean 503', rec.status === 503);

console.log(`\n${pass} passed, ${fail} failed`);
[hostLobby, guestLobby, guest2, capA, capB].forEach((s) => s.disconnect());
process.exit(fail ? 1 : 0);
