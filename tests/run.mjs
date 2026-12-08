#!/usr/bin/env node
// Platform-neutral entry point for `pnpm test`.
//
// `sh tests/install.test.sh` alone needs a POSIX shell on PATH, which a plain
// Windows install of Git for Windows does not provide -- the documented
// `pnpm test` then dies with "'sh' is not recognized". This runner finds a
// shell that works, runs the Windows guard when a PowerShell exists, and says
// so when a guard is skipped.
//
//   tests/install.test.sh    portable (sh) guard for install.sh
//   tests/install.test.ps1   Windows guard for install.ps1, where the nesting
//                            bug lived: `Copy-Item <src>\skills <dst>\skills
//                            -Recurse` into an existing directory copies the
//                            tree INSIDE it, so the real skills stayed stale.
//   tests/preset-contract.test.mjs
//                            dependency-free guard for agent.cordis.yml: the
//                            persona row keeps the `prefix:` key its schema
//                            requires, and references only registered prompt
//                            variables (`provider`, `model`) -- a `cwd`
//                            reference fails prompt assembly for every turn.
//
// Every child runs with stdio 'inherit' or 'ignore' on purpose: piped stdio is
// blocked in a confined DSH sandbox.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(here);
const isWindows = process.platform === 'win32';
let failed = false;

/** Run a command that is expected to work; a non-zero exit fails the suite. */
function run(label, cmd, args, cwd) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', cwd });
  if (result.error) {
    console.log(`  FAIL  ${label}: ${result.error.message}`);
    failed = true;
    return;
  }
  if (result.status !== 0) failed = true;
}

/** True when `cmd -c "exit 0"` works, i.e. the command exists. */
function available(cmd, probeArgs) {
  const result = spawnSync(cmd, probeArgs, { stdio: 'ignore' });
  return !result.error && result.status === 0;
}

// Pure Node and no external shell, so it always runs: the shipped preset's
// persona contract — only registered prompt variables, and the `prefix:` key the
// persona row's schema requires. A `{{cwd}}` reference here (or a stale `text:`
// key) makes every turn of that preset fail at prompt assembly.
run('preset-contract.test.mjs', process.execPath, ['tests/preset-contract.test.mjs'], repoRoot);

// The skills' own register becomes the model's register, so a skill may not use
// the vocabulary its report gate bans (variant: the gate and the skills drifting
// apart is how AI-flavoured wording grows back after a cleanup).
run('vocabulary.test.mjs', process.execPath, ['tests/vocabulary.test.mjs'], repoRoot);

// The `--doc` exemption above is right for rule tables but would also exempt the
// 「✓ 这样写」 samples — the lines the model is told to copy. This guard runs the
// real `--strict` gate over those samples, so a skill cannot teach text its own
// gate rejects.
run('demo-gate.test.mjs', process.execPath, ['tests/demo-gate.test.mjs'], repoRoot);

// Discovery layer: flag words that are rare in general Chinese but keep appearing
// here, so a new piece of jargon fails CI instead of waiting for a reader to notice.
run('wordwatch.test.mjs', process.execPath, ['tests/wordwatch.test.mjs'], repoRoot);

// The local install script replaces the hand steps that broke 0.9.0.
run('install-local.test.mjs', process.execPath, ['tests/install-local.test.mjs'], repoRoot);

// Every skill is read in full each time it loads, so it has a word budget.
run('skill-budget.test.mjs', process.execPath, ['tests/skill-budget.test.mjs'], repoRoot);

// The writing checker and the evidence checker ship with omd-autoresearch, and
// the comment checker ships with omd-comment-discipline. Their self tests need a
// python3 on PATH; when there is none this guard says so instead of failing,
// matching how the shell guards behave below.
const pythonCandidates = isWindows ? ['python', 'py'] : ['python3', 'python'];
let ranPythonGuard = false;
for (const py of pythonCandidates) {
  if (!available(py, ['--version'])) continue;
  run('references/selftest.py', py, ['skills/omd-autoresearch/references/selftest.py'], repoRoot);
  run(
    'comment_lint.py --selftest',
    py,
    ['skills/omd-comment-discipline/references/comment_lint.py', '--selftest'],
    repoRoot
  );
  ranPythonGuard = true;
  break;
}
if (!ranPythonGuard) {
  console.log('  skip  references/selftest.py + comment_lint.py --selftest (no python on this machine)');
}

const shCandidates = isWindows
  ? [
      'sh',
      'bash',
      `${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Git\\bin\\sh.exe`,
      `${process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'}\\Git\\bin\\sh.exe`,
    ]
  : ['sh'];

let ranShellGuard = false;
for (const sh of shCandidates) {
  if (!sh.includes('\\') || existsSync(sh)) {
    if (available(sh, ['-c', 'exit 0'])) {
      // A relative path with the repository as cwd: Windows also resolves `sh`
      // to a WSL/MSYS shell, which cannot open a `D:\...` argument.
      run('install.test.sh', sh, ['tests/install.test.sh'], repoRoot);
      ranShellGuard = true;
      break;
    }
  }
}
if (!ranShellGuard) {
  console.log('  skip  install.test.sh (no sh/bash on this machine)');
}

const psCandidates = isWindows ? ['pwsh', 'powershell'] : ['pwsh'];
let ranWindowsGuard = false;
for (const ps of psCandidates) {
  if (!available(ps, ['-NoProfile', '-Command', 'exit 0'])) continue;
  run('install.test.ps1', ps, [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    join(here, 'install.test.ps1'),
  ]);
  ranWindowsGuard = true;
  break;
}
if (!ranWindowsGuard) {
  console.log('  skip  install.test.ps1 (no pwsh/powershell on this machine)');
}

process.exit(failed ? 1 : 0);
