// E2E: online assessment — AI generation, seeded orders, scoring, templated feedback, ranking.
import { createServer } from 'http';

const BASE = 'http://localhost:5100';
let pass = 0, fail = 0;
const check = (label, cond) => (cond ? (pass++, console.log('PASS', label)) : (fail++, console.log('FAIL', label)));
const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Mock LLM
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = JSON.parse(body);
    const sys = p.system ?? '';
    const user = p.messages[0].content;
    let text;
    if (sys.includes('online-assessment questions')) {
      text = JSON.stringify({
        questions: [
          { type: 'mcq', section: 'SQL', prompt: 'Which clause filters rows?', options: ['WHERE', 'ORDER BY', 'GROUP BY', 'LIMIT'], answerIndex: 0 },
          { type: 'mcq', section: 'SQL', prompt: 'Which joins all rows?', options: ['INNER', 'CROSS', 'LEFT', 'RIGHT'], answerIndex: 1 },
          { type: 'text', section: 'Analysis', prompt: 'Explain a funnel analysis.', expected: 'stages, conversion, drop-off' },
        ],
      });
    } else if (sys.includes('grade a short-answer')) {
      text = JSON.stringify({ points: user.includes('conversion and drop-off') ? 2 : 0 });
    } else {
      text = JSON.stringify({});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});
await new Promise((r) => mock.listen(9999, r));

// --- Create (AI-generated) ---
const created = await (await post('/api/assessments', { roleTitle: 'Data Analyst', jobDescription: 'SQL, funnels', durationMinutes: 30 })).json();
check('created with AI questions', created.questionCount === 3);
const id = created.id;
const candidateKey = new URL('http://x' + created.candidatePath).searchParams.get('key');
const recruiterKey = created.recruiterKey;

check('create without roleTitle → 400', (await post('/api/assessments', {})).status === 400);
check('meta wrong key → 403', (await fetch(`${BASE}/api/assessments/${id}/meta?key=w`)).status === 403);
const meta = await (await fetch(`${BASE}/api/assessments/${id}/meta?key=${candidateKey}`)).json();
check('meta ok', meta.questionCount === 3 && meta.durationMinutes === 30);

// --- Attempts: seeded order, no answer leakage ---
const a1 = await (await post(`/api/assessments/${id}/attempts`, { key: candidateKey, name: 'Alice' })).json();
const a2 = await (await post(`/api/assessments/${id}/attempts`, { key: candidateKey, name: 'Bob' })).json();
check('attempt has questions + deadline', a1.questions.length === 3 && !!a1.deadline);
check('no answerIndex/expected leaked', !JSON.stringify(a1.questions).includes('answerIndex') && !JSON.stringify(a1.questions).includes('expected'));
const ids1 = a1.questions.map((q) => q.id).join(',');
const ids2 = a2.questions.map((q) => q.id).join(',');
check('orders are permutations of same set', [...a1.questions].map((q) => q.id).sort().join(',') === [...a2.questions].map((q) => q.id).sort().join(','));
console.log(`  (order1: ${ids1} | order2: ${ids2})`);

// --- Alice: perfect answers + clean integrity ---
const r1 = await (await post(`/api/assessments/attempts/${a1.attemptId}/submit`, {
  attemptKey: a1.attemptKey,
  answers: { q1: 0, q2: 1, q3: 'I look at stages with conversion and drop-off analysis' },
  events: [],
})).json();
check('Alice full score', r1.score === 4 && r1.maxScore === 4);
check('Alice feedback templated (Strong)', r1.feedback.includes('Strong performance') && r1.feedback.includes('SQL'));
check('feedback includes appeal path', r1.feedback.includes('request a review'));

// double submit blocked
check('double submit → 400', (await post(`/api/assessments/attempts/${a1.attemptId}/submit`, { attemptKey: a1.attemptKey, answers: {} })).status === 400);

// --- Bob: wrong answers + integrity events ---
const r2 = await (await post(`/api/assessments/attempts/${a2.attemptId}/submit`, {
  attemptKey: a2.attemptKey,
  answers: { q1: 3, q2: 0, q3: 'idk' },
  events: [
    { type: 'tab_hidden' }, { type: 'tab_hidden' }, { type: 'tab_hidden' },
    { type: 'paste' }, { type: 'made_up_event' },
  ],
})).json();
check('Bob scored 0', r2.score === 0);
check('Bob feedback templated (Below the bar)', r2.feedback.includes('Below the bar'));

// wrong attempt key
check('wrong attemptKey → 403', (await post(`/api/assessments/attempts/${a2.attemptId}/submit`, { attemptKey: 'w', answers: {} })).status === 403);

// --- Recruiter results ---
check('results wrong key → 403', (await fetch(`${BASE}/api/assessments/${id}/results?key=w`)).status === 403);
const results = await (await fetch(`${BASE}/api/assessments/${id}/results?key=${recruiterKey}`)).json();
check('ranked by score', results.attempts[0].candidateName === 'Alice' && results.attempts[1].candidateName === 'Bob');
check('integrity flags on Bob', results.attempts[1].integrityFlags.some((f) => f.includes('left the tab')) && results.attempts[1].integrityFlags.some((f) => f.includes('pasted')));
check('bogus event type filtered', !JSON.stringify(results.attempts[1]).includes('made_up_event'));
check('human decision flag', results.humanDecisionRequired === true);

console.log(`\n${pass} passed, ${fail} failed`);
mock.close();
process.exit(fail ? 1 : 0);
