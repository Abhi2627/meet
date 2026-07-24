// End-to-end test runner. Boots the backend once with a test environment,
// then runs every self-contained E2E suite sequentially against it. Each suite
// starts/stops its own mock services (LLM on :9999, webhook :9998, GitHub :9997)
// so they never collide when run in order.
//
//   npm test          (from repo root)
//
// Requires the backend to be built first (the script does it for you).
import { spawn, spawnSync } from 'child_process';
import { readdirSync, rmSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const testsDir = dirname(fileURLToPath(import.meta.url));
const backendDir = join(testsDir, '..', 'apps', 'backend');

const SUITES = [
  'chat-test.mjs',
  'phase1-test.mjs',
  'phase2-test.mjs',
  'phase25-test.mjs',
  'phase4a-test.mjs',
  'oa-test.mjs',
  'code-test.mjs',
  'panel-test.mjs',
  'proctor-test.mjs',
  'audit-test.mjs',
  'notify-test.mjs',
  'console-test.mjs',
  'erasure-test.mjs',
];

const TEST_ENV = {
  ...process.env,
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'secret',
  LIVEKIT_URL: 'ws://localhost:7880',
  PORT: '5100',
  AI_PROVIDER: 'anthropic',
  AI_API_KEY: 'mock',
  AI_BASE_URL: 'http://localhost:9999',
  NOTIFY_WEBHOOK_URL: 'http://localhost:9998/hook',
  GITHUB_API_BASE: 'http://localhost:9997',
  MODERATION_EXTRA_WORDS: 'zorblax',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch('http://localhost:5100/api/health');
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  return false;
}

async function main() {
  console.log('Building backend…');
  const build = spawnSync('npx', ['nest', 'build'], { cwd: backendDir, encoding: 'utf-8' });
  if (build.status !== 0) {
    console.error('Backend build failed:\n', build.stdout, build.stderr);
    process.exit(1);
  }

  // Fresh database for a clean run
  try { rmSync(join(backendDir, 'data'), { recursive: true, force: true }); } catch {}

  console.log('Starting backend…');
  const server = spawn('node', ['dist/main.js'], { cwd: backendDir, env: TEST_ENV, stdio: 'ignore' });

  const ready = await waitForHealth();
  if (!ready) {
    console.error('Backend did not become healthy in time.');
    server.kill('SIGKILL');
    process.exit(1);
  }

  const available = new Set(readdirSync(testsDir));
  let totalPass = 0, totalFail = 0;
  const results = [];

  for (const suite of SUITES) {
    if (!available.has(suite)) continue;
    process.stdout.write(`\n──── ${suite} ────\n`);
    const run = spawnSync('node', [join(testsDir, suite)], { encoding: 'utf-8' });
    process.stdout.write(run.stdout ?? '');
    if (run.stderr) process.stdout.write(run.stderr);
    const m = (run.stdout ?? '').match(/(\d+) passed, (\d+) failed/);
    const passed = m ? Number(m[1]) : 0;
    const failed = m ? Number(m[2]) : (run.status === 0 ? 0 : 1);
    totalPass += passed;
    totalFail += failed;
    results.push({ suite, passed, failed, ok: run.status === 0 && failed === 0 });
  }

  server.kill('SIGKILL');

  console.log('\n════════ SUMMARY ════════');
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.suite.padEnd(20)} ${r.passed} passed, ${r.failed} failed`);
  }
  console.log(`─────────────────────────`);
  console.log(`TOTAL: ${totalPass} passed, ${totalFail} failed across ${results.length} suites`);
  process.exit(totalFail > 0 || results.some((r) => !r.ok) ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
