#!/usr/bin/env node
// Guard: no new rare-but-frequent word may enter the skills unnoticed.
//
// Enumerating banned words always lags — a new piece of jargon costs a release
// before anyone notices. tools/wordwatch.py inverts it: it flags words that are
// rare in general Chinese (rank > 5000 in the common-word list, or absent) yet
// keep appearing in this repo. The baseline holds the ones already accepted, so
// CI only has to answer one question: did anything new appear?
//
// The tool is a discovery layer, not a replacement for the curated list: a word
// can be common in general Chinese and still be jargon here (审议 is rank 2819).
// Those stay in report_lint.py's lists. This guard covers the long tail.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const tool = join(repoRoot, 'tools', 'wordwatch.py');
const data = join(repoRoot, 'tools', 'data');
const skills = readdirSync(join(repoRoot, 'skills'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join('skills', entry.name, 'SKILL.md'));

const PYTHONS = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
const python = PYTHONS.find((cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0);

let failed = 0;
function report(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) {
    failed += 1;
    for (const line of detail ?? []) console.log(`        ${line}`);
  }
}

report('wordwatch data is present (common word list + baseline)',
  existsSync(join(data, 'common_words.txt')) && existsSync(join(data, 'vocab_baseline.txt')),
  ['先跑：python3 tools/wordwatch.py skills/*/SKILL.md --write-baseline']);

if (!python) {
  console.log('  skip  wordwatch --check (no python on this machine)');
} else {
  const run = spawnSync(python, [tool, ...skills, '--check', '--json'], {
    encoding: 'utf8', cwd: repoRoot,
  });
  let result = null;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    /* reported below as a parse failure */
  }
  if (!result) {
    report('wordwatch --check runs', false, [(run.stderr ?? '').split('\n')[0] || 'no JSON output']);
  } else {
    report(
      'no new rare-but-frequent word entered the skills',
      result.new.length === 0,
      [
        ...result.new.slice(0, 15).map((word) => `新增可疑词：${word}`),
        '换日常说法，或确认后执行 --write-baseline 并提交（diff 里可见）。',
      ],
    );
  }
}

console.log(`\nwordwatch: ${failed === 0 ? 'ok' : `${failed} failed`}`);
process.exit(failed === 0 ? 0 : 1);
