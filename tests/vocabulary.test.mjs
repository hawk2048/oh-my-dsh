#!/usr/bin/env node
// Guard: the skills must not use the vocabulary their own gate bans.
//
// Why this exists: the skill text is read by the model on every turn of a mode,
// so its register becomes the register of the output. A skill that says
// "裁决分歧 / 收敛成共识计划" teaches the model to write reports in that voice,
// even when the machine gate would flag the same words in a report. The gate and
// the skills disagreeing is how "AI 味" grows back after a cleanup.
//
// `omd-plain-writing` is excluded on purpose: its whole job is to show the
// banned word next to the plain replacement, so the word has to appear there.
//
// Zero dependencies; reports every hit instead of stopping at the first.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(repoRoot, 'skills');

/** Formal/legal register plus business jargon the report gate already bans. */
const BANNED = [
  '裁决', '仲裁', '审议', '裁定', '研判',
  '闭环', '沉淀', '打穿', '抓手', '链路', '收口',
  '颗粒度', '兜底', '赋能', '钉死',
];

/** Files that legitimately quote a banned word (the "don't write this" table). */
const EXEMPT = new Set(['omd-plain-writing']);

let failed = 0;
function check(label, offenders, detail) {
  console.log(`  ${offenders.length === 0 ? 'PASS' : 'FAIL'}  ${label}`);
  if (offenders.length > 0) {
    failed += 1;
    for (const line of offenders.slice(0, 20)) console.log(`        ${line}`);
    if (detail) console.log(`        ${detail}`);
  }
}

/** @returns {{file: string, line: number, text: string}[]} */
function scan(contents) {
  const hits = [];
  for (const { name, text } of contents) {
    text.split(/\r?\n/).forEach((line, index) => {
      for (const word of BANNED) {
        if (line.includes(word)) hits.push(`${name}:${index + 1}: ${word} — ${line.trim().slice(0, 90)}`);
      }
    });
  }
  return hits;
}

const skillContents = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !EXEMPT.has(entry.name))
  .map((entry) => ({
    name: entry.name,
    text: readFileSync(join(skillsDir, entry.name, 'SKILL.md'), 'utf8'),
  }));

const commandText = readFileSync(join(repoRoot, 'commands', 'omd-commands.mjs'), 'utf8');

check(
  'skills do not use the vocabulary their own gate bans',
  scan(skillContents),
  '换成日常说法：裁决→结论，仲裁→汇总，审议→讨论，收敛→归并，闭环→走完一轮。'
);
check(
  'slash-command copies use the same vocabulary',
  scan([{ name: 'commands/omd-commands.mjs', text: commandText }])
);

console.log(`\nvocabulary: ${failed === 0 ? 'ok' : `${failed} failed`} (${skillContents.length} skills)`);
process.exit(failed === 0 ? 0 : 1);
