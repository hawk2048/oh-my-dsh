#!/usr/bin/env node
// Guard: a skill's text is read in full every time it loads, so it has a budget.
//
// Why this exists: blader/humanizer caps its SKILL.md at 5,500 words for exactly
// this reason — "every word of SKILL.md is read on each use". Without a cap, a
// skill accretes exceptions until reading it costs more than the task. The budget
// is a ceiling, not a target: a change that adds words should have to earn them.
//
// Counting rule: Chinese characters only. Code fences, URLs and tables are part of
// the loaded text, so they count too — the number is a proxy for reading cost.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(repoRoot, 'skills');

/** Hard ceiling per skill. Above this the skill must be split or trimmed. */
const LIMIT = 2600;
/** Soft line: report as a note so growth is visible before it hits the ceiling. */
const SOFT = 2200;

const rows = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const text = readFileSync(join(skillsDir, entry.name, 'SKILL.md'), 'utf8');
    return { name: entry.name, chars: (text.match(/[\u4e00-\u9fff]/g) ?? []).length };
  })
  .sort((a, b) => b.chars - a.chars);

const over = rows.filter((row) => row.chars > LIMIT);
const near = rows.filter((row) => row.chars > SOFT && row.chars <= LIMIT);

console.log(
  `  ${over.length === 0 ? 'PASS' : 'FAIL'}  every skill stays within ${LIMIT} Chinese characters (${rows.length} skills)`
);
for (const row of over) {
  console.log(`        ${row.name}: ${row.chars} 字，超出 ${row.chars - LIMIT}`);
}
if (near.length > 0) {
  const list = near.map((row) => `${row.name} ${row.chars}`).join('、');
  console.log(`  note  above ${SOFT}: ${list}`);
}
console.log(`  info  largest: ${rows[0].name} ${rows[0].chars} 字`);

console.log(`\nskill-budget: ${over.length === 0 ? 'ok' : 'failed'} (limit ${LIMIT}, ${rows.length} skills)`);
process.exit(over.length === 0 ? 0 : 1);
