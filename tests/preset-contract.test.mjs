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

// 7. The always-on writing rules must travel in BOTH copies of the persona:
//    the persona is what applies them on every turn without a skill load, and the
//    bundle patch is the copy a profile actually mounts.
//
//    Markers are the WANTED vocabulary, not the banned words. Listing banned
//    words here to say "don't use these" re-sends those tokens on every turn and
//    primes them; tests/vocabulary.test.mjs holds the opposite line.
const writingMarkers = ['写作约束（每轮生效', '只写成立的那半句', '确定下来', '存成文件', '禁用反人类符号'];
const personaText = text;
const patchText = patchLines.join('\n');
const missingAgent = writingMarkers.filter((marker) => !personaText.includes(marker));
const missingPatch = writingMarkers.filter((marker) => !patchText.includes(marker));
check(
  'persona carries the always-on writing rules (agent.cordis.yml)',
  missingAgent.length === 0,
  `missing: ${missingAgent.join(', ')}`
);
check(
  'bundle patch carries the same writing rules',
  missingPatch.length === 0,
  `missing: ${missingPatch.join(', ')}`
);

// 8. Agent Teams adaptation (DSH 0.2.3+). `@deepseek-ai/dsh-base` already
//    registers the `agent-team` service and its four `team_task_*` tools on the
//    host layer; what the bundle must add is the per-agent SELECTION, because
//    the tool provider withholds those tools until an agent's Team mode is on
//    (`defaultEnabled` defaults to false). Registering the service a second time
//    would fail with a duplicate `agentTeams` service, so the row must be an
//    id-targeted config override and never an insert.
const agentTeamRow = patchLines.findIndex((line) => /^-\s*id:\s*agent-team\s*$/.test(line));
check(
  'bundle patch overrides the agent-team row by id',
  agentTeamRow !== -1,
  'Team tools stay hidden for every omd session without this override'
);
const agentTeamBlock = agentTeamRow === -1 ? [] : patchLines.slice(agentTeamRow, agentTeamRow + 6);
check(
  'bundle patch turns Team mode on (defaultEnabled: true)',
  agentTeamBlock.some((line) => /^\s+defaultEnabled:\s*true\s*$/.test(line))
);
check(
  'bundle patch restates maxTasks when overriding (a patch replaces the whole config)',
  agentTeamBlock.some((line) => /^\s+maxTasks:\s*\d+\s*$/.test(line))
);
const duplicateTeamService = patchLines.some((line) =>
  /name:\s*'@deepseek-ai\/dsh-agent-team'/.test(line)
);
check(
  'bundle patch does not register the agentTeams service a second time',
  !duplicateTeamService,
  'a second @deepseek-ai/dsh-agent-team row fails with a duplicate service'
);

// 9. The team skill must drive the native board, not just describe the pipeline.
const teamSkill = readFileSync(join(repoRoot, 'skills/omd-team/SKILL.md'), 'utf8');
for (const marker of ['team_task_create', 'team_task_update', 'expected_revision', 'write_scopes']) {
  check(`omd-team skill drives the native board (${marker})`, teamSkill.includes(marker));
}
check(
  'omd-team skill keeps the workflow fallback',
  teamSkill.includes('workflow') && teamSkill.includes('路线 B')
);

// 10. Both persona copies must route to the board, or the skill never fires.
check(
  'persona routing names the native task board (agent.cordis.yml)',
  personaText.includes('team_task_*')
);
check(
  'persona routing names the native task board (bundle patch)',
  patchText.includes('team_task_*')
);

// 5. Plugin rows must name a package root, not a subpath export.
//
// A row like `@deepseek-ai/dsh-tool-subagent-control/list-agents` came from an
// older DSH where each tool was its own module. The current build exports only
// the package root (the main entry registers list_agents, wait_agent,
// send_message and interrupt_agent together), so a subpath row never starts and
// the whole preset fails to mount:
//
//   agent-preset/invalid: tool-subagent-list-agents
//   (@deepseek-ai/dsh-tool-subagent-control/list-agents): never started
//
// That breaks every new session, so it is checked here rather than discovered at
// startup. Keep the allowlist empty; add a name only after confirming the build
// that ships it actually exports that subpath.
const SUBPATH_ALLOW = new Set();
function subpathRows(source) {
  return [...source.matchAll(/name:\s*'(@deepseek-ai\/[^']+)'/g)]
    .map((match) => match[1])
    .filter((name) => name.split('/').length > 2 && !SUBPATH_ALLOW.has(name));
}
for (const [label, source] of [['agent.cordis.yml', text], ['bundle patch', patchText]]) {
  const hits = [...new Set(subpathRows(source))];
  check(
    `plugin rows use package roots, not subpath exports (${label})`,
    hits.length === 0,
    hits.length ? `子路径：${hits.join('、')}` : ''
  );
}
check(
  'the subagent tool stays mounted from its package root',
  text.includes("'@deepseek-ai/dsh-tool-subagent-control'") &&
    patchText.includes("'@deepseek-ai/dsh-tool-subagent-control'")
);

console.log(
  `\npreset-contract: ${failed === 0 ? 'ok' : `${failed} failed`} (${presetPath}, ${patchPath})`
);
process.exit(failed === 0 ? 0 : 1);
