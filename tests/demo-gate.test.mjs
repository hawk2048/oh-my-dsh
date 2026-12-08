#!/usr/bin/env node
// Guard: every writing sample a skill tells the model to imitate must pass the
// skill's own report gate.
//
// Why this exists: `vocabulary.test.mjs` runs the gate over skill files with
// `--doc`, which by design skips the density rules (a rule document has to quote
// the banned phrases). That is the right exemption for the rule tables, but it
// also exempts the 「✓ 这样写」 samples — the only lines the model is actually told
// to copy. A sample that the gate itself would fail teaches the model to produce
// text the gate rejects, which is how the gate and the skills drift apart.
//
// Convention, machine-checkable: a fenced block containing a line that starts
// with `✓` is a writing sample. Lines starting with `✗` inside it are the
// counter-examples and are dropped; the remaining text is judged as one piece,
// exactly as `report_lint.py --strict` would judge a draft.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(repoRoot, 'skills');
const lintPath = join(skillsDir, 'omd-autoresearch', 'references', 'report_lint.py');

const PYTHONS = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
const python = PYTHONS.find((cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0);

if (!python) {
  console.log('  skip  skill writing samples pass report_lint.py --strict (no python on this machine)');
  process.exit(0);
}

/** Fenced blocks whose text is a sample the skill asks the model to imitate. */
function sampleBlocks(text) {
  const blocks = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      if (current) {
        blocks.push(current);
        current = null;
      } else {
        current = [];
      }
      continue;
    }
    if (current) current.push(line);
  }
  return blocks
    .filter((lines) => lines.some((line) => /^\s*✓/.test(line)))
    .map((lines) =>
      lines
        .filter((line) => !/^\s*✗/.test(line))
        .map((line) => line.replace(/^\s*✓\s?/, '').trimEnd())
        .join('')
        .trim()
    )
    .filter(Boolean);
}

let failed = 0;
let found = 0;
const offenders = [];

for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = join(skillsDir, entry.name, 'SKILL.md');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const sample of sampleBlocks(text)) {
    found += 1;
    const run = spawnSync(python, [lintPath, '-', '--strict', '--sample', '--quiet'], {
      input: sample,
      encoding: 'utf8',
    });
    if (run.status !== 0) {
      const reason = (run.stdout ?? '')
        .split('\n')
        .filter((line) => line.includes('✗'))
        .map((line) => line.trim())
        .join(' / ');
      offenders.push(`${entry.name}: ${reason || 'FAIL'} — 样本「${sample.slice(0, 40)}…」`);
    }
  }
}

if (found < 3) {
  offenders.push(`只找到 ${found} 个 ✓ 示范：检查不再覆盖任何东西，等于失效。`);
}

console.log(
  `  ${offenders.length === 0 ? 'PASS' : 'FAIL'}  ${found} skill writing samples pass report_lint.py --strict`
);
for (const line of offenders) console.log(`        ${line}`);
if (offenders.length) failed = 1;

console.log(`\ndemo-gate: ${failed === 0 ? 'ok' : 'failed'} (${found} samples)`);
process.exit(failed === 0 ? 0 : 1);
