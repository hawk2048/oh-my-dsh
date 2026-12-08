#!/usr/bin/env node
// Guard: the skills must not use the vocabulary their own gate bans, and the
// skill files themselves must pass that gate.
//
// Why this exists: skill text is read by the model on every turn of a mode, so
// its register becomes the register of the output. A skill that says
// "台账 / 闸门 / 落盘" teaches the model to write that voice even when the report
// gate would flag the same words. The gate and the skills disagreeing is how
// AI-flavoured wording grows back after a cleanup.
//
// Single source of truth: the word lists come from `report_lint.py --dump-vocab`
// rather than being copied here. A copied list drifts — the first version of this
// test missed `裸奔`, which the gate itself flags. When python3 is unavailable the
// embedded FALLBACK list keeps the check alive and says so.
//
// `omd-plain-writing` is exempt from the word scan: its job is to show the
// banned word next to the plain replacement.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(repoRoot, 'skills');
const lintPath = join(skillsDir, 'omd-autoresearch', 'references', 'report_lint.py');

const PYTHONS = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
const python = PYTHONS.find((cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0);

/** Kept small on purpose: only the words that must never reach a reader. */
const FALLBACK = [
  '钉死', '焊死', '锁死', '抓手', '闭环', '赋能', '沉淀', '打通', '链路', '势能',
  '组合拳', '颗粒度', '顶层设计', '兜底', '压实', '收口', '打穿', '裸写', '裸奔', '贴脸',
  '报警项', '判死', '判负', '落盘', '跑通', '机器判', '人判', '判据', '口径', '档位', '自检',
  '台账', '骨架', '闸门', '双轴', '全家桶', '地基', '桥梁', '钥匙', '痛点',
  '契约', '钢人化', '存量', '增量', '认领', '盘点',
];

let words = FALLBACK;
let wordSource = 'built-in fallback';
if (python) {
  const dumped = spawnSync(python, [lintPath, '--dump-vocab'], { encoding: 'utf8' });
  if (dumped.status === 0) {
    try {
      const vocab = JSON.parse(dumped.stdout);
      // blacklist + tool_leak are always fatal; metaphor is the 借代 tier — a
      // report may earn a warning there, but a skill should not示范 it at all.
      words = [...new Set([
        ...(vocab.blacklist ?? []),
        ...(vocab.tool_leak ?? []),
        ...(vocab.metaphor ?? []),
      ])];
      wordSource = 'report_lint.py --dump-vocab';
    } catch {
      /* malformed output falls back to FALLBACK */
    }
  }
}

/** Strip YAML frontmatter: trigger-word lists legitimately mirror user speech. */
function body(text) {
  const match = /^---\n[\s\S]*?\n---\n/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

function scan(contents) {
  const hits = [];
  for (const { name, text } of contents) {
    body(text).split(/\r?\n/).forEach((line, index) => {
      for (const word of words) {
        if (line.includes(word)) hits.push(`${name}: ${word} — ${line.trim().slice(0, 80)}`);
      }
    });
  }
  return hits;
}

function report(label, offenders, detail) {
  console.log(`  ${offenders.length === 0 ? 'PASS' : 'FAIL'}  ${label}`);
  if (offenders.length === 0) return 0;
  for (const line of offenders.slice(0, 15)) console.log(`        ${line}`);
  if (offenders.length > 15) console.log(`        …还有 ${offenders.length - 15} 处`);
  if (detail) console.log(`        ${detail}`);
  return 1;
}

let failed = 0;

const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({
    name: entry.name,
    text: readFileSync(join(skillsDir, entry.name, 'SKILL.md'), 'utf8'),
  }));

failed += report(
  `skill bodies use none of the gate's banned words (${words.length} words from ${wordSource})`,
  scan(skills.filter((s) => s.name !== 'omd-plain-writing')),
  '换成日常说法：台账→清单，闸门→检查，落盘→存成文件，骨架→结构，判据→判断标准。'
);

failed += report(
  'slash-command copies use the same vocabulary',
  scan([{ name: 'commands', text: readFileSync(join(repoRoot, 'commands', 'omd-commands.mjs'), 'utf8') }])
);

// The stronger claim: the skill documents themselves pass the gate they ship.
if (!python) {
  console.log('  skip  report_lint.py --doc over skills (no python on this machine)');
} else {
  const failures = [];
  for (const skill of skills) {
    const file = join(skillsDir, skill.name, 'SKILL.md');
    const run = spawnSync(python, [lintPath, file, '--doc', '--quiet'], { encoding: 'utf8' });
    if (run.status !== 0) {
      const reason = (run.stdout ?? '').split('\n').find((line) => line.includes('✗')) ?? 'FAIL';
      failures.push(`${skill.name}: ${reason.trim()}`);
    }
  }
  failed += report('every skill file passes report_lint.py --doc', failures);
}

// The persona is re-sent on every turn. Listing the banned words there to say
// "don't use these" primes them — mention is not use, but the tokens still count.
// The block must carry the wanted vocabulary instead, and leave the banned list to
// the on-demand skill and the gate.
const personaBlock = (text) => {
  const match = /写作约束[\s\S]*?例外：[^\n]*/.exec(text);
  return match ? match[0] : '';
};
const primed = [];
for (const file of ['agent.cordis.yml', 'cordis.patch.yml']) {
  const block = personaBlock(readFileSync(join(repoRoot, file), 'utf8'));
  if (!block) {
    primed.push(`${file}: 找不到「写作约束」段`);
    continue;
  }
  for (const word of words) {
    if (block.includes(word)) primed.push(`${file}: ${word}`);
  }
}
failed += report(
  'persona does not enumerate banned words every turn (it primes them)',
  primed,
  '把「禁用词→替代」改成只写替代说法：写「确定下来」，不写它对应的那个比喻词。'
);

// The block works because it carries observable examples, not because it states a
// principle. Abstracting it further ("write plainly") would remove the only signal
// the model can act on, so shrinking the example set is a regression too.
const exampleBlock = personaBlock(readFileSync(join(repoRoot, 'agent.cordis.yml'), 'utf8'));
const examples = [...exampleBlock.matchAll(/「([^」]{2,12})」/g)].map((m) => m[1]);
failed += report(
  `persona keeps its positive examples (${examples.length} found, need ≥10)`,
  examples.length >= 10 ? [] : [`当前只有 ${examples.length} 个：${examples.join('、') || '无'}`],
  '正向例子是模型唯一能照做的依据；删成一句抽象原则，约束就失效了。'
);

// 「加粗结论 + 有三件事 + 三条 bullet」是 report-style T1-8 点名的模板开场。
// persona 每轮生效，一旦它自己教这个模板，规范就等于自相矛盾。
const templateMarks = ['三条带数字', '三条事实', '事实一：', '有三件事'];
failed += report(
  'persona does not prescribe the "conclusion + three facts" opening',
  templateMarks.filter((mark) => exampleBlock.includes(mark)).map((mark) => `persona 仍含：${mark}`),
  '改成「先给一个具体发现，判断紧随其后，不预设条数」。'
);

console.log(`\nvocabulary: ${failed === 0 ? 'ok' : `${failed} failed`} (${skills.length} skills)`);
process.exit(failed === 0 ? 0 : 1);
