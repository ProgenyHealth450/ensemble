#!/usr/bin/env node
'use strict';

/**
 * GitHub Copilot generator.
 *
 * Reads the Ensemble sources (packages/<pkg>/agents/*.yaml, packages/<pkg>/commands/*.yaml,
 * packages/<pkg>/skills/<name>/SKILL.md, packages/<pkg>/hooks/hooks.json) and writes the
 * GitHub Copilot customization layout into packages/copilot/.github/:
 *
 *   .github/copilot-instructions.md            repository instructions (the AGENTS.md role)
 *   .github/agents/<name>.agent.md             custom agents (VS Code, Copilot CLI, cloud agent)
 *   .github/prompts/ensemble-<cmd>.prompt.md   prompt files, /ensemble-<cmd> in VS Code
 *   .github/skills/<name>/SKILL.md             Agent Skills, copied from the sources; a command
 *                                              skill is also /ensemble-<cmd> in VS Code and the CLI
 *   .github/hooks/ensemble.json                the hooks whose semantics Copilot honours
 *   .github/ensemble/lib/<pkg>/...             vendored runtime files that ${CLAUDE_PLUGIN_ROOT}
 *                                              paths now point at (under lib/, which the repo's
 *                                              lint ignores as it does every vendored tree)
 *   .github/ensemble/hook-adapter.js           the hook adapter, and manifest.json for the installer
 *   .github/plugin/plugin.json                 Copilot CLI plugin manifest (legacy format), so
 *                                              the package installs with `copilot plugin install`
 *
 * Shape and conventions follow scripts/generate-codex/index.js: a JS generator under scripts/
 * that shares scripts/lib (mirror-packages, skill-backed-command, file-discovery) and owns its
 * output directory outright. Output is deterministic: sorted iteration, LF line endings, no
 * timestamps, so `--check` can diff a fresh generation against the committed tree.
 *
 * The Copilot formats, tool identifiers and hook contracts were confirmed against the GitHub
 * and VS Code documentation listed in docs/TRD/TRD-2026-c0295a43-ensemble-copilot-runtime.md.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { globSync } = require('glob');
const { toGlobPattern } = require('../lib/file-discovery');
const { MIRROR_PACKAGES, owningPackage } = require('../lib/mirror-packages');
const { isSkillBacked, resolveSkillFile } = require('../lib/skill-backed-command');

const ROOT = path.resolve(__dirname, '..', '..');
const PACKAGES_DIR = path.join(ROOT, 'packages');
const COPILOT_PACKAGE_DIR = path.join(PACKAGES_DIR, 'copilot');
const OUTPUT_DIR = path.join(COPILOT_PACKAGE_DIR, '.github');

/** Marker every generated file carries, so a reader knows where to edit. */
const GENERATED_BY = 'scripts/generate-copilot/index.js';

/**
 * Packages that are never a source: the mirrors (pi, full) plus the other runtime layers,
 * which hold generated output and no agents, commands, skills or hooks of their own.
 */
const EXCLUDED_PACKAGES = new Set([...MIRROR_PACKAGES, 'codex', 'opencode', 'copilot']);

/** Relative paths below the output directory, `/`-separated, used by the installer and tests. */
const LAYOUT = {
  instructions: 'copilot-instructions.md',
  agents: 'agents',
  prompts: 'prompts',
  hiddenPrompts: 'prompts/_hidden',
  skills: 'skills',
  hooks: 'hooks',
  hooksFile: 'hooks/ensemble.json',
  ensemble: 'ensemble',
  vendor: 'ensemble/lib',
  adapter: 'ensemble/hook-adapter.js',
  manifest: 'ensemble/manifest.json',
  plugin: 'plugin',
  pluginManifest: 'plugin/plugin.json',
};

/** Top-level entries under .github/ that only matter when the package is a Copilot plugin. */
const PLUGIN_ONLY_ENTRIES = new Set([LAYOUT.plugin]);

/** The slash-command prefix: `/ensemble-<command>` matches the Pi and Codex naming. */
const COMMAND_PREFIX = 'ensemble-';

/** Copilot caps a custom agent's prompt body at this many characters. */
const AGENT_BODY_MAX_CHARS = 30000;
/** VS Code caps a skill name and description at these lengths. */
const SKILL_NAME_MAX_CHARS = 64;
const SKILL_DESCRIPTION_MAX_CHARS = 1024;

// ---------------------------------------------------------------------------
// Tool mapping (Claude Code tool name -> Copilot tool identifiers)
// ---------------------------------------------------------------------------

/**
 * Copilot custom agents list tools by identifier in the `tools:` frontmatter. The portable
 * aliases `execute`, `read`, `edit`, `search`, `agent`, `web` and `todo` are documented for
 * VS Code, Copilot CLI and the cloud agent alike; a Copilot CLI native name (`ask_user`,
 * `skill`, `web_fetch`) covers what no alias does; every surface ignores an identifier it does
 * not know. So a tool with an equivalent emits its alias plus, where the alias does not reach
 * the CLI, the CLI name; a tool with none would be dropped (no source tool is in that case).
 *
 * `surfaces` names where the equivalent works; a tool that is not available everywhere gets a
 * note in the agent body so the agent knows what to do instead.
 */
const TOOL_MAP = {
  Read: { ids: ['read'], surfaces: 'all' },
  Write: { ids: ['edit'], surfaces: 'all' },
  Edit: { ids: ['edit'], surfaces: 'all' },
  NotebookEdit: { ids: ['edit'], surfaces: 'all' },
  Bash: { ids: ['execute'], surfaces: 'all' },
  Grep: { ids: ['search'], surfaces: 'all' },
  Glob: { ids: ['search'], surfaces: 'all' },
  Task: { ids: ['agent'], surfaces: 'all' },
  WebFetch: { ids: ['web', 'web_fetch'], surfaces: 'VS Code and Copilot CLI; not Copilot in the cloud' },
  WebSearch: { ids: ['web'], surfaces: 'VS Code only, and only as page fetching; no surface has web search' },
  TodoWrite: { ids: ['todo'], surfaces: 'VS Code only' },
  AskUserQuestion: { ids: ['ask_user', 'vscode/askQuestions'], surfaces: 'Copilot CLI, and VS Code when the session provides it; not Copilot in the cloud' },
  Skill: { ids: ['skill'], surfaces: 'Copilot CLI only' },
};

/** What an agent should do where a tool's equivalent is missing; appended to the agent body. */
const TOOL_GAP_NOTES = {
  WebFetch: 'Where no web tool is available, ask the user to paste the page content.',
  WebSearch: 'Where no web tool is available, ask the user for the URL or the facts you need.',
  TodoWrite: 'Elsewhere, keep the task list in your reply or in a scratch file.',
  AskUserQuestion: 'Elsewhere, ask the question in a plain chat message and wait for the reply.',
  Skill: 'Elsewhere, skills load by description; read the skill\'s `SKILL.md` under `.github/skills/` directly when you need it.',
};

/**
 * Agent model tiers (`metadata.model: high|medium|low`) map to Claude Code's portable aliases
 * in the Claude generator. A Copilot agent's `model:` is a model name (VS Code), a
 * `provider/id` (Copilot CLI) or ignored (cloud agent); no one value fits all three, so a tier
 * is translated to nothing and the user's default model applies on every surface.
 */
const MODEL_TIERS = new Set(['high', 'medium', 'low']);

// ---------------------------------------------------------------------------
// Hook mapping (Claude Code hook events -> Copilot hook events)
// ---------------------------------------------------------------------------

/**
 * A Claude Code event is translated when Copilot fires an event at the same moment AND the
 * hook's answer can be honoured the same way; the adapter (hook-adapter.js) rebuilds the Claude
 * payload and translates the answer. `partial` records what the Copilot surface does not honour.
 */
const HOOK_EVENT_MAP = {
  PreToolUse: { event: 'preToolUse' },
  PostToolUse: { event: 'postToolUse' },
  Stop: { event: 'agentStop' },
  SubagentStop: { event: 'subagentStop' },
  SessionEnd: { event: 'sessionEnd' },
  UserPromptSubmit: {
    event: 'userPromptSubmitted',
    partial: 'Copilot runs the hook but ignores its answer: a Claude Code hook that blocks the prompt (exit 2) only produces a warning here.',
  },
  PermissionRequest: {
    event: 'permissionRequest',
    partial: 'Copilot CLI only: the cloud agent pre-approves every tool and VS Code does not fire the event. A Claude `mcp__*` matcher never matches a Copilot MCP tool name.',
  },
};

/** Claude Code events with no Copilot counterpart, and why. Every entry is in the README. */
const UNSUPPORTED_HOOKS = {
  StopFailure: 'Copilot has no event for a turn that ended in an API error; `errorOccurred` fires for any error, including tool errors mid-turn, so the Ensemble lifecycle "failed" signal would fire at the wrong moments.',
  SessionStart: 'Not used by any Ensemble package.',
  Notification: 'Not used by any Ensemble package.',
  PreCompact: 'Not used by any Ensemble package.',
};

/**
 * Claude Code tool names (as written in a `matcher`) -> the Copilot tool names the same
 * matcher must catch. Copilot compiles the matcher as `^(?:PATTERN)$` against its own tool name.
 */
const MATCHER_TOOL_NAMES = {
  Bash: ['bash', 'powershell', 'shell', 'execute'],
  Read: ['view', 'read'],
  Write: ['create'],
  Edit: ['edit', 'apply_patch'],
  Grep: ['grep', 'rg'],
  Glob: ['glob'],
  Task: ['task'],
  Agent: ['task'],
  Skill: ['skill'],
  WebFetch: ['web_fetch'],
};

// ---------------------------------------------------------------------------
// CLI and I/O helpers
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = {
    dryRun: argv.includes('--dry-run'),
    verbose: argv.includes('--verbose'),
    check: argv.includes('--check'),
    outputDir: OUTPUT_DIR,
    packagesDir: PACKAGES_DIR,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--output-dir' && argv[i + 1]) options.outputDir = path.resolve(argv[i + 1]);
    if (argv[i] === '--packages-dir' && argv[i + 1]) options.packagesDir = path.resolve(argv[i + 1]);
  }
  return options;
}

function log(verbose, message) {
  if (verbose) process.stdout.write(`${message}\n`);
}

function readFile(filePath) {
  return fs.readFileSync(filePath, 'utf-8');
}

/** Normalize CRLF/CR to LF so output does not depend on the checkout's line-ending setting. */
function normalizeLineEndings(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function parseFrontmatter(markdown) {
  const normalized = normalizeLineEndings(markdown);
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { data: {}, content: normalized };
  let data;
  try {
    data = yaml.load(match[1]) || {};
  } catch {
    data = {};
  }
  return { data, content: normalized.slice(match[0].length) };
}

function yamlFrontmatter(data) {
  return `---\n${yaml.dump(data, { lineWidth: 1000, noRefs: true }).trimEnd()}\n---\n`;
}

/** The files this generator writes, collected first and written once, so `--check` can compare. */
class Output {
  constructor({ outputDir, dryRun, verbose }) {
    this.outputDir = outputDir;
    this.dryRun = dryRun;
    this.verbose = verbose;
    /** @type {Map<string, Buffer>} `/`-separated path relative to outputDir -> bytes */
    this.files = new Map();
  }

  /** Register a text file (LF line endings, one trailing newline). */
  text(rel, content) {
    this.bytes(rel, Buffer.from(normalizeLineEndings(content).replace(/\n*$/, '\n'), 'utf-8'));
  }

  /** Register a file byte for byte. */
  bytes(rel, buffer) {
    const key = rel.split(path.sep).join('/');
    const other = this.files.get(key);
    if (other !== undefined && !other.equals(buffer)) {
      throw new Error(`Copilot output collision: ${key} would be written twice with different content`);
    }
    this.files.set(key, buffer);
  }

  /** Register a copy of a source file (byte for byte). */
  copy(sourcePath, rel) {
    this.bytes(rel, fs.readFileSync(sourcePath));
  }

  sortedPaths() {
    return [...this.files.keys()].sort();
  }

  /** Replace the output directory with exactly the registered files. */
  flush() {
    if (this.dryRun) {
      for (const rel of this.sortedPaths()) log(this.verbose, `[dry-run] write ${rel}`);
      return;
    }
    fs.rmSync(this.outputDir, { recursive: true, force: true });
    for (const rel of this.sortedPaths()) {
      const dest = path.join(this.outputDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, this.files.get(rel));
      log(this.verbose, `write ${rel}`);
    }
  }
}

/** Every file below `dir` as `/`-separated relative paths, sorted; dotfiles skipped. */
function filesBelow(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const entry = path.join(dir, name);
    const stat = fs.statSync(entry);
    if (stat.isDirectory()) {
      for (const rel of filesBelow(entry)) out.push(`${name}/${rel}`);
    } else if (stat.isFile()) {
      out.push(name);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Source discovery
// ---------------------------------------------------------------------------

function sourcePackages(packagesDir) {
  return fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !EXCLUDED_PACKAGES.has(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function discover(packagesDir, pattern) {
  return globSync(toGlobPattern(path.join(packagesDir, pattern)))
    .filter((file) => !EXCLUDED_PACKAGES.has(owningPackage(file, packagesDir)))
    .sort();
}

/** `packages/<pkg>/skills/<name>/SKILL.md` for every source skill, sorted by skill name. */
function discoverSkills(packagesDir) {
  const skills = [];
  for (const pkg of sourcePackages(packagesDir)) {
    const skillsDir = path.join(packagesDir, pkg, 'skills');
    if (!fs.existsSync(skillsDir)) continue;
    for (const name of fs.readdirSync(skillsDir).sort()) {
      const dir = path.join(skillsDir, name);
      if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
      skills.push({ name, pkg, dir, skillFile: path.join(dir, 'SKILL.md') });
    }
  }
  const byName = new Map();
  for (const skill of skills) {
    const other = byName.get(skill.name);
    if (other) {
      throw new Error(
        `Skill name collision: "${skill.name}" is shipped by packages ${other.pkg} and ${skill.pkg}; ` +
          'Copilot skills are keyed by directory name, so every skill name must be unique.'
      );
    }
    byName.set(skill.name, skill);
  }
  return skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ---------------------------------------------------------------------------
// ${CLAUDE_PLUGIN_ROOT} rewriting
// ---------------------------------------------------------------------------

/** `${CLAUDE_PLUGIN_ROOT}` and `$CLAUDE_PLUGIN_ROOT`, the two spellings the sources use. */
const PLUGIN_ROOT_RE = /\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g;

/**
 * Rewrite plugin-root paths to the installed Copilot layout. Three rules, in order:
 *   1. `<root>/skills/<rest>`               -> `.github/skills/<rest>` (skills ship flat)
 *   2. `<root>/commands/ensemble/<cmd>.md`  -> `.github/skills/<skill>/SKILL.md` for a
 *      skill-backed command (the Claude stub only pointed at that skill anyway)
 *   3. `<root>`                             -> `.github/ensemble/lib/<pkg>` (the vendored package)
 * The package is the one that owns the file being rewritten, so `lib/x.js` lands on the copy
 * of that package's lib/. Returns the text and the packages whose runtime it now relies on.
 * The paths are relative to the repository when Ensemble is installed into it and to the
 * plugin directory when it is installed as a plugin; copilot-instructions.md says so.
 */
function rewritePluginRoot(text, pkg, skillByCommand) {
  const needsVendor = new Set();
  const rewritten = text
    .replace(/(\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b)\/skills\//g, `.github/${LAYOUT.skills}/`)
    .replace(/(\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b)\/commands\/ensemble\/([a-z0-9-]+)\.md/g, (whole, _root, cmd) => {
      const skill = skillByCommand.get(cmd);
      return skill ? `.github/${LAYOUT.skills}/${skill}/SKILL.md` : whole;
    })
    .replace(PLUGIN_ROOT_RE, () => {
      needsVendor.add(pkg);
      return `.github/${LAYOUT.vendor}/${pkg}`;
    });
  return { text: rewritten, needsVendor };
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

/** Directories inside a skill that ship with it; everything else is authoring material. */
const SKILL_SHIPPED_DIRS = new Set(['references', 'reference', 'scripts']);
/** Files directly inside a skill that ship beside SKILL.md. */
const SKILL_SHIPPED_FILES = new Set(['REFERENCE.md', 'adapter.yaml']);
/** Shipped text files that may name a plugin-root path and so go through rewritePluginRoot. */
const REWRITABLE_RE = /\.(md|sh|txt|yaml|yml)$/;

function checkSkill(skill, rootDir) {
  const { data } = parseFrontmatter(readFile(skill.skillFile));
  const where = path.relative(rootDir, skill.skillFile).split(path.sep).join('/');
  if (data.name !== skill.name) {
    throw new Error(`${where}: frontmatter name "${data.name}" must equal the directory name; Copilot does not load the skill otherwise.`);
  }
  if (skill.name.length > SKILL_NAME_MAX_CHARS) {
    throw new Error(`${where}: skill name is longer than ${SKILL_NAME_MAX_CHARS} characters.`);
  }
  if (typeof data.description !== 'string' || !data.description.trim()) {
    throw new Error(`${where}: a Copilot skill needs a description.`);
  }
  if (data.description.length > SKILL_DESCRIPTION_MAX_CHARS) {
    throw new Error(`${where}: description is longer than ${SKILL_DESCRIPTION_MAX_CHARS} characters.`);
  }
  return data;
}

/**
 * Adapt one SKILL.md to what Copilot runs. Two edits, each applied only when it is needed:
 *
 *   1. `disable-model-invocation` is dropped from the frontmatter. On Copilot CLI the flag only
 *      blocks the model's own `skill` tool call ("Skill model invocation disabled: <skill>"); a
 *      slash command injects the skill as <skill-context> regardless. But a skill named in prose
 *      ("use the ensemble-create-prd skill: ...") is loaded through that tool call, so with the
 *      flag the prose form fails, and the model wastes a turn on the refused call after a slash
 *      command too. Without it, VS Code and the CLI still list the skill as a slash command; the
 *      model may also load it by description.
 *   2. `$ARGUMENTS`: Copilot CLI substitutes the text after the slash command for every
 *      occurrence inside the skill body (observed on CLI 1.0.114), but a sentence such as "if no
 *      description was passed as arguments" has no placeholder, so a small model cannot tell that
 *      arguments arrived and halts. The note under the frontmatter states the arguments once, at
 *      the top, through the same placeholder. On a surface that does not substitute, the note
 *      says so and falls back to the text after the command. The placeholder appears once in the
 *      note, so a substituted note never contradicts itself.
 *
 * Returns the text and the list of adaptations applied (`'model-invocation'`, `'arguments'`).
 */
function adaptSkillForCopilot(text, commandName) {
  const adaptations = [];
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return { text, adaptations };
  let frontmatter = match[1];
  let body = text.slice(match[0].length);

  const withoutFlag = frontmatter.replace(/^disable-model-invocation:[^\n]*\n?/m, '');
  if (withoutFlag !== frontmatter) {
    frontmatter = withoutFlag.replace(/\n$/, '');
    adaptations.push('model-invocation');
  }

  if (/\$ARGUMENTS\b/.test(body)) {
    const note = [
      `> Arguments for this run: $ARGUMENTS`,
      `> That is the text the user typed after \`/${commandName}\`, or after the skill name in their prompt. If the line`,
      `> above still shows a dollar-sign placeholder, nothing was substituted: use the text after the command instead.`,
      `> If it is empty, the user passed no arguments.`,
      '',
      '',
    ].join('\n');
    body = `\n${note}${body.replace(/^\n+/, '')}`;
    adaptations.push('arguments');
  }

  return { text: `---\n${frontmatter}\n---\n${body}`, adaptations };
}

/**
 * Copy every source skill to `.github/skills/<name>/`. SKILL.md is byte-identical to the source
 * unless it names a `${CLAUDE_PLUGIN_ROOT}` path, which is rewritten (rewritePluginRoot), or
 * needs one of the two Copilot adaptations (adaptSkillForCopilot), and nothing else. The
 * skill's `references/`, `reference/` and `scripts/` directories, its
 * `REFERENCE.md` and its `adapter.yaml` ship with it, byte for byte: those are what a SKILL.md
 * names by relative path. Templates, examples, fixtures and tests stay behind.
 */
function copySkills(output, { packagesDir, rootDir = ROOT, skillByCommand }) {
  const skills = discoverSkills(packagesDir);
  const vendor = new Set();
  const rewritten = [];
  const adapted = new Map();
  const commandBySkill = new Map();
  for (const [cmd, skillName] of skillByCommand || []) commandBySkill.set(skillName, `ensemble-${cmd}`);
  for (const skill of skills) {
    const data = checkSkill(skill, rootDir);
    skill.description = data.description.trim().replace(/\s+/g, ' ');
    const destDir = `${LAYOUT.skills}/${skill.name}`;
    const source = normalizeLineEndings(readFile(skill.skillFile));
    const { text: rewrittenText, needsVendor } = rewritePluginRoot(source, skill.pkg, skillByCommand);
    if (rewrittenText !== source) rewritten.push(skill.name);
    for (const p of needsVendor) vendor.add(p);
    const { text, adaptations } = adaptSkillForCopilot(rewrittenText, commandBySkill.get(skill.name) || skill.name);
    if (adaptations.length) adapted.set(skill.name, adaptations);
    output.bytes(`${destDir}/SKILL.md`, Buffer.from(text, 'utf-8'));

    for (const entry of fs.readdirSync(skill.dir).sort()) {
      if (entry.startsWith('.') || entry === 'SKILL.md') continue;
      const full = path.join(skill.dir, entry);
      const stat = fs.statSync(full);
      if (stat.isFile() && SKILL_SHIPPED_FILES.has(entry)) {
        output.copy(full, `${destDir}/${entry}`);
      } else if (stat.isDirectory() && SKILL_SHIPPED_DIRS.has(entry)) {
        for (const rel of filesBelow(full)) {
          const sourceFile = path.join(full, ...rel.split('/'));
          if (!REWRITABLE_RE.test(rel)) {
            output.copy(sourceFile, `${destDir}/${entry}/${rel}`);
            continue;
          }
          const content = normalizeLineEndings(readFile(sourceFile));
          const r = rewritePluginRoot(content, skill.pkg, skillByCommand);
          for (const p of r.needsVendor) vendor.add(p);
          if (r.text === content) output.copy(sourceFile, `${destDir}/${entry}/${rel}`);
          else output.bytes(`${destDir}/${entry}/${rel}`, Buffer.from(r.text, 'utf-8'));
        }
      }
    }
  }
  return { skills, vendor, rewritten, adapted };
}

// ---------------------------------------------------------------------------
// Commands -> prompt files
// ---------------------------------------------------------------------------

/**
 * One prompt file per command YAML. Every command in the tree is a manifest pointing at a
 * skill, so the prompt file is a stub that sends the model to the shipped skill, exactly as the
 * Claude Code stub does with `${CLAUDE_PLUGIN_ROOT}` resolved to the installed layout. The
 * skill and its references/ already ship under `.github/skills/`, where VS Code and Copilot
 * CLI also expose the skill itself as `/<skill name>`.
 *
 * Hidden commands (`metadata.visibility: hidden`) are written to `prompts/_hidden/`, which
 * VS Code does not scan (prompt locations are not recursive), as Pi does with `prompts/_hidden/`;
 * the dispatcher that routes to them reads the skill by path, so they stay reachable.
 */
function generatePrompts(output, { packagesDir, rootDir = ROOT }) {
  const commandYamlFiles = discover(packagesDir, '*/commands/*.yaml');
  const prompts = [];
  const skillByCommand = new Map();

  const manifests = commandYamlFiles.map((yamlFile) => {
    const manifest = yaml.load(normalizeLineEndings(readFile(yamlFile))) || {};
    const baseName = path.basename(yamlFile, '.yaml');
    if (!isSkillBacked(manifest)) {
      throw new Error(
        `${path.relative(rootDir, yamlFile)}: not a skill-backed command. The Copilot generator ` +
          'renders a prompt file as a stub over the command\'s skill and has no renderer for a prompt ' +
          'written in the YAML itself; convert the command with scripts/migrate-command-to-skill.js.'
      );
    }
    let skillFile;
    try {
      skillFile = resolveSkillFile(yamlFile, manifest.skill);
    } catch (err) {
      throw new Error(`${path.relative(rootDir, yamlFile)}: ${err.message}`, { cause: err });
    }
    skillByCommand.set(baseName, manifest.skill);
    return { yamlFile, baseName, manifest, skillFile };
  });

  for (const { yamlFile, baseName, manifest } of manifests) {
    const meta = manifest.metadata || {};
    const hidden = meta.visibility === 'hidden';
    const commandName = `${COMMAND_PREFIX}${baseName}`;
    const description = String(meta.description || `Run the Ensemble command /${commandName}`).trim().replace(/\s+/g, ' ');
    const skillPath = `.github/${LAYOUT.skills}/${manifest.skill}/SKILL.md`;
    const skillDir = `.github/${LAYOUT.skills}/${manifest.skill}/`;

    const frontmatter = {
      name: commandName,
      description,
      agent: 'agent',
      ...(meta.argument_hint ? { 'argument-hint': String(meta.argument_hint) } : {}),
    };

    const body = [
      `<!-- Generated by ${GENERATED_BY} from ${path.relative(rootDir, yamlFile).split(path.sep).join('/')}. DO NOT EDIT; edit the skill. -->`,
      '',
      `Read the file \`${skillPath}\` and follow its instructions exactly; resolve any relative`,
      `paths in it against \`${skillDir}\`. Wherever that file refers to its ARGUMENTS, use the text the`,
      `user typed after \`/${commandName}\`; when nothing follows the command, the arguments are empty.`,
      '',
    ].join('\n');

    const rel = `${hidden ? LAYOUT.hiddenPrompts : LAYOUT.prompts}/${commandName}.prompt.md`;
    output.text(rel, `${yamlFrontmatter(frontmatter)}\n${body}`);
    prompts.push({ command: commandName, skill: manifest.skill, hidden, file: rel, description });
  }

  return { prompts, skillByCommand };
}

// ---------------------------------------------------------------------------
// Agents -> .agent.md
// ---------------------------------------------------------------------------

/**
 * Translate the Claude tool list. Returns the Copilot identifiers (source order, no
 * duplicates), the tools whose equivalent is missing on some surface (`partial`), and the
 * tools with no equivalent at all (`dropped`).
 */
function translateTools(tools) {
  const ids = [];
  const partial = [];
  const dropped = [];
  for (const tool of tools) {
    const entry = Object.prototype.hasOwnProperty.call(TOOL_MAP, tool) ? TOOL_MAP[tool] : null;
    if (entry === null) {
      dropped.push({ tool, note: `No Copilot equivalent is known for \`${tool}\`; it is not in the tool list.` });
      continue;
    }
    for (const id of entry.ids) if (!ids.includes(id)) ids.push(id);
    if (entry.surfaces !== 'all') {
      partial.push({ tool, ids: entry.ids, surfaces: entry.surfaces, note: TOOL_GAP_NOTES[tool] || '' });
    }
  }
  return { tools: ids, partial, dropped };
}

/**
 * One `.agent.md` per agent YAML. Frontmatter: name, description, tools (translated). The
 * body is the generated Claude Code agent Markdown (the YAML rendered by npm run generate),
 * with plugin-root paths rewritten and a trailing note for each tool that is missing somewhere.
 */
function generateAgents(output, { packagesDir, rootDir = ROOT, skillByCommand }) {
  const agentYamlFiles = discover(packagesDir, '*/agents/*.yaml');
  const agents = [];
  const vendor = new Set();

  for (const yamlFile of agentYamlFiles) {
    const pkg = owningPackage(yamlFile, packagesDir);
    const baseName = path.basename(yamlFile, '.yaml');
    const where = path.relative(rootDir, yamlFile).split(path.sep).join('/');
    const markdownPath = path.join(path.dirname(yamlFile), `${baseName}.md`);
    if (!fs.existsSync(markdownPath)) {
      throw new Error(`${where}: no generated ${baseName}.md beside it; run npm run generate first.`);
    }
    const { data, content } = parseFrontmatter(readFile(markdownPath));
    const name = data.name || baseName;
    const description = String(data.description || `${name} specialist`).trim();
    const sourceTools = Array.isArray(data.tools) ? data.tools : [];
    const { tools, partial, dropped } = translateTools(sourceTools);
    const model = typeof data.model === 'string' && !MODEL_TIERS.has(data.model) && !data.model.startsWith('@') ? data.model : undefined;

    const stripped = content.replace(/<!--\s*DO NOT EDIT[^>]*-->\n?/g, '').replace(/<!--\s*To modify this file[^>]*-->\n?/g, '').trim();
    const { text, needsVendor } = rewritePluginRoot(stripped, pkg, skillByCommand);
    for (const p of needsVendor) vendor.add(p);

    const notes = partial.length || dropped.length
      ? [
          '',
          '## Copilot tool notes',
          '',
          'This agent was translated from its Ensemble definition. Where a tool from the source is not available on every Copilot surface, this is what applies:',
          '',
          ...partial.map((p) => `- \`${p.tool}\` (\`${p.ids.join('`, `')}\`): ${p.surfaces}. ${p.note}`.trim()),
          ...dropped.map((d) => `- \`${d.tool}\`: ${d.note}`),
          '',
        ]
      : [];

    const body = [
      `<!-- Generated by ${GENERATED_BY} from ${where}. DO NOT EDIT; edit the YAML and regenerate. -->`,
      '',
      `You are the Ensemble agent \`${name}\` running in GitHub Copilot. Ensemble skills are under \`.github/skills/\` and its runtime files under \`.github/ensemble/\`; those paths are relative to the repository when Ensemble is installed into it, and to the plugin directory when it is installed as a Copilot plugin. Read a skill's \`SKILL.md\` when its description matches the task.`,
      '',
      text,
      ...notes,
    ].join('\n');

    if (body.length > AGENT_BODY_MAX_CHARS) {
      throw new Error(`${where}: the Copilot agent body is ${body.length} characters; Copilot allows ${AGENT_BODY_MAX_CHARS}.`);
    }

    const frontmatter = { name, description, tools, ...(model ? { model } : {}) };
    output.text(`${LAYOUT.agents}/${name}.agent.md`, `${yamlFrontmatter(frontmatter)}\n${body}`);
    agents.push({ name, description, pkg, tools, partialTools: partial.map((p) => p.tool), droppedTools: dropped.map((d) => d.tool) });
  }

  return { agents, vendor };
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/** Quote one argument for a POSIX shell. */
function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Quote one argument for PowerShell. */
function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * A Claude `matcher` (an alternation of Claude tool names, or a regex) as a Copilot matcher
 * over Copilot tool names. A part that is not a plain Claude tool name is kept as written, so
 * `mcp__.*` stays a pattern Copilot's `server-tool` names never match; the adapter applies the
 * original matcher again with the names mapped back, so the file's matcher only has to be
 * no narrower than the original.
 */
function translateMatcher(matcher) {
  if (!matcher) return '';
  const parts = matcher.split('|');
  const out = [];
  for (const part of parts) {
    const names = MATCHER_TOOL_NAMES[part];
    if (names) for (const n of names) out.push(n);
    else out.push(part);
  }
  return [...new Set(out)].join('|');
}

/**
 * The adapter invocation for one Claude hook. The adapter sits at
 * `<root>/.github/ensemble/hook-adapter.js`, where `<root>` is the plugin directory when the
 * package runs as a Copilot plugin (the CLI sets COPILOT_PLUGIN_ROOT for plugin hooks) and the
 * repository root otherwise, found with git so the hook does not depend on the process cwd. A
 * missing adapter exits 0 (fail open) rather than making every `preToolUse` deny the tool, which
 * is what a failed command hook does on that event; the adapter itself always exits 0 and
 * answers on stdout.
 */
function adapterCommands(event, matcher, command) {
  const args = `${JSON.stringify(event)} ${JSON.stringify(matcher)}`;
  const rel = `.github/${LAYOUT.adapter}`;
  return {
    bash: `node "\${COPILOT_PLUGIN_ROOT:-$(git rev-parse --show-toplevel 2>/dev/null || echo .)}/${rel}" ${args} ${shellQuote(command)} || exit 0`,
    powershell: `& node "$(if ($env:COPILOT_PLUGIN_ROOT) { $env:COPILOT_PLUGIN_ROOT } elseif ($r = git rev-parse --show-toplevel 2>$null) { $r } else { '.' })/${rel}" ${args} ${psQuote(command)}; exit 0`,
  };
}

/**
 * Translate every package's hooks.json into one Copilot hook file, `.github/hooks/ensemble.json`
 * (Copilot reads every `.github/hooks/*.json`; the plugin manifest names one file). A hook whose
 * event has no Copilot counterpart is recorded under `unsupported`; a translated event with a
 * documented gap carries that gap in `partial`.
 */
function translateHooks(output, { packagesDir, rootDir = ROOT }) {
  const hookFiles = discover(packagesDir, '*/hooks/hooks.json');
  const translated = [];
  const unsupported = [];
  const partial = [];
  const vendor = new Set();
  const copilotHooks = {};

  for (const hookFile of hookFiles) {
    const pkg = owningPackage(hookFile, packagesDir);
    const source = JSON.parse(normalizeLineEndings(readFile(hookFile)));
    const events = source.hooks || {};
    const sourceRel = path.relative(rootDir, hookFile).split(path.sep).join('/');

    for (const event of Object.keys(events).sort()) {
      const mapping = HOOK_EVENT_MAP[event];
      if (!mapping) {
        unsupported.push({ package: pkg, event, source: sourceRel, reason: UNSUPPORTED_HOOKS[event] || 'No Copilot event with the same meaning.' });
        continue;
      }
      for (const group of events[event]) {
        for (const hook of group.hooks || []) {
          if (hook.type !== 'command') {
            unsupported.push({ package: pkg, event, source: sourceRel, reason: `Hook type "${hook.type}" has no Copilot equivalent.` });
            continue;
          }
          const { text: command } = rewritePluginRoot(hook.command, pkg, new Map());
          vendor.add(pkg);
          const matcher = translateMatcher(group.matcher || '');
          const entry = {
            type: 'command',
            ...(matcher ? { matcher } : {}),
            ...adapterCommands(event, group.matcher || '', command),
            ...(hook.timeout ? { timeoutSec: hook.timeout } : {}),
          };
          (copilotHooks[mapping.event] = copilotHooks[mapping.event] || []).push(entry);
          translated.push({ package: pkg, event, copilotEvent: mapping.event, matcher: group.matcher || '', command, source: sourceRel });
          if (mapping.partial) partial.push({ package: pkg, event, copilotEvent: mapping.event, note: mapping.partial });
        }
      }
    }
  }

  if (translated.length > 0) {
    const ordered = {};
    for (const event of Object.keys(copilotHooks).sort()) ordered[event] = copilotHooks[event];
    output.text(LAYOUT.hooksFile, JSON.stringify({ version: 1, hooks: ordered }, null, 2));
    output.copy(path.join(__dirname, 'hook-adapter.js'), LAYOUT.adapter);
  }

  return { translated, unsupported, partial, vendor };
}

// ---------------------------------------------------------------------------
// Vendored runtime
// ---------------------------------------------------------------------------

/** Package subdirectories that ship into `.github/ensemble/<pkg>/` when the package is vendored. */
const VENDORED_DIRS = ['lib', 'toolchain', 'hooks', 'bundle'];
const VENDOR_SKIP_DIRS = new Set(['node_modules', '__tests__', 'tests', 'fixtures']);

function vendorFilesBelow(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (name.startsWith('.') || VENDOR_SKIP_DIRS.has(name)) continue;
    const entry = path.join(dir, name);
    const stat = fs.statSync(entry);
    if (stat.isDirectory()) {
      for (const rel of vendorFilesBelow(entry)) out.push(`${name}/${rel}`);
    } else if (stat.isFile() && !/\.test\.[cm]?js$/.test(name)) {
      out.push(name);
    }
  }
  return out;
}

/**
 * Copy the runtime directories of every package a rewritten `${CLAUDE_PLUGIN_ROOT}` path now
 * points at into `.github/ensemble/lib/<pkg>/`, preserving the package-relative layout (`lib/`, `toolchain/`, `hooks/`, `bundle/`)
 * so the modules' own `require('./sibling')` and `path.join(__dirname, '..', 'toolchain')`
 * lookups keep resolving. A package.json naming the bare dependencies those modules require
 * is written beside them, so `npm install` inside the directory resolves them without the
 * monorepo's hoisted node_modules. `hooks.json` itself is not vendored: it is Claude's.
 */
function vendorPackages(output, { packagesDir, packages }) {
  const vendored = [];
  for (const pkg of [...packages].sort()) {
    const pkgDir = path.join(packagesDir, pkg);
    const files = [];
    for (const sub of VENDORED_DIRS) {
      const dir = path.join(pkgDir, sub);
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
      for (const rel of vendorFilesBelow(dir)) {
        if (sub === 'hooks' && rel === 'hooks.json') continue;
        output.copy(path.join(dir, ...rel.split('/')), `${LAYOUT.vendor}/${pkg}/${sub}/${rel}`);
        files.push(`${sub}/${rel}`);
      }
    }
    const sourcePkg = fs.existsSync(path.join(pkgDir, 'package.json'))
      ? JSON.parse(readFile(path.join(pkgDir, 'package.json')))
      : {};
    const manifest = {
      name: `@sunstone-partners/ensemble-copilot-vendor-${pkg}`,
      version: '1.0.0',
      private: true,
      description: `Runtime files of packages/${pkg} vendored by ${GENERATED_BY}; run npm install here to resolve the dependencies outside the monorepo.`,
      dependencies: sourcePkg.dependencies || {},
    };
    output.text(`${LAYOUT.vendor}/${pkg}/package.json`, JSON.stringify(manifest, null, 2));
    vendored.push({ package: pkg, files: files.length });
  }
  return vendored;
}

// ---------------------------------------------------------------------------
// Instructions, plugin manifest and install manifest
// ---------------------------------------------------------------------------

function buildInstructions({ agents, prompts, skills, hooks }) {
  const visible = prompts.filter((p) => !p.hidden);
  return [
    '# Ensemble for GitHub Copilot',
    '',
    `This repository carries Ensemble: ${agents.length} custom agents, ${visible.length} commands and ${skills.length} Agent Skills, generated from the Ensemble sources by \`${GENERATED_BY}\`.`,
    '',
    '## What Copilot should know',
    '',
    '- Custom agents live in `.github/agents/`; pick one when the task clearly matches its description.',
    '- An Ensemble command is a skill named `ensemble-<name>` in `.github/skills/`, invoked as `/ensemble-<name>` (for example `/ensemble-create-prd`) in VS Code and Copilot CLI. VS Code also has the same commands as prompt files in `.github/prompts/`.',
    '- Other skills in `.github/skills/<name>/SKILL.md` load by description. Framework and test skills (`react`, `dotnet`, `jest`, ...) apply before framework-specific implementation.',
    '- Runtime helpers the skills shell out to are vendored under `.github/ensemble/lib/<package>/`; a skill names the exact script to run. `.github/` paths are relative to this repository, or to the plugin directory when Ensemble is installed as a Copilot plugin.',
    ...(hooks.length ? ['- `.github/hooks/ensemble.json` runs the Ensemble guard, lifecycle and telemetry hooks through `.github/ensemble/hook-adapter.js`.'] : []),
    '',
    '## Recommended workflow',
    '',
    '1. Read the nearest instructions files that apply to the files you touch.',
    '2. Pick a specialized agent when the task clearly matches one.',
    '3. Load the relevant framework or test skill before editing implementation code.',
    '4. Prefer small, verifiable changes and run focused tests after edits.',
    '5. Summarize changed files, the validation you ran and any remaining risks.',
    '',
    '## Agent routing',
    '',
    '- Product and spec work: `product-management-orchestrator`, `documentation-specialist`',
    '- Application code: `backend-developer`, `frontend-developer`, `tech-lead-orchestrator`',
    '- Quality: `code-reviewer`, `deep-debugger`, `test-runner`, `playwright-tester`',
    '- Infrastructure and release: `infrastructure-developer`, `build-orchestrator`, `deployment-orchestrator`',
    '',
    '## Commands',
    '',
    ...visible.map((p) => `- \`/${p.command}\`: ${p.description}`),
    '',
    '## Beads',
    '',
    '- Start with `bv --robot-triage` or `br ready` when working from the issue queue.',
    '- Claim with `br update <id> --status in_progress` and close with `br close <id>` when done.',
    '- Run `br sync --flush-only` before ending a work session that changed bead state.',
    '',
  ].join('\n');
}

/**
 * The Copilot CLI plugin manifest, in the legacy format (the Agent Plugins 1.0 format carries
 * no portable agents or hooks). Paths are relative to the plugin root, `packages/copilot`.
 * Name, version and description are those of packages/copilot/package.json so the three
 * manifests of the package (package.json, .claude-plugin/plugin.json, this) agree.
 */
function buildPluginManifest({ packageJson, hooks }) {
  return {
    name: 'ensemble-copilot',
    version: packageJson.version,
    description: packageJson.description,
    author: packageJson.author,
    homepage: packageJson.homepage,
    repository: packageJson.repository && packageJson.repository.url,
    license: packageJson.license,
    keywords: packageJson.keywords,
    agents: `./.github/${LAYOUT.agents}`,
    skills: `./.github/${LAYOUT.skills}`,
    ...(hooks.length ? { hooks: `./.github/${LAYOUT.hooksFile}` } : {}),
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Generate everything into an Output. Nothing is written until `flush()`. Returns the install
 * manifest as well.
 */
function generate(options) {
  const { packagesDir } = options;
  const packageJson = JSON.parse(readFile(path.join(options.copilotPackageDir || COPILOT_PACKAGE_DIR, 'package.json')));
  const output = new Output(options);

  const { prompts, skillByCommand } = generatePrompts(output, { packagesDir });
  const skillResult = copySkills(output, { packagesDir, skillByCommand });
  const agentResult = generateAgents(output, { packagesDir, skillByCommand });
  const hookResult = translateHooks(output, { packagesDir });

  const vendorSet = new Set([...skillResult.vendor, ...agentResult.vendor, ...hookResult.vendor]);
  const vendored = vendorPackages(output, { packagesDir, packages: vendorSet });

  output.text(
    LAYOUT.instructions,
    buildInstructions({ agents: agentResult.agents, prompts, skills: skillResult.skills, hooks: hookResult.translated })
  );
  output.text(LAYOUT.pluginManifest, JSON.stringify(buildPluginManifest({ packageJson, hooks: hookResult.translated }), null, 2));

  const manifest = {
    generator: GENERATED_BY,
    version: packageJson.version,
    counts: {
      agents: agentResult.agents.length,
      prompts: prompts.filter((p) => !p.hidden).length,
      hiddenPrompts: prompts.filter((p) => p.hidden).length,
      skills: skillResult.skills.length,
      hooks: hookResult.translated.length,
      vendoredPackages: vendored.length,
    },
    agents: agentResult.agents.map((a) => ({ name: a.name, package: a.pkg, tools: a.tools, partialTools: a.partialTools, droppedTools: a.droppedTools })),
    prompts: prompts.map((p) => ({ command: p.command, skill: p.skill, hidden: p.hidden, file: p.file })),
    skills: skillResult.skills.map((s) => ({
      name: s.name,
      package: s.pkg,
      rewrittenPluginRoot: skillResult.rewritten.includes(s.name),
      copilotAdaptations: skillResult.adapted.get(s.name) || [],
    })),
    hooks: { translated: hookResult.translated, partial: hookResult.partial, unsupported: hookResult.unsupported },
    vendored,
    pluginOnly: [...PLUGIN_ONLY_ENTRIES].sort(),
    files: [],
  };
  manifest.files = [...output.sortedPaths(), LAYOUT.manifest].sort();
  output.text(LAYOUT.manifest, JSON.stringify(manifest, null, 2));

  return { output, manifest };
}

/** Compare a fresh generation against the files on disk; returns the differing paths. */
function diffAgainstDisk(output) {
  const differences = [];
  const onDisk = new Set(filesBelow(output.outputDir));
  for (const rel of output.sortedPaths()) {
    const file = path.join(output.outputDir, ...rel.split('/'));
    if (!fs.existsSync(file)) {
      differences.push(`missing: ${rel}`);
      continue;
    }
    if (!fs.readFileSync(file).equals(output.files.get(rel))) differences.push(`changed: ${rel}`);
    onDisk.delete(rel);
  }
  for (const rel of [...onDisk].sort()) differences.push(`stale: ${rel}`);
  return differences;
}

function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const { output, manifest } = generate(options);

  if (options.check) {
    const differences = diffAgainstDisk(output);
    if (differences.length > 0) {
      process.stderr.write(`Copilot output is stale (${differences.length} file(s)); run npm run generate:copilot and commit:\n`);
      for (const d of differences) process.stderr.write(`  ${d}\n`);
      process.exit(1);
    }
    process.stdout.write(`Copilot output is up to date (${output.files.size} files).\n`);
    return;
  }

  output.flush();
  const c = manifest.counts;
  process.stdout.write(
    `Generated Copilot artifacts: ${c.agents} agents, ${c.prompts} prompt files (+${c.hiddenPrompts} hidden), ` +
      `${c.skills} skills, ${c.hooks} hook(s), ${c.vendoredPackages} vendored package(s)${options.dryRun ? ' (dry-run)' : ''}.\n`
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  OUTPUT_DIR,
  LAYOUT,
  PLUGIN_ONLY_ENTRIES,
  TOOL_MAP,
  TOOL_GAP_NOTES,
  HOOK_EVENT_MAP,
  UNSUPPORTED_HOOKS,
  MATCHER_TOOL_NAMES,
  EXCLUDED_PACKAGES,
  COMMAND_PREFIX,
  AGENT_BODY_MAX_CHARS,
  Output,
  discoverSkills,
  rewritePluginRoot,
  adaptSkillForCopilot,
  translateTools,
  translateMatcher,
  adapterCommands,
  copySkills,
  generatePrompts,
  generateAgents,
  translateHooks,
  vendorPackages,
  buildInstructions,
  buildPluginManifest,
  generate,
  diffAgainstDisk,
  parseArgs,
  main,
};
