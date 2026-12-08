#!/usr/bin/env node
// Guard: the local install script must leave a profile that can actually load.
//
// Background: the 0.9.0 install was done by hand. Version and skill count looked
// right, but the profile kept a stale preset block and nothing verified that the
// preset could mount, so the next restart failed with
//   agent-preset/invalid: ... never started
// This test runs the script against a throwaway profile and asserts each step
// the hand install skipped: generation created, desired.json rewritten, symlink
// repointed, preset block regenerated, and the subpath check catching a bad row.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync, rmSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(repoRoot, 'scripts', 'install-local.mjs');

let failed = 0;
function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) {
    failed++;
    if (detail) console.log(`        ${detail}`);
  }
}

const PKG_PATCH = `# bundle patch fixture
- insert:
    - id: preset-oh-my-dsh
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: oh-my-dsh
        plugins:
          - id: tool-subagent-control
            name: '@deepseek-ai/dsh-tool-subagent-control'
`;

function makePackage(dir, { version = '1.2.3', subpathRow = false } = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@hawk2048/oh-my-dsh', version, dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)
  );
  const patch = subpathRow
    ? PKG_PATCH.replace(
        "            name: '@deepseek-ai/dsh-tool-subagent-control'\n",
        "            name: '@deepseek-ai/dsh-tool-subagent-control'\n          - id: tool-subagent-list-agents\n            name: '@deepseek-ai/dsh-tool-subagent-control/list-agents'\n"
      )
    : PKG_PATCH;
  writeFileSync(join(dir, 'cordis.patch.yml'), patch);
  writeFileSync(join(dir, 'agent.cordis.yml'), 'plugins:\n  - id: persona\n');
  mkdirSync(join(dir, 'skills', 'omd-help'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'omd-help', 'SKILL.md'), '# help\n');
  return dir;
}

function makeProfile(root, { version = '0.9.0' } = {}) {
  const profileDir = join(root, 'desktop');
  const genRoot = join(root, '.generations');
  mkdirSync(join(genRoot, 'live'), { recursive: true });
  mkdirSync(join(profileDir, 'node_modules'), { recursive: true });
  writeFileSync(
    join(genRoot, 'desired.json'),
    JSON.stringify(['other-plugin+1.0.0+abc', `hawk2048+oh-my-dsh+${version}+old`], null, 2)
  );
  writeFileSync(
    join(profileDir, 'package.json'),
    JSON.stringify({ name: 'dsh-profile', dependencies: { '@hawk2048/oh-my-dsh': version } }, null, 2)
  );
  writeFileSync(
    join(profileDir, 'cordis.patch.yml'),
    `# profile patch\n# oh-my-dsh preset begin — generated\n- insert:\n    - id: stale-omd-block\n# oh-my-dsh preset end\n- insert:\n    - id: after\n`
  );
  return profileDir;
}

const root = mkdtempSync(join(tmpdir(), 'omd-install-test-'));
try {
  // 1. Happy path.
  const pkgDir = makePackage(join(root, 'pkg-ok'));
  const profile = makeProfile(join(root, 'happy'));

  const run = spawnSync(process.execPath, [script, '--from', pkgDir, '--profile', profile], {
    encoding: 'utf8',
  });
  check('install exits 0', run.status === 0, run.stderr || run.stdout);

  const installed = JSON.parse(readFileSync(join(profile, 'node_modules', '@hawk2048', 'oh-my-dsh', 'package.json'), 'utf8'));
  check('profile now loads the new version', installed.version === '1.2.3', installed.version);

  const link = readlinkSync(join(profile, 'node_modules', '@hawk2048', 'oh-my-dsh'));
  check('symlink points into a generation', link.includes('.generations/live/hawk2048+oh-my-dsh+1.2.3+'));

  const desired = JSON.parse(readFileSync(join(root, 'happy', '.generations', 'desired.json'), 'utf8'));
  const omdEntries = desired.filter((entry) => entry.startsWith('hawk2048+oh-my-dsh+'));
  check('desired.json keeps exactly one entry for the plugin', omdEntries.length === 1, JSON.stringify(omdEntries));
  check('desired.json keeps unrelated entries', desired.includes('other-plugin+1.0.0+abc'));

  const profilePkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  check('profile dependency is bumped', profilePkg.dependencies['@hawk2048/oh-my-dsh'] === '1.2.3');

  const patch = readFileSync(join(profile, 'cordis.patch.yml'), 'utf8');
  check('preset block is regenerated from the package', patch.includes('id: preset-oh-my-dsh') && !patch.includes('stale-omd-block'));
  check('content outside the markers survives', patch.includes('- id: after'));
  check('backups are written', existsSync(`${profile}/cordis.patch.yml.bak-omd-1.2.3`) && existsSync(`${root}/happy/.generations/desired.json.bak-omd-1.2.3`));

  // 2. A package whose preset names a missing subpath must fail the self-check.
  const badPkg = makePackage(join(root, 'pkg-bad'), { version: '1.2.4', subpathRow: true });
  const badProfile = makeProfile(join(root, 'bad'));
  const badRun = spawnSync(process.execPath, [script, '--from', badPkg, '--profile', badProfile], {
    encoding: 'utf8',
  });
  check('subpath row is rejected', badRun.status === 1, `exit ${badRun.status}`);
  check('rejection names the offending row', /子路径插件行/.test(badRun.stderr) && /list-agents/.test(badRun.stderr), badRun.stderr);

  // 3. A profile without the markers must be refused, not corrupted.
  const noMarker = join(root, 'no-marker');
  mkdirSync(join(noMarker, 'node_modules'), { recursive: true });
  mkdirSync(join(noMarker, '..', '.generations', 'live'), { recursive: true });
  writeFileSync(join(noMarker, 'cordis.patch.yml'), '# no markers here\n');
  writeFileSync(join(noMarker, 'package.json'), JSON.stringify({ dependencies: {} }));
  writeFileSync(join(noMarker, '..', '.generations', 'desired.json'), '[]');
  const before = readFileSync(join(noMarker, 'cordis.patch.yml'), 'utf8');
  const refRun = spawnSync(process.execPath, [script, '--from', makePackage(join(root, 'pkg-3')), '--profile', noMarker], {
    encoding: 'utf8',
  });
  check('profile without markers is refused', refRun.status === 1 && /preset 标记/.test(refRun.stderr), refRun.stderr);
  check('refused profile is left untouched', readFileSync(join(noMarker, 'cordis.patch.yml'), 'utf8') === before);
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(`\ninstall-local: ${failed === 0 ? 'ok' : `${failed} failed`}`);
process.exit(failed === 0 ? 0 : 1);
