#!/usr/bin/env node
// Install a built oh-my-dsh package into a DSH profile the way the plugin
// manager does it: a new generation directory, a desired.json entry, the
// profile's dependency, the node_modules symlink, and a regenerated copy of
// the bundle patch inside the profile.
//
// Why this exists: doing the same steps by hand once produced an install that
// looked right (version bumped, 37 skills on disk) but had a stale preset block
// and no check that the preset could mount. The user hit
// `agent-preset/invalid ... never started` on the next restart. Every step that
// was manual here is now checked before the script reports success.
//
// Usage:
//   node scripts/install-local.mjs [--from <package dir> | --tgz <tarball>]
//                                  [--profile <profile dir>] [--dry-run]
//
// Exit code 0 means: files placed, profile switched, preset block regenerated,
// and all self-checks passed. It never deletes a previous generation.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = '@hawk2048/oh-my-dsh';
const BEGIN = '# oh-my-dsh preset begin';
const END = '# oh-my-dsh preset end';

/** Profile the desktop app manages on this machine. */
export function defaultProfile() {
  const home = process.env.HOME ?? '';
  const desktop = join(
    home,
    'Library/Application Support/dsh-desktop/harness/profiles/desktop'
  );
  if (existsSync(desktop)) return desktop;
  const dshHome = process.env.DSH_HOME ?? join(home, '.dsh');
  return join(dshHome, 'profiles', 'desktop');
}

/** Walk a directory and return relative file paths, sorted. */
function listFiles(root, prefix = '') {
  const out = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(root, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

/**
 * Stable generation id: the same package content always maps to the same name,
 * so re-running the script reuses the directory instead of piling up copies.
 */
export function generationName(pkgDir, pkg) {
  const [, scope, name] = pkg.name.match(/^@([^/]+)\/(.+)$/) ?? [null, 'hawk2048', pkg.name];
  const hash = createHash('sha256');
  hash.update(pkg.version);
  for (const rel of listFiles(pkgDir)) hash.update(`\n${rel}\n${readFileSync(join(pkgDir, rel))}`);
  return `${scope}+${name}+${pkg.version}+${hash.digest('hex').slice(0, 12)}`;
}

/** Parse the scoped package name into the two segments generation ids use. */
export function splitName(name) {
  const match = name.match(/^@([^/]+)\/(.+)$/);
  return match ? [match[1], match[2]] : [name, name];
}

/**
 * Replace the preset block in a profile patch with the one a package ships.
 * The markers are written by the plugin manager; a profile without them was
 * never seeded with this bundle and splicing would corrupt it.
 */
export function splicePresetBlock(profilePatch, pkgPatch) {
  const lines = profilePatch.split('\n');
  const start = lines.findIndex((line) => line.startsWith(BEGIN));
  const end = lines.findIndex((line) => line.startsWith(END));
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`profile 缺少 preset 标记（${BEGIN} / ${END}），拒绝改写`);
  }
  const block = [lines[start], ...pkgPatch.split('\n'), lines[end]];
  return [...lines.slice(0, start), ...block, ...lines.slice(end + 1)].join('\n');
}

/** Rows that name a subpath export instead of a package root. */
export function subpathRows(text) {
  return [...text.matchAll(/name:\s*'(@deepseek-ai\/[^']+)'/g)]
    .map((match) => match[1])
    .filter((name) => name.split('/').length > 2);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function backup(path, suffix) {
  if (!existsSync(path)) return;
  const target = `${path}.bak-${suffix}`;
  if (existsSync(target)) unlinkSync(target);
  copyFileSync(path, target);
}

function applyGeneration(profileDir, pkgDir, pkg, generationRoot) {
  const name = generationName(pkgDir, pkg);
  const genDir = join(generationRoot, 'live', name);
  if (!existsSync(join(genDir, 'generation.json'))) {
    mkdirSync(join(genDir, 'node_modules', ...PLUGIN.split('/')), { recursive: true });
    execFileSync('cp', ['-R', `${pkgDir}/.`, join(genDir, 'node_modules', ...PLUGIN.split('/'))]);
    writeJson(join(genDir, 'generation.json'), { pluginName: PLUGIN, version: pkg.version });
    writeJson(join(genDir, 'package.json'), {
      name: 'dsh-generation',
      private: true,
      version: '0.0.0',
      dependencies: { [PLUGIN]: pkg.version },
    });
  }
  return { name, genDir };
}

function switchProfile(profileDir, generationRoot, genName, pkg, { dryRun }) {
  const desiredPath = join(generationRoot, 'desired.json');
  const profilePkgPath = join(profileDir, 'package.json');
  const patchPath = join(profileDir, 'cordis.patch.yml');
  const linkPath = join(profileDir, 'node_modules', ...PLUGIN.split('/'));
  const pkgPatch = readFileSync(join(genDir(profileDir, generationRoot, genName), 'node_modules', ...PLUGIN.split('/'), 'cordis.patch.yml'), 'utf8');

  if (dryRun) return { desiredPath, profilePkgPath, patchPath, linkPath, pkgPatch };

  backup(desiredPath, `omd-${pkg.version}`);
  backup(profilePkgPath, `omd-${pkg.version}`);
  backup(patchPath, `omd-${pkg.version}`);

  const desired = readJson(desiredPath);
  const swept = desired.filter((entry) => !entry.startsWith(`${splitName(PLUGIN).join('+')}+`));
  swept.push(genName);
  writeJson(desiredPath, swept);

  const profilePkg = readJson(profilePkgPath);
  profilePkg.dependencies = { ...(profilePkg.dependencies ?? {}), [PLUGIN]: pkg.version };
  writeJson(profilePkgPath, profilePkg);

  const patch = splicePresetBlock(readFileSync(patchPath, 'utf8'), pkgPatch);
  writeFileSync(patchPath, patch);

  mkdirSync(dirname(linkPath), { recursive: true });
  const target = join(genDir(profileDir, generationRoot, genName), 'node_modules', ...PLUGIN.split('/'));
  if (existsSync(linkPath) || isLink(linkPath)) unlinkSync(linkPath);
  symlinkSync(target, linkPath);

  return { desiredPath, profilePkgPath, patchPath, linkPath, pkgPatch };
}

function isLink(path) {
  try {
    readlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

function genDir(profileDir, generationRoot, genName) {
  return join(generationRoot, 'live', genName);
}

/** Checks that would have caught the 0.9.0 startup failure. */
export function verifyInstall(profileDir, generationRoot, expectedVersion) {
  const problems = [];
  const pkgRoot = join(profileDir, 'node_modules', ...PLUGIN.split('/'));
  const pkgFile = join(pkgRoot, 'package.json');

  if (!existsSync(pkgFile)) {
    problems.push('node_modules 里找不到安装包');
    return problems;
  }
  const installed = readJson(pkgFile).version;
  if (installed !== expectedVersion) {
    problems.push(`安装版本是 ${installed}，期望 ${expectedVersion}`);
  }

  for (const file of ['cordis.patch.yml', 'agent.cordis.yml']) {
    const path = join(pkgRoot, file);
    if (!existsSync(path)) continue;
    const hits = subpathRows(readFileSync(path, 'utf8'));
    if (hits.length) problems.push(`${file} 含子路径插件行：${hits.join('、')}`);
  }

  const patchPath = join(profileDir, 'cordis.patch.yml');
  const patch = readFileSync(patchPath, 'utf8');
  if (!patch.includes(BEGIN) || !patch.includes(END)) {
    problems.push('profile 的 preset 块标记丢失');
  }
  const profileHits = subpathRows(patch);
  if (profileHits.length) problems.push(`profile preset 含子路径插件行：${profileHits.join('、')}`);
  if (!patch.includes('id: preset-oh-my-dsh')) problems.push('profile 里没有 preset-oh-my-dsh 行');
  if (!patch.includes("'@deepseek-ai/dsh-tool-subagent-control'")) {
    problems.push('preset 里没有 subagent-control 主入口行');
  }

  const desired = readJson(join(generationRoot, 'desired.json'));
  const live = desired.filter((entry) => entry.startsWith(`${splitName(PLUGIN).join('+')}+`));
  if (live.length !== 1) problems.push(`desired.json 里 ${PLUGIN} 记录了 ${live.length} 条，应只有 1 条`);

  return problems;
}

function main(argv) {
  const args = { from: null, tgz: null, profile: defaultProfile(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--from') args.from = resolve(argv[++i]);
    else if (arg === '--tgz') args.tgz = resolve(argv[++i]);
    else if (arg === '--profile') args.profile = resolve(argv[++i]);
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('node scripts/install-local.mjs [--from <dir> | --tgz <file>] [--profile <dir>] [--dry-run]');
      return 0;
    } else {
      throw new Error(`不认识的参数：${arg}`);
    }
  }

  const profileDir = args.profile;
  if (!existsSync(join(profileDir, 'cordis.patch.yml'))) {
    throw new Error(`${profileDir} 不像一个 DSH profile：缺少 cordis.patch.yml`);
  }
  const generationRoot = join(dirname(profileDir), '.generations');
  if (!existsSync(join(generationRoot, 'live'))) {
    throw new Error(`找不到 ${join(generationRoot, 'live')}`);
  }

  let sourceDir = args.from;
  let cleanup = null;
  if (!sourceDir) {
    const tgz = args.tgz ?? findTarball();
    const tmp = mkdtempSync(join(tmpdir(), 'omd-install-'));
    execFileSync('tar', ['xzf', tgz, '-C', tmp]);
    sourceDir = join(tmp, 'package');
    cleanup = tmp;
  }

  try {
    const pkg = readJson(join(sourceDir, 'package.json'));
    if (pkg.name !== PLUGIN) throw new Error(`包名是 ${pkg.name}，不是 ${PLUGIN}`);
    if (!existsSync(join(sourceDir, 'cordis.patch.yml'))) {
      throw new Error('包里没有 cordis.patch.yml，无法生成 preset');
    }

    const { name: genName } = applyGeneration(profileDir, sourceDir, pkg, generationRoot);
    const switched = switchProfile(profileDir, generationRoot, genName, pkg, { dryRun: args.dryRun });

    if (args.dryRun) {
      console.log(`[dry-run] 将安装 ${pkg.version} 为世代 ${genName}`);
      console.log(`[dry-run] 会改写：${switched.patchPath}`);
      return 0;
    }

    const problems = verifyInstall(profileDir, generationRoot, pkg.version);
    console.log(`安装 ${pkg.version} → ${genName}`);
    console.log(`符号链接：${switched.linkPath}`);
    console.log(`preset 块：${switched.patchPath}`);
    if (problems.length) {
      console.error('\n自检未通过：');
      for (const problem of problems) console.error(`  ✗ ${problem}`);
      return 1;
    }
    console.log('\n自检通过：版本一致、无子路径插件行、preset 块完整、desired.json 唯一。');
    console.log('下一步：完全退出 DSH Desktop 再打开，然后新建一个会话确认能建起来。');
    return 0;
  } finally {
    if (cleanup) rmSync(cleanup, { recursive: true, force: true });
  }
}

function findTarball() {
  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const version = readJson(join(repoRoot, 'package.json')).version;
  const tgz = join(repoRoot, `hawk2048-oh-my-dsh-${version}.tgz`);
  if (existsSync(tgz)) return tgz;
  execFileSync('npm', ['pack', '--silent'], { cwd: repoRoot, stdio: 'pipe' });
  const produced = join(repoRoot, `hawk2048-oh-my-dsh-${version}.tgz`);
  if (!existsSync(produced)) throw new Error('npm pack 没有产出 tarball');
  return produced;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`安装失败：${error.message}`);
    process.exit(1);
  }
}
