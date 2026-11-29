#!/usr/bin/env node
// Contract guard for the shipped agent preset's persona row.
//
// DSH's prompt assembler interpolates `{{name}}` inside a section's text and
// throws on any name the assembling layer did not register — only `provider`
// and `model` today. The persona row lands in the `deployment:persona-prefix`
// section, so a persona that references anything else (the removed `cwd`
// variable being the one that bit us) fails assembly for every turn of that
// preset, with:
//
//   unknown prompt variable "{{cwd}}" in section "deployment:persona-prefix";
//   registered variables: provider, model
//
// The row's schema also requires `prefix:`. The older `text:` key is dropped by
// the schema, and the then-missing required `prefix` fails the mount instead.
//
// Zero dependencies on purpose: this repository ships pure JS/Markdown and
// pulls in no YAML parser, so the file is checked textually. Every assertion is
// reported rather than aborting on the first failure.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const presetPath = join(repoRoot, 'agent.cordis.yml');
const text = readFileSync(presetPath, 'utf8');
const lines = text.split(/\r?\n/);

/** Prompt variables the assembling layer registers; anything else throws. */
const REGISTERED_VARIABLES = new Set(['provider', 'model']);

let failed = 0;
function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) {
    failed++;
    if (detail) console.log(`        ${detail}`);
  }
}

// 1. The persona row itself is present and is the row this contract is about.
const personaRow = lines.findIndex((line) => /^\s*-\s*id:\s*persona\s*$/.test(line));
check('persona row is present', personaRow !== -1);
check(
  'persona row mounts @deepseek-ai/dsh-persona',
  personaRow !== -1 && /^\s*name:\s*'@deepseek-ai\/dsh-persona'\s*$/.test(lines[personaRow + 1] ?? '')
);

// 2. It configures `prefix:` — the key the row's schema requires today.
check(
  'persona row uses the prefix: key',
  /^ {4}prefix:\s*[>|]/m.test(text),
  'the row\'s schema requires `prefix`; a preset without it fails to mount'
);
check(
  'persona row carries no legacy text: key',
  !/^ {4}text:\s*[>|]/m.test(text),
  '`text:` is dropped by the row\'s schema, leaving the required `prefix` missing'
);

// 3. Only registered variables may be referenced. Comments are not interpolated,
//    so they are skipped — a comment may legitimately name the removed variable.
const offenders = [];
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^\s*#/.test(line)) continue;
  for (const match of line.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const name = match[1];
    if (!REGISTERED_VARIABLES.has(name)) offenders.push({ line: i + 1, name, text: line.trim() });
  }
}
check(
  'every prompt variable is registered',
  offenders.length === 0,
  offenders
    .map(
      (o) =>
        `line ${o.line}: {{${o.name}}}${
          o.name === 'cwd'
            ? ' — the working directory is injected as its own runtime-context section, not a variable'
            : ''
        }`
    )
    .join('\n        ')
);

// 4. The BUNDLE must declare the preset. A preset that exists only as
//    `$DSH_HOME/.agent-presets/<id>/` is never loaded by current DSH (the
//    directory held user presets before declaration rows), so a bundle that
//    ships skills and commands without this row installs no preset at all —
//    which is exactly the "market install, no preset, self-repair by hand"
//    report this guard exists to prevent.
const patchPath = join(repoRoot, 'cordis.patch.yml');
const patchLines = readFileSync(patchPath, 'utf8').split(/\r?\n/);
const patchCode = patchLines.filter((line) => !/^\s*#/.test(line) && line.trim() !== '');
const codeHas = (pattern) => patchCode.some((line) => pattern.test(line));

check('bundle patch declares a preset-oh-my-dsh row', codeHas(/^\s*-\s*id:\s*preset-oh-my-dsh\s*$/));
check(
  'the declaration mounts @deepseek-ai/dsh-agent-preset',
  codeHas(/^\s*name:\s*'@deepseek-ai\/dsh-agent-preset'\s*$/)
);
check('the declaration carries id: oh-my-dsh', codeHas(/^\s*id:\s*oh-my-dsh\s*$/));
check(
  'the command producer is registered by package name',
  codeHas(/^\s*name:\s*'@hawk2048\/oh-my-dsh\/commands'\s*$/),
  "a relative './commands/...' resolves against the profile, not the package, and fails to import"
);
check(
  'no plugin is named by a relative path',
  !codeHas(/^\s*name:\s*'\.\.?\//),
  'declaration baseUrl is the profile; relative names do not resolve from there'
);
check(
  'no row names the removed workflow-worker-thread package',
  !codeHas(/dsh-workflow-worker-thread/),
  'the package was removed; workflow-ptc replaces it and the old name fails at activation'
);
check(
  'command-omd is declared exactly once',
  patchCode.filter((line) => /^\s*-\s*id:\s*command-omd\s*$/.test(line)).length === 1,
  'the host row already registers /omd-*; a second producer inside the preset registers them twice'
);
check(
  'the declared preset carries a non-trivial plugin list',
  patchCode.filter((line) => /^\s{10,}-\s*id:\s*\S+/.test(line)).length > 10,
  'the declaration inlines the composition; an empty or skeletal list produces an unusable session'
);

// 5. The bundle ships its skills through its OWN provider row rather than by
//    overriding the shared `skill-filesystem` row. A patch carrying that row's
//    id replaces its whole `config` (patches replace, they do not deep-merge),
//    so an override erases whatever a user configured there — extra dirs,
//    includeDefaultRoots, provider name, watch settings. A second provider under
//    a distinct name is additive and leaves that row alone.
check(
  'bundle patch inserts its own omd-skills provider',
  codeHas(/^ {4}-\s*id:\s*omd-skills\s*$/) && codeHas(/^ {8}providerName:\s*omd\s*$/),
  'the provider needs its own id and a name distinct from the default filesystem provider'
);
check(
  'the omd provider scans only the package skills/ dir',
  codeHas(/^ {8}includeDefaultRoots:\s*false\s*$/) &&
    codeHas(/new URL\('node_modules\/@hawk2048\/oh-my-dsh\/skills\/', baseUrl\)/),
  'includeDefaultRoots must stay false, and the path must go through node_modules: at the bundle layer baseUrl is the profile, so a bare skills/ registers nothing'
);
check(
  'bundle patch does not override the shared skill-filesystem row',
  !codeHas(/^-\s*id:\s*skill-filesystem\s*$/),
  'an override by id replaces that row config wholesale; users lose their own dirs and settings'
);
check(
  'the declared preset still carries its own skill-filesystem row',
  patchCode.filter((line) => /^ {10,}-\s*id:\s*skill-filesystem\s*$/.test(line)).length === 1,
  'the preset owns local discovery inside its own layer; that row must not travel to the host'
);

// 6. The persona is duplicated into the declaration, so the prompt-variable
//    rule has to hold there too.
const patchOffenders = [];
for (let i = 0; i < patchLines.length; i++) {
  const line = patchLines[i];
  if (/^\s*#/.test(line)) continue;
  for (const match of line.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (!REGISTERED_VARIABLES.has(match[1])) patchOffenders.push(`line ${i + 1}: {{${match[1]}}}`);
  }
}
check(
  'bundle patch references only registered prompt variables',
  patchOffenders.length === 0,
  patchOffenders.join('\n        ')
);

console.log(
  `\npreset-contract: ${failed === 0 ? 'ok' : `${failed} failed`} (${presetPath}, ${patchPath})`
);
process.exit(failed === 0 ? 0 : 1);
