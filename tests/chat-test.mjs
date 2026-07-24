// E2E chat test: host + guest connect, send/edit/delete, verify broadcasts + permissions.
import { io } from 'socket.io-client';

const BASE = 'http://localhost:5100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const res = await fetch(`${BASE}/api/meetings`, { method: 'POST' });
const { room, hostKey } = await res.json();
console.log('room:', room);

function client(identity, name, key) {
  const s = io(`${BASE}/chat`, { auth: { room, identity, name, hostKey: key } });
  s.messages = [];
  s.on('chat:history', (h) => (s.history = h));
  s.on('chat:new', (m) => s.messages.push(m));
  s.on('chat:updated', (m) => {
    const i = s.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) s.messages[i] = m;
  });
  return s;
}

const host = client('host-1', 'Host', hostKey);
const guest = client('guest-1', 'Guest', undefined);
await sleep(500);

let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));

// 1. send from guest → both receive
guest.emit('chat:send', { body: 'hello from guest' });
await sleep(300);
check('guest message broadcast to host', host.messages.some((m) => m.body === 'hello from guest'));

// 2. guest edits own message
const gm = guest.messages.find((m) => m.senderId === 'guest-1');
guest.emit('chat:edit', { id: gm.id, body: 'edited by guest' });
await sleep(300);
check('edit propagated', host.messages.find((m) => m.id === gm.id)?.body === 'edited by guest');
check('editedAt set', !!host.messages.find((m) => m.id === gm.id)?.editedAt);

// 3. guest cannot delete host's message
host.emit('chat:send', { body: 'host message' });
await sleep(300);
const hm = guest.messages.find((m) => m.senderId === 'host-1');
guest.emit('chat:delete', { id: hm.id });
await sleep(300);
check('guest CANNOT delete host msg', !guest.messages.find((m) => m.id === hm.id)?.deleted);

// 4. host deletes guest's message (moderation)
host.emit('chat:delete', { id: gm.id });
await sleep(300);
const deleted = guest.messages.find((m) => m.id === gm.id);
check('host CAN delete guest msg', deleted?.deleted === true);
check('deleted body not leaked', deleted?.body === '');

// 5. reply-to
guest.emit('chat:send', { body: 'a reply', replyTo: hm.id });
await sleep(300);
check('replyTo preserved', host.messages.some((m) => m.body === 'a reply' && m.replyTo === hm.id));

// 6. history for late joiner
const late = client('late-1', 'Late', undefined);
await sleep(500);
check('late joiner gets history', (late.history?.length ?? 0) >= 3);
check('history hides deleted content', late.history.find((m) => m.id === gm.id)?.body === '');

// 7. host-action REST: wrong hostKey rejected
const bad = await fetch(`${BASE}/api/meetings/${room}/remove`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ hostKey: 'wrong-key', identity: 'guest-1' }),
});
check('wrong hostKey → 403', bad.status === 403);

console.log(`\n${pass} passed, ${fail} failed`);
host.disconnect(); guest.disconnect(); late.disconnect();
process.exit(fail ? 1 : 0);
