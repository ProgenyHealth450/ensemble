'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ADAPTER = path.resolve(__dirname, '..', '.github', 'ensemble', 'hook-adapter.js');
const adapter = require(ADAPTER);

function runAdapter(event, matcher, command, payload) {
  return spawnSync(process.execPath, [ADAPTER, event, matcher, command], { input: JSON.stringify(payload), encoding: 'utf8' });
}

/** A hook script written to a temp file; `node <file>` is the command the adapter runs. */
function script(body) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-hook-')), 'hook.js');
  fs.writeFileSync(file, body);
  return `node "${file}"`;
}

describe('hook-adapter payload translation', () => {
  test('preToolUse: Copilot camelCase fields become the Claude payload, toolArgs is parsed from JSON, tool names map back', () => {
    const payload = adapter.toClaudePayload('PreToolUse', {
      sessionId: 's1',
      timestamp: 1,
      cwd: '/work',
      toolName: 'bash',
      toolArgs: JSON.stringify({ command: 'git push --force' }),
    });
    expect(payload).toEqual(
      expect.objectContaining({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/work', tool_name: 'Bash', tool_input: { command: 'git push --force' } })
    );
    expect(payload.toolArgs).toBeUndefined();
  });

  test('a Claude-compatible snake_case payload passes through', () => {
    const payload = adapter.toClaudePayload('PostToolUse', { session_id: 's2', tool_name: 'task', tool_input: { subagent_type: 'code-reviewer' }, cwd: '/w' });
    expect(payload).toEqual(expect.objectContaining({ hook_event_name: 'PostToolUse', session_id: 's2', tool_name: 'Task', tool_input: { subagent_type: 'code-reviewer' } }));
  });

  test('UserPromptSubmit rewrites the Copilot slash command to the Claude form the lifecycle hook parses', () => {
    expect(adapter.toClaudePayload('UserPromptSubmit', { sessionId: 's', cwd: '/w', prompt: '/ensemble-create-prd a widget' }).prompt).toBe('/ensemble:create-prd a widget');
    expect(adapter.toClaudePayload('UserPromptSubmit', { sessionId: 's', cwd: '/w', prompt: 'plain text' }).prompt).toBe('plain text');
  });

  test('matchers apply over the Claude tool name', () => {
    expect(adapter.matches('Bash', 'Bash')).toBe(true);
    expect(adapter.matches('Bash|mcp__.*', 'Read')).toBe(false);
    expect(adapter.matches('Bash|mcp__.*', 'mcp__github__search')).toBe(true);
    expect(adapter.matches('Bash|mcp__.*', 'Bashful')).toBe(false);
    expect(adapter.matches('Skill|Task|Agent', 'Task')).toBe(true);
    expect(adapter.matches('*', 'Anything')).toBe(true);
    expect(adapter.matches('mcp__*__search', 'mcp__github__search')).toBe(true);
    expect(adapter.matches('mcp__*__search', 'mcp__github__list')).toBe(false);
    expect(adapter.matches('', undefined)).toBe(true);
    expect(adapter.claudeToolName('powershell')).toBe('Bash');
    expect(adapter.claudeToolName('skill')).toBe('Skill');
  });

  test('resolveCommand makes .github/ensemble/ paths absolute against the install root and runs a bare script with node', () => {
    const root = adapter.INSTALL_ROOT.split(path.sep).join('/');
    expect(adapter.resolveCommand('node ".github/ensemble/lib/guards/hooks/pre-bash.js"')).toBe(`node "${root}/.github/ensemble/lib/guards/hooks/pre-bash.js"`);
    expect(adapter.resolveCommand('.github/ensemble/lib/permitter/hooks/permitter.js')).toBe(`node ${root}/.github/ensemble/lib/permitter/hooks/permitter.js`);
  });
});

describe('generated hook file, end to end through bash as a plugin', () => {
  const PACKAGE_DIR = path.resolve(__dirname, '..');
  const hooks = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, '.github', 'hooks', 'ensemble.json'), 'utf8')).hooks;
  const hasBash = spawnSync('bash', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout === 'ok\n';
  const maybe = hasBash ? test : test.skip;

  function runHook(entry, payload, env = {}) {
    return spawnSync('bash', ['-c', entry.bash], {
      input: JSON.stringify({ sessionId: 'e2e', timestamp: 1, cwd: PACKAGE_DIR, ...payload }),
      encoding: 'utf8',
      cwd: os.tmpdir(), // not the repository: the command must not depend on the cwd
      env: { ...process.env, COPILOT_PLUGIN_ROOT: PACKAGE_DIR, ...env },
    });
  }

  maybe('the preToolUse hook runs the real guards script and denies a force push to a protected branch', () => {
    const result = runHook(hooks.preToolUse[0], { toolName: 'bash', toolArgs: JSON.stringify({ command: 'git push --force origin main' }) });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('force push to protected branch') });
  });

  maybe('the preToolUse hook answers nothing for an allowed command and for a tool the matcher does not name', () => {
    expect(runHook(hooks.preToolUse[0], { toolName: 'bash', toolArgs: JSON.stringify({ command: 'ls' }) }).stdout).toBe('');
    expect(runHook(hooks.preToolUse[0], { toolName: 'view', toolArgs: '{}' }).stdout).toBe('');
  });

  maybe('a hook whose adapter cannot be found fails open with exit 0', () => {
    const result = runHook(hooks.preToolUse[0], { toolName: 'bash', toolArgs: JSON.stringify({ command: 'git push --force origin main' }) }, { COPILOT_PLUGIN_ROOT: os.tmpdir() });
    expect({ status: result.status, stdout: result.stdout }).toEqual({ status: 0, stdout: '' });
  });
});

describe('hook-adapter answers', () => {
  const blocking = script('process.stderr.write("blocked: protected branch"); process.exit(2);');
  const passing = script('process.exit(0);');
  const allowing = script('process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PermissionRequest",decision:{behavior:"allow"}}}));');
  const echo = script('const i = require("fs").readFileSync(0, "utf8"); require("fs").writeFileSync(process.env.ECHO_FILE, i);');

  test('PreToolUse exit 2 becomes a Copilot deny decision with the reason', () => {
    const result = runAdapter('PreToolUse', 'Bash', blocking, { sessionId: 's', cwd: process.cwd(), toolName: 'bash', toolArgs: '{"command":"git push"}' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ permissionDecision: 'deny', permissionDecisionReason: 'blocked: protected branch' });
  });

  test('PreToolUse for a tool the matcher does not name never runs the script', () => {
    const result = runAdapter('PreToolUse', 'Bash', blocking, { sessionId: 's', cwd: process.cwd(), toolName: 'view', toolArgs: '{}' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
  });

  test('Stop and SubagentStop exit 2 become a block decision; exit 0 answers nothing', () => {
    const stop = runAdapter('Stop', '', blocking, { sessionId: 's', cwd: process.cwd() });
    expect(JSON.parse(stop.stdout)).toEqual({ decision: 'block', reason: 'blocked: protected branch' });
    const sub = runAdapter('SubagentStop', '', passing, { sessionId: 's', cwd: process.cwd() });
    expect({ status: sub.status, stdout: sub.stdout }).toEqual({ status: 0, stdout: '' });
  });

  test('PermissionRequest translates the Claude decision object to the Copilot behavior object', () => {
    const result = runAdapter('PermissionRequest', 'Bash', allowing, { sessionId: 's', cwd: process.cwd(), toolName: 'bash', toolArgs: '{"command":"npm test"}' });
    expect(JSON.parse(result.stdout)).toEqual({ behavior: 'allow' });
  });

  test('the original script receives the Claude payload on stdin with CLAUDE_PROJECT_DIR set', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-echo-')), 'in.json');
    const result = spawnSync(process.execPath, [ADAPTER, 'UserPromptSubmit', '', echo], {
      input: JSON.stringify({ sessionId: 's9', cwd: process.cwd(), prompt: '/ensemble-retro' }),
      encoding: 'utf8',
      env: { ...process.env, ECHO_FILE: file },
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(expect.objectContaining({ hook_event_name: 'UserPromptSubmit', session_id: 's9', prompt: '/ensemble:retro' }));
  });
});
