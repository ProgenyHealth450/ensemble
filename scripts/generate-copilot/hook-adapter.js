#!/usr/bin/env node
'use strict';

/**
 * Copilot -> Claude Code hook adapter. Shipped as `.github/ensemble/hook-adapter.js`.
 *
 *   node .github/ensemble/hook-adapter.js <ClaudeEvent> <matcher> <command>
 *
 * Copilot runs a hook with its own JSON payload on stdin and its own answer contract. The
 * Ensemble hook scripts read Claude Code's payload (`hook_event_name`, `session_id`, `cwd`,
 * `tool_name`, `tool_input`, `prompt`, `stop_hook_active`) and answer with Claude Code's exit
 * codes (0 allow, 2 block with the reason on stderr) or a Claude decision object on stdout.
 * This adapter rebuilds the Claude payload from the Copilot one, runs the original script with
 * it, and translates the answer:
 *
 *   PreToolUse         exit 2 -> {"permissionDecision":"deny","permissionDecisionReason":<stderr>}
 *   Stop, SubagentStop exit 2 -> {"decision":"block","reason":<stderr>}
 *   PermissionRequest  Claude {hookSpecificOutput:{decision:{behavior}}} -> {"behavior":...,"message":...}
 *   other events       exit 2 -> the reason on stderr, exit 0 (Copilot ignores the answer)
 *
 * The Claude `matcher` is applied here, over the Claude name of the Copilot tool, because the
 * matcher in the Copilot file is only a coarse filter. A hook that does not match exits 0
 * without running the script.
 *
 * The command's `.github/ensemble/...` paths are resolved against this file's own location
 * (`<root>/.github/ensemble/hook-adapter.js`), so the hook works whether Ensemble is installed
 * into the repository or as a Copilot plugin, and whatever the working directory is.
 *
 * Payload fields are the ones GitHub documents for Copilot hooks (camelCase: sessionId, cwd,
 * toolName, toolArgs, toolResult, prompt, reason) plus the snake_case spelling Copilot uses in
 * its Claude-compatible format; a field that is absent stays absent, never guessed.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

/** `<root>` of the installed layout: this file is `<root>/.github/ensemble/hook-adapter.js`. */
const INSTALL_ROOT = path.resolve(__dirname, '..', '..');

/** Copilot tool name -> the Claude Code tool name a `matcher` was written against. */
const TOOL_NAMES = {
  bash: 'Bash',
  powershell: 'Bash',
  shell: 'Bash',
  execute: 'Bash',
  run_in_terminal: 'Bash',
  view: 'Read',
  read: 'Read',
  create: 'Write',
  edit: 'Edit',
  apply_patch: 'Edit',
  grep: 'Grep',
  rg: 'Grep',
  glob: 'Glob',
  search: 'Grep',
  task: 'Task',
  agent: 'Task',
  skill: 'Skill',
  web_fetch: 'WebFetch',
  ask_user: 'AskUserQuestion',
};

/** `/ensemble-<name>` (the Copilot slash command) -> `/ensemble:<name>` (what the hooks parse). */
const COPILOT_COMMAND_RE = /^(\s*)\/ensemble-([a-z0-9][a-z0-9-]*)(?=\s|$)/;

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function parseJson(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function snakeCase(key) {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

function claudeToolName(copilotName) {
  if (typeof copilotName !== 'string') return undefined;
  return TOOL_NAMES[copilotName] || copilotName;
}

/** The Claude Code payload for a Copilot payload of the given Claude event. */
function toClaudePayload(event, copilot) {
  const base = {};
  for (const [key, value] of Object.entries(copilot)) base[snakeCase(key)] = value;
  base.hook_event_name = event;
  base.cwd = copilot.cwd || base.cwd || process.cwd();
  if (copilot.sessionId !== undefined) base.session_id = copilot.sessionId;

  const toolName = claudeToolName(copilot.toolName !== undefined ? copilot.toolName : base.tool_name);
  if (toolName !== undefined) base.tool_name = toolName;

  const rawArgs = copilot.toolArgs !== undefined ? copilot.toolArgs : copilot.toolInput !== undefined ? copilot.toolInput : base.tool_input;
  if (rawArgs !== undefined) {
    const args = typeof rawArgs === 'string' ? parseJson(rawArgs) : rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};
    if (toolName === 'Bash' && typeof args.command !== 'string') {
      const command = args.cmd || args.commandLine || args.input;
      if (typeof command === 'string') args.command = command;
    }
    base.tool_input = args;
  }
  if (copilot.toolResult !== undefined) base.tool_response = copilot.toolResult;

  if (event === 'UserPromptSubmit' && typeof base.prompt === 'string') {
    base.prompt = base.prompt.replace(COPILOT_COMMAND_RE, '$1/ensemble:$2');
  }
  for (const key of ['tool_args', 'tool_result', 'session_id_']) if (key in base && key !== 'session_id') delete base[key];
  return base;
}

/**
 * One alternative of a Claude matcher against a tool name, without building a RegExp from the
 * matcher: every hooks.json matcher in this repository is a `|` list of tool names in which
 * `.*` or `*` stands for "anything" (`Bash|mcp__.*`). Each alternative is split on those
 * wildcards and the literal pieces must appear in order, the first at the start and the last
 * at the end.
 */
function matchesOne(alternative, toolName) {
  const pieces = alternative.split(/\.\*|\*/);
  if (pieces.length === 1) return toolName === alternative;
  let at = 0;
  for (let i = 0; i < pieces.length; i += 1) {
    const piece = pieces[i];
    if (i === 0) {
      if (!toolName.startsWith(piece)) return false;
      at = piece.length;
    } else if (i === pieces.length - 1) {
      return piece === '' || (toolName.endsWith(piece) && toolName.length - piece.length >= at);
    } else {
      const found = toolName.indexOf(piece, at);
      if (found === -1) return false;
      at = found + piece.length;
    }
  }
  return true;
}

function matches(matcher, toolName) {
  if (!matcher) return true;
  if (!toolName) return false;
  return matcher.split('|').map((m) => m.trim()).some((m) => matchesOne(m, toolName));
}

/** The original Claude command, with its `.github/ensemble/` paths made absolute and a bare script run by node. */
function resolveCommand(command) {
  const rootForShell = INSTALL_ROOT.split(path.sep).join('/');
  let resolved = command.replace(/\.github\/ensemble\//g, `${rootForShell}/.github/ensemble/`);
  if (/^\s*"?[^\s"]+\.c?js"?\s*$/.test(resolved)) resolved = `node ${resolved}`;
  return resolved;
}

function answer(event, result) {
  const stderr = (result.stderr || '').trim();
  const stdout = (result.stdout || '').trim();
  if (stderr) process.stderr.write(`${stderr}\n`);

  if (event === 'PermissionRequest') {
    const claude = parseJson(stdout);
    const decision = claude.hookSpecificOutput && claude.hookSpecificOutput.decision;
    const behavior = decision && decision.behavior;
    if (behavior === 'allow' || behavior === 'deny') {
      process.stdout.write(`${JSON.stringify({ behavior, ...(stderr ? { message: stderr } : {}) })}\n`);
    }
    return 0;
  }
  if (result.status === 2) {
    const reason = stderr || 'blocked by an Ensemble hook';
    if (event === 'PreToolUse') {
      process.stdout.write(`${JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: reason })}\n`);
    } else if (event === 'Stop' || event === 'SubagentStop') {
      process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
    }
  }
  return 0;
}

function main(argv) {
  const [event, matcher, command] = argv;
  if (!event || !command) {
    process.stderr.write('usage: hook-adapter.js <ClaudeEvent> <matcher> <command>\n');
    return 0;
  }
  const payload = toClaudePayload(event, parseJson(readStdin()));
  if ((event === 'PreToolUse' || event === 'PostToolUse' || event === 'PermissionRequest') && !matches(matcher, payload.tool_name)) {
    return 0;
  }

  // A cwd the payload names but this host cannot spawn in (a POSIX-style path on Windows, a
  // directory that is gone) falls back to the process cwd; the script still gets the payload's.
  let cwd = process.cwd();
  try {
    if (fs.statSync(payload.cwd).isDirectory()) cwd = payload.cwd;
  } catch {
    // keep the process cwd
  }
  const result = spawnSync(resolveCommand(command), {
    shell: true,
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR || payload.cwd, ENSEMBLE_HOOK_HOST: 'copilot' },
    windowsHide: true,
  });
  if (result.error) {
    process.stderr.write(`ensemble hook-adapter: could not run the hook (${result.error.code || result.error.message}): ${command}\n`);
    return 0;
  }
  return answer(event, result);
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = { toClaudePayload, matches, claudeToolName, resolveCommand, answer, TOOL_NAMES, INSTALL_ROOT, main };
