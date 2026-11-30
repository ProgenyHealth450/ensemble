'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const generator = require('../../../scripts/generate-copilot/index.js');
const { MIRROR_PACKAGES } = require('../../../scripts/lib/mirror-packages');
const { spawnSync } = require('child_process');
const { findSkillDirs } = require('../../../scripts/validate-skills.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PACKAGES_DIR = path.join(ROOT, 'packages');
const OUTPUT_DIR = path.join(ROOT, 'packages', 'copilot', '.github');
const { LAYOUT, TOOL_MAP, HOOK_EVENT_MAP, UNSUPPORTED_HOOKS, EXCLUDED_PACKAGES } = generator;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const frontmatterOf = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error(`${file}: no frontmatter`);
  return { data: yaml.load(match[1]), body: text.slice(match[0].length) };
};

/** Source packages: every directory under packages/ that is not a mirror or a runtime layer. */
function sourcePackages() {
  return fs
    .readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !EXCLUDED_PACKAGES.has(e.name))
    .map((e) => e.name)
    .sort();
}

function sourceAgents() {
  return sourcePackages().flatMap((pkg) => {
    const dir = path.join(PACKAGES_DIR, pkg, 'agents');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => ({ pkg, file: path.join(dir, f) })) : [];
  });
}

function sourceCommands() {
  return sourcePackages().flatMap((pkg) => {
    const dir = path.join(PACKAGES_DIR, pkg, 'commands');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => ({ pkg, file: path.join(dir, f) })) : [];
  });
}

function sourceSkills() {
  return sourcePackages().flatMap((pkg) => {
    const dir = path.join(PACKAGES_DIR, pkg, 'skills');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => fs.existsSync(path.join(dir, name, 'SKILL.md')))
      .map((name) => ({ pkg, name, dir: path.join(dir, name) }));
  });
}

const KNOWN_TOOL_IDS = new Set(Object.values(TOOL_MAP).flatMap((entry) => entry.ids));

describe('generated agents', () => {
  const agentFiles = fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.agents)).filter((f) => f.endsWith('.agent.md')).sort();

  test('every source agent YAML has exactly one .agent.md, named after the agent', () => {
    expect(MIRROR_PACKAGES.has('pi') && MIRROR_PACKAGES.has('full')).toBe(true);
    const expected = sourceAgents().map((a) => path.basename(a.file, '.yaml') + '.agent.md').sort();
    expect(agentFiles).toEqual(expected);
  });

  test.each(fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.agents)).filter((f) => f.endsWith('.agent.md')))(
    '%s has a valid Copilot frontmatter and body',
    (file) => {
      const { data, body } = frontmatterOf(path.join(OUTPUT_DIR, LAYOUT.agents, file));
      expect(data.name).toBe(file.replace(/\.agent\.md$/, ''));
      expect(typeof data.description).toBe('string');
      expect(data.description.length).toBeGreaterThan(0);
      expect(Array.isArray(data.tools)).toBe(true);
      for (const id of data.tools) expect({ file, id, known: KNOWN_TOOL_IDS.has(id) }).toEqual({ file, id, known: true });
      expect(new Set(data.tools).size).toBe(data.tools.length);
      expect(data.model).toBeUndefined();
      expect(body.length).toBeLessThanOrEqual(generator.AGENT_BODY_MAX_CHARS);
      expect(body).toContain('running in GitHub Copilot');
    }
  );

  test('tools are translated from the source list and every partially supported tool is noted in the body', () => {
    for (const { file } of sourceAgents()) {
      const base = path.basename(file, '.yaml');
      const source = frontmatterOf(path.join(path.dirname(file), `${base}.md`)).data;
      const sourceTools = Array.isArray(source.tools) ? source.tools : [];
      const { data, body } = frontmatterOf(path.join(OUTPUT_DIR, LAYOUT.agents, `${base}.agent.md`));
      const { tools, partial } = generator.translateTools(sourceTools);
      expect({ base, tools: data.tools }).toEqual({ base, tools });
      for (const p of partial) {
        expect({ base, tool: p.tool, noted: body.includes(`- \`${p.tool}\` (`) }).toEqual({ base, tool: p.tool, noted: true });
      }
      if (partial.length === 0) expect(body).not.toContain('## Copilot tool notes');
    }
  });

  test('translateTools drops an unknown tool with a note and keeps order without duplicates', () => {
    const result = generator.translateTools(['Grep', 'Glob', 'Read', 'Mystery', 'TodoWrite']);
    expect(result.tools).toEqual(['search', 'read', 'todo']);
    expect(result.dropped).toEqual([{ tool: 'Mystery', note: expect.stringContaining('No Copilot equivalent') }]);
    expect(result.partial.map((p) => p.tool)).toEqual(['TodoWrite']);
  });
});

describe('generated prompt files', () => {
  test('every command YAML has a prompt file named ensemble-<command>, hidden ones under _hidden/', () => {
    for (const { file } of sourceCommands()) {
      const manifest = yaml.load(fs.readFileSync(file, 'utf8'));
      const base = path.basename(file, '.yaml');
      const hidden = manifest.metadata && manifest.metadata.visibility === 'hidden';
      const rel = `${hidden ? LAYOUT.hiddenPrompts : LAYOUT.prompts}/ensemble-${base}.prompt.md`;
      const promptFile = path.join(OUTPUT_DIR, ...rel.split('/'));
      expect({ base, exists: fs.existsSync(promptFile) }).toEqual({ base, exists: true });
      const { data, body } = frontmatterOf(promptFile);
      expect(data.name).toBe(`ensemble-${base}`);
      expect(data.agent).toBe('agent');
      expect(typeof data.description).toBe('string');
      const skillPath = `.github/skills/${manifest.skill}/SKILL.md`;
      expect(body).toContain(`\`${skillPath}\``);
      expect(fs.existsSync(path.join(OUTPUT_DIR, 'skills', manifest.skill, 'SKILL.md'))).toBe(true);
      expect(body).toContain(`/ensemble-${base}`);
    }
  });

  test('no prompt file exists without a source command', () => {
    const commands = new Set(sourceCommands().map((c) => `ensemble-${path.basename(c.file, '.yaml')}.prompt.md`));
    const visible = fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.prompts)).filter((f) => f.endsWith('.prompt.md'));
    const hidden = fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.hiddenPrompts)).filter((f) => f.endsWith('.prompt.md'));
    for (const f of [...visible, ...hidden]) expect({ f, known: commands.has(f) }).toEqual({ f, known: true });
    expect(visible.length + hidden.length).toBe(commands.size);
  });
});

describe('copied skills', () => {
  const shipped = fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.skills)).sort();

  test('the skill count matches the source skill count, name for name', () => {
    expect(shipped).toEqual(sourceSkills().map((s) => s.name).sort());
  });

  test('each SKILL.md equals its source after the plugin-root rewrite and the Copilot adaptations, and is byte-identical when neither applies', () => {
    const manifest = readJson(path.join(OUTPUT_DIR, LAYOUT.manifest));
    const rewritten = new Set(manifest.skills.filter((s) => s.rewrittenPluginRoot).map((s) => s.name));
    const adapted = new Map(manifest.skills.map((s) => [s.name, s.copilotAdaptations]));
    const skillByCommand = new Map(
      sourceCommands().map((c) => [path.basename(c.file, '.yaml'), yaml.load(fs.readFileSync(c.file, 'utf8')).skill])
    );
    const commandBySkill = new Map([...skillByCommand].map(([cmd, skill]) => [skill, `ensemble-${cmd}`]));
    for (const skill of sourceSkills()) {
      const source = fs.readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
      const out = fs.readFileSync(path.join(OUTPUT_DIR, LAYOUT.skills, skill.name, 'SKILL.md'), 'utf8');
      const needsRewrite = /\$\{?CLAUDE_PLUGIN_ROOT\}?\//.test(source);
      expect({ name: skill.name, rewritten: rewritten.has(skill.name) }).toEqual({ name: skill.name, rewritten: needsRewrite });
      const afterRewrite = needsRewrite ? generator.rewritePluginRoot(source, skill.pkg, skillByCommand).text : source;
      const expected = generator.adaptSkillForCopilot(afterRewrite, commandBySkill.get(skill.name) || skill.name);
      expect({ name: skill.name, adaptations: adapted.get(skill.name) }).toEqual({ name: skill.name, adaptations: expected.adaptations });
      expect(out).toBe(expected.text);
      if (!needsRewrite && expected.adaptations.length === 0) {
        expect({ name: skill.name, identical: out === source }).toEqual({ name: skill.name, identical: true });
      }
    }
  });

  test('no shipped skill carries disable-model-invocation: Copilot CLI refuses the skill tool call its own slash command makes', () => {
    for (const name of shipped) {
      const { data } = frontmatterOf(path.join(OUTPUT_DIR, LAYOUT.skills, name, 'SKILL.md'));
      expect({ name, flag: data['disable-model-invocation'] }).toEqual({ name, flag: undefined });
    }
  });

  test('every shipped skill that uses $ARGUMENTS states the arguments once right under the frontmatter, naming its slash command', () => {
    const manifest = readJson(path.join(OUTPUT_DIR, LAYOUT.manifest));
    const commandOf = new Map(manifest.prompts.map((p) => [p.skill, p.command]));
    let count = 0;
    for (const name of shipped) {
      const { body } = frontmatterOf(path.join(OUTPUT_DIR, LAYOUT.skills, name, 'SKILL.md'));
      if (!/\$ARGUMENTS\b/.test(body)) continue;
      count += 1;
      const note = `> Arguments for this run: $ARGUMENTS\n> That is the text the user typed after \`/${commandOf.get(name) || name}\`, or after the skill name in their prompt.`;
      expect({ name, startsWithNote: body.replace(/^\n+/, '').startsWith(note) }).toEqual({ name, startsWithNote: true });
      expect({ name, blankLineAfterNote: /> If it is empty, the user passed no arguments\.\n\n[^\n>]/.test(body) }).toEqual({ name, blankLineAfterNote: true });
      expect({ name, placeholderOnceInNote: (body.slice(0, body.indexOf('\n\n', 2)).match(/\$ARGUMENTS/g) || []).length }).toEqual({ name, placeholderOnceInNote: 1 });
    }
    expect(count).toBeGreaterThan(0);
  });

  test('adaptSkillForCopilot unit: drops the flag, states the arguments once, leaves other skills untouched', () => {
    const plain = '---\nname: x\ndescription: d\n---\n\nBody.\n';
    expect(generator.adaptSkillForCopilot(plain, 'x')).toEqual({ text: plain, adaptations: [] });
    const flagged = '---\nname: x\ndescription: d\ndisable-model-invocation: true\nmetadata:\n  version: "1"\n---\n\nUse $ARGUMENTS here.\n';
    const result = generator.adaptSkillForCopilot(flagged, 'ensemble-x');
    expect(result.adaptations).toEqual(['model-invocation', 'arguments']);
    expect(result.text).toBe(
      '---\nname: x\ndescription: d\nmetadata:\n  version: "1"\n---\n\n> Arguments for this run: $ARGUMENTS\n> That is the text the user typed after `/ensemble-x`, or after the skill name in their prompt. If the line\n> above still shows a dollar-sign placeholder, nothing was substituted: use the text after the command instead.\n> If it is empty, the user passed no arguments.\n\nUse $ARGUMENTS here.\n'
    );
    const again = generator.adaptSkillForCopilot(result.text, 'ensemble-x');
    expect(again.adaptations).toEqual(['arguments']);
  });

  test('references, reference, scripts, REFERENCE.md and adapter.yaml ship beside SKILL.md and nothing else', () => {
    const allowed = (entry) => ['SKILL.md', 'REFERENCE.md', 'adapter.yaml', 'references', 'reference', 'scripts'].includes(entry);
    for (const name of shipped) {
      const entries = fs.readdirSync(path.join(OUTPUT_DIR, LAYOUT.skills, name));
      for (const entry of entries) expect({ name, entry, allowed: allowed(entry) }).toEqual({ name, entry, allowed: true });
    }
    for (const skill of sourceSkills()) {
      for (const entry of fs.readdirSync(skill.dir)) {
        if (!allowed(entry) || entry === 'SKILL.md') continue;
        expect({ name: skill.name, entry, shipped: fs.existsSync(path.join(OUTPUT_DIR, LAYOUT.skills, skill.name, entry)) }).toEqual({ name: skill.name, entry, shipped: true });
      }
    }
  });

  test('every shipped skill conforms to the Agent Skills spec (skills-ref), as the pi and codex output must', () => {
    const dirs = findSkillDirs(path.join(OUTPUT_DIR, LAYOUT.skills));
    expect(dirs.length).toBe(shipped.length);
    // skills-ref is ESM-only and jest's CommonJS sandbox cannot import() it, so validate in a child process.
    const script = `
      const { findSkillDirs, validateSkillDir } = require(process.argv[1]);
      (async () => {
        const failures = [];
        for (const dir of findSkillDirs(process.argv[2])) {
          const errors = await validateSkillDir(dir);
          if (errors.length > 0) failures.push({ dir, errors });
        }
        process.stdout.write(JSON.stringify(failures));
      })().catch((e) => { process.stderr.write(String(e && e.stack)); process.exit(2); });`;
    const result = spawnSync(process.execPath, ['-e', script, path.join(ROOT, 'scripts', 'validate-skills.js'), path.join(OUTPUT_DIR, LAYOUT.skills)], { encoding: 'utf8' });
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toEqual([]);
  }, 120000);
});

describe('hooks', () => {
  const hookFile = readJson(path.join(OUTPUT_DIR, LAYOUT.hooksFile));
  const manifest = readJson(path.join(OUTPUT_DIR, LAYOUT.manifest));
  const readme = fs.readFileSync(path.join(ROOT, 'packages', 'copilot', 'README.md'), 'utf8');

  test('the hook file has version 1 and only the mapped Copilot events, each entry runs through the adapter', () => {
    expect(hookFile.version).toBe(1);
    const allowed = new Set(Object.values(HOOK_EVENT_MAP).map((m) => m.event));
    for (const [event, entries] of Object.entries(hookFile.hooks)) {
      expect({ event, allowed: allowed.has(event) }).toEqual({ event, allowed: true });
      for (const entry of entries) {
        expect(entry.type).toBe('command');
        expect(entry.bash).toContain('/.github/ensemble/hook-adapter.js');
        expect(entry.powershell).toContain('/.github/ensemble/hook-adapter.js');
        expect(entry.bash).toContain('${COPILOT_PLUGIN_ROOT:-$(git rev-parse --show-toplevel');
        expect(entry.bash.endsWith('|| exit 0')).toBe(true);
      }
    }
  });

  test('every source hook is either translated or listed as unsupported, and the README names every unsupported and partial event', () => {
    let sourceHooks = 0;
    for (const pkg of sourcePackages()) {
      const file = path.join(PACKAGES_DIR, pkg, 'hooks', 'hooks.json');
      if (!fs.existsSync(file)) continue;
      for (const groups of Object.values(readJson(file).hooks)) for (const g of groups) sourceHooks += g.hooks.length;
    }
    expect(manifest.hooks.translated.length + manifest.hooks.unsupported.length).toBe(sourceHooks);
    for (const u of manifest.hooks.unsupported) {
      expect({ event: u.event, inReadme: readme.includes(`\`${u.event}\``) }).toEqual({ event: u.event, inReadme: true });
    }
    for (const event of Object.keys(UNSUPPORTED_HOOKS)) {
      expect({ event, inReadme: readme.includes(`\`${event}\``) }).toEqual({ event, inReadme: true });
    }
    for (const p of manifest.hooks.partial) {
      expect({ event: p.event, inReadme: readme.includes(`\`${p.event}\``) }).toEqual({ event: p.event, inReadme: true });
    }
  });

  test('translateMatcher widens Claude tool names to Copilot names and keeps unknown patterns', () => {
    expect(generator.translateMatcher('Bash')).toBe('bash|powershell|shell|execute');
    expect(generator.translateMatcher('Bash|mcp__.*')).toBe('bash|powershell|shell|execute|mcp__.*');
    expect(generator.translateMatcher('Skill|Task|Agent')).toBe('skill|task');
    expect(generator.translateMatcher('')).toBe('');
  });
});

describe('plugin-root rewriting and vendoring', () => {
  test('no generated text file still names ${CLAUDE_PLUGIN_ROOT} or $CLAUDE_PLUGIN_ROOT', () => {
    const offenders = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) {
          if (full === path.join(OUTPUT_DIR, 'ensemble', 'lib')) continue; // vendored JS reads the env var; not generated text
          walk(full);
        } else if (/\.(md|json|yaml|yml|sh|txt)$/.test(name)) {
          if (/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/.test(fs.readFileSync(full, 'utf8'))) offenders.push(path.relative(OUTPUT_DIR, full));
        }
      }
    };
    walk(OUTPUT_DIR);
    expect(offenders).toEqual([]);
  });

  test('rewritePluginRoot applies its three rules', () => {
    const skillByCommand = new Map([['beads-build-wave', 'ensemble-beads-build-wave']]);
    const { text, needsVendor } = generator.rewritePluginRoot(
      'a ${CLAUDE_PLUGIN_ROOT}/skills/git/x.sh b $CLAUDE_PLUGIN_ROOT/commands/ensemble/beads-build-wave.md c ${CLAUDE_PLUGIN_ROOT}/lib/trd-cli.js',
      'development',
      skillByCommand
    );
    expect(text).toBe('a .github/skills/git/x.sh b .github/skills/ensemble-beads-build-wave/SKILL.md c .github/ensemble/lib/development/lib/trd-cli.js');
    expect([...needsVendor]).toEqual(['development']);
  });

  test('every rewritten path points at a file that ships', () => {
    const missing = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (/\.md$/.test(name)) {
          const text = fs.readFileSync(full, 'utf8');
          for (const m of text.matchAll(/\.github\/ensemble\/lib\/[A-Za-z0-9_./-]+\.(?:js|cjs|sh|json|yaml)/g)) {
            if (!fs.existsSync(path.join(OUTPUT_DIR, ...m[0].replace(/^\.github\//, '').split('/')))) missing.push(`${path.relative(OUTPUT_DIR, full)}: ${m[0]}`);
          }
        }
      }
    };
    walk(path.join(OUTPUT_DIR, LAYOUT.skills));
    walk(path.join(OUTPUT_DIR, LAYOUT.agents));
    expect(missing).toEqual([]);
  });

  test('each vendored package carries a package.json with the dependencies its source declares', () => {
    const manifest = readJson(path.join(OUTPUT_DIR, LAYOUT.manifest));
    for (const v of manifest.vendored) {
      const vendorPkg = readJson(path.join(OUTPUT_DIR, 'ensemble', 'lib', v.package, 'package.json'));
      const sourcePkg = readJson(path.join(PACKAGES_DIR, v.package, 'package.json'));
      expect({ pkg: v.package, deps: vendorPkg.dependencies }).toEqual({ pkg: v.package, deps: sourcePkg.dependencies || {} });
      expect(v.files).toBeGreaterThan(0);
    }
  });
});

describe('--check', () => {
  test('reports a changed, a missing and a stale file against an edited copy of the output', () => {
    const os = require('os');
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-check-'));
    try {
      const { output } = generator.generate({ packagesDir: PACKAGES_DIR, outputDir: scratch, dryRun: false, verbose: false });
      output.flush();
      expect(generator.diffAgainstDisk(output)).toEqual([]);
      fs.appendFileSync(path.join(scratch, 'copilot-instructions.md'), 'edited\n');
      fs.rmSync(path.join(scratch, 'agents', 'code-reviewer.agent.md'));
      fs.writeFileSync(path.join(scratch, 'agents', 'extra.agent.md'), '---\ndescription: x\n---\n');
      expect(generator.diffAgainstDisk(output)).toEqual(['missing: agents/code-reviewer.agent.md', 'changed: copilot-instructions.md', 'stale: agents/extra.agent.md']);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }, 60000);
});

describe('determinism', () => {
  test('two generations produce byte-identical file sets, and the committed output is current (--check)', () => {
    const options = { packagesDir: PACKAGES_DIR, outputDir: OUTPUT_DIR, dryRun: true, verbose: false };
    const first = generator.generate(options).output;
    const second = generator.generate(options).output;
    expect(second.sortedPaths()).toEqual(first.sortedPaths());
    for (const rel of first.sortedPaths()) {
      expect({ rel, same: first.files.get(rel).equals(second.files.get(rel)) }).toEqual({ rel, same: true });
    }
    expect(generator.diffAgainstDisk(first)).toEqual([]);
  }, 60000);
});
