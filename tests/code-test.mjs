// E2E: coding round — sandboxed execution, scoring, security, typing-burst flags.
import { createServer } from 'http';

const BASE = 'http://localhost:5100';
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));
const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Minimal mock LLM (text grading only; questions are provided manually here)
const llm = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ points: 0 }) }] }));
  });
});
await new Promise((r) => llm.listen(9999, r));

// Create assessment with an explicit code question
const created = await (await post('/api/assessments', {
  roleTitle: 'JS Engineer',
  durationMinutes: 30,
  questions: [
    { type: 'mcq', section: 'Basics', prompt: 'pick a', options: ['a', 'b'], answerIndex: 0 },
    {
      type: 'code', section: 'Coding', prompt: 'Implement add(a,b) returning the sum.',
      starterCode: 'function add(a, b) {\n  // your code\n}',
      tests: [
        { call: 'add(2, 3)', expected: 5 },
        { call: 'add(-1, 1)', expected: 0 },
        { call: 'add(0.1, 0.2) > 0.29', expected: true },
      ],
    },
  ],
})).json();
check('assessment with code question created', created.questionCount === 2);
const id = created.id;
const candidateKey = new URL('http://x' + created.candidatePath).searchParams.get('key');

// Attempt: candidate view hides expected values
const a1 = await (await post(`/api/assessments/${id}/attempts`, { key: candidateKey, name: 'Coder' })).json();
const codeQ = a1.questions.find((q) => q.type === 'code');
check('starter code + test calls visible', codeQ.starterCode.includes('function add') && codeQ.testCalls.length === 3);
check('expected values hidden from candidate', !JSON.stringify(a1).includes('"expected"'));

// Run: wrong solution
let run = await (await post(`/api/assessments/attempts/${a1.attemptId}/run`, {
  attemptKey: a1.attemptKey, questionId: codeQ.id, code: 'function add(a, b) { return a - b; }',
})).json();
check('wrong solution (a-b) fails tests', run.passed === 0 && run.total === 3);

// Run: correct solution
run = await (await post(`/api/assessments/attempts/${a1.attemptId}/run`, {
  attemptKey: a1.attemptKey, questionId: codeQ.id, code: 'function add(a, b) { return a + b; }',
})).json();
check('correct solution passes all tests', run.passed === 3);

// Security: fs access blocked
run = await (await post(`/api/assessments/attempts/${a1.attemptId}/run`, {
  attemptKey: a1.attemptKey, questionId: codeQ.id,
  code: 'const fs = require("fs"); function add(a,b){ return fs.readFileSync("/etc/passwd","utf8").length; }',
})).json();
console.log('  fs-error sample:', JSON.stringify(run.results[0]));
check('fs access blocked in sandbox', run.passed === 0 && !!(run.results[0].error));

// Security: child_process blocked
run = await (await post(`/api/assessments/attempts/${a1.attemptId}/run`, {
  attemptKey: a1.attemptKey, questionId: codeQ.id,
  code: 'function add(a,b){ return require("child_process").execSync("id").toString(); }',
})).json();
check('child_process blocked in sandbox', run.passed === 0);

// Infinite loop killed by timeout
const t0 = Date.now();
run = await (await post(`/api/assessments/attempts/${a1.attemptId}/run`, {
  attemptKey: a1.attemptKey, questionId: codeQ.id, code: 'function add(a,b){ while(true){} }',
})).json();
const elapsed = Date.now() - t0;
check('infinite loop killed by timeout', run.passed === 0 && JSON.stringify(run.results).includes('timed out'));
check('timeout enforced quickly (<6s)', elapsed < 6000);

// Submit with correct code + burst typing stats → scored + flagged
const result = await (await post(`/api/assessments/attempts/${a1.attemptId}/submit`, {
  attemptKey: a1.attemptKey,
  answers: { [a1.questions.find((q) => q.type === 'mcq').id]: 0, [codeQ.id]: 'function add(a, b) { return a + b; }' },
  events: [],
  typingStats: [{ questionId: codeQ.id, totalChars: 500, burstChars: 450 }],
})).json();
check('code question fully scored (4/4 within section)', result.sections.find((s) => s.section === 'Coding').earned === 4);
check('total score correct', result.score === 5 && result.maxScore === 5);

const results = await (await fetch(`${BASE}/api/assessments/${id}/results?key=${created.recruiterKey}`)).json();
check('burst-typing flag on recruiter results', results.attempts[0].integrityFlags.some((f) => f.includes('large bursts')));

console.log(`\n${pass} passed, ${fail} failed`);
llm.close();
process.exit(fail ? 1 : 0);
