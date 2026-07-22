import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export interface CodeTest {
  call: string; // e.g. "add(2, 3)"
  expected: unknown; // compared via JSON.stringify
}

export interface TestResult {
  call: string;
  pass: boolean;
  actual?: string;
  error?: string;
}

const MARKER = '___MEET_RESULTS___';
const TIMEOUT_MS = 3000;

/**
 * Sandboxed JavaScript runner for the coding round (plan §Pillar C).
 * Isolation v1: Node's permission model (`--permission`) denies filesystem,
 * child processes, workers, and native addons; plus a hard timeout and a
 * 64MB heap cap. HONEST LIMIT: the permission model does not block network
 * egress — production runs must move to container-isolated judges (platform
 * phase, parent-app merge). Good enough for trusted-environment pilots.
 */
@Injectable()
export class CodeRunnerService {
  private readonly logger = new Logger(CodeRunnerService.name);

  async run(code: string, tests: CodeTest[]): Promise<TestResult[]> {
    const dir = mkdtempSync(join(tmpdir(), 'meet-run-'));
    const file = join(dir, 'runner.js');
    const harness = `
'use strict';
const __tests = ${JSON.stringify(tests.map((t) => ({ call: t.call, expected: JSON.stringify(t.expected) })))};
const __results = [];
try {
  ${code}
  for (const t of __tests) {
    try {
      // eslint-disable-next-line no-eval
      const actual = eval(t.call);
      const actualJson = JSON.stringify(actual);
      __results.push({ call: t.call, pass: actualJson === t.expected, actual: String(actualJson).slice(0, 200) });
    } catch (e) {
      __results.push({ call: t.call, pass: false, error: String(e && e.message || e).slice(0, 200) });
    }
  }
} catch (e) {
  for (const t of __tests) __results.push({ call: t.call, pass: false, error: 'code error: ' + String(e && e.message || e).slice(0, 200) });
}
console.log(${JSON.stringify(MARKER)} + JSON.stringify(__results));
`;
    writeFileSync(file, harness, 'utf-8');

    try {
      const output = await new Promise<string>((resolve) => {
        const child = spawn(
          process.execPath,
          ['--permission', '--max-old-space-size=64', '--stack-size=2000', file],
          { cwd: dir, env: {}, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let out = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve('__TIMEOUT__');
        }, TIMEOUT_MS);
        child.stdout.on('data', (d) => (out += d.toString()));
        child.on('close', () => {
          clearTimeout(timer);
          resolve(out);
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve('__SPAWN_ERROR__');
        });
      });

      if (output === '__TIMEOUT__') {
        return tests.map((t) => ({ call: t.call, pass: false, error: `timed out (${TIMEOUT_MS}ms) — check for infinite loops` }));
      }
      const idx = output.lastIndexOf(MARKER);
      if (idx === -1) {
        return tests.map((t) => ({ call: t.call, pass: false, error: 'runner produced no results' }));
      }
      return JSON.parse(output.slice(idx + MARKER.length)) as TestResult[];
    } catch (e) {
      this.logger.warn(`code run failed: ${(e as Error).message}`);
      return tests.map((t) => ({ call: t.call, pass: false, error: 'runner failure' }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
