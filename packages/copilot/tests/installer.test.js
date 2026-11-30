'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PACKAGE_DIR = path.resolve(__dirname, '..');
const INSTALLER = path.join(PACKAGE_DIR, 'bin', 'install.js');
const SOURCE = path.join(PACKAGE_DIR, '.github');
const manifest = JSON.parse(fs.readFileSync(path.join(SOURCE, 'ensemble', 'manifest.json'), 'utf8'));

function run(args) {
  return spawnSync(process.execPath, [INSTALLER, ...args], { encoding: 'utf8' });
}

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-install-'));
  // A real project already has a .github/ with its own content.
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'name: ci\n');
  fs.mkdirSync(path.join(dir, '.github', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'agents', 'mine.agent.md'), '---\ndescription: mine\n---\n');
  return dir;
}

describe('ensemble-copilot-install', () => {
  const dirs = [];
  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  test('prints usage without a target', () => {
    const result = run([]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Usage: ensemble-copilot-install');
  });

  test('copies every manifest file except the plugin-only entries into .github/ and leaves the rest of .github/ alone', () => {
    const dir = fresh();
    dirs.push(dir);
    const result = run([dir]);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    for (const rel of manifest.files) {
      const pluginOnly = manifest.pluginOnly.includes(rel.split('/')[0]);
      const exists = fs.existsSync(path.join(dir, '.github', ...rel.split('/')));
      expect({ rel, exists }).toEqual({ rel, exists: !pluginOnly });
    }
    expect(fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8')).toBe('name: ci\n');
    expect(fs.existsSync(path.join(dir, '.github', 'agents', 'mine.agent.md'))).toBe(true);
    const copied = fs.readFileSync(path.join(dir, '.github', 'copilot-instructions.md'));
    expect(copied.equals(fs.readFileSync(path.join(SOURCE, 'copilot-instructions.md')))).toBe(true);
  });

  test('refuses a second install without --force and replaces with --force, removing stale files from the previous manifest', () => {
    const dir = fresh();
    dirs.push(dir);
    expect(run([dir]).status).toBe(0);
    const again = run([dir]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('--force');

    // Simulate an older install that shipped a file this version no longer has.
    const stale = path.join(dir, '.github', 'skills', 'gone', 'SKILL.md');
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, '---\nname: gone\ndescription: old\n---\n');
    const installed = path.join(dir, '.github', 'ensemble', 'manifest.json');
    const previous = JSON.parse(fs.readFileSync(installed, 'utf8'));
    previous.files.push('skills/gone/SKILL.md');
    fs.writeFileSync(installed, JSON.stringify(previous));
    fs.writeFileSync(path.join(dir, '.github', 'copilot-instructions.md'), 'edited\n');

    const forced = run([dir, '--force']);
    expect({ status: forced.status, stderr: forced.stderr }).toEqual({ status: 0, stderr: '' });
    expect(forced.stdout).toContain('removed 1 stale');
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(path.dirname(stale))).toBe(false);
    expect(fs.readFileSync(path.join(dir, '.github', 'copilot-instructions.md'), 'utf8')).not.toBe('edited\n');
    expect(fs.existsSync(path.join(dir, '.github', 'agents', 'mine.agent.md'))).toBe(true);
  });

  test('--link links the owned top-level entries, refuses when they exist, and replaces them with --force', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-link-'));
    dirs.push(dir);
    const linked = run([dir, '--link']);
    expect({ status: linked.status, stderr: linked.stderr }).toEqual({ status: 0, stderr: '' });
    for (const entry of ['agents', 'prompts', 'skills', 'hooks', 'ensemble', 'copilot-instructions.md']) {
      const target = path.join(dir, '.github', entry);
      expect({ entry, link: fs.lstatSync(target).isSymbolicLink() }).toEqual({ entry, link: true });
    }
    // Reading through the link reaches the package's files.
    expect(fs.existsSync(path.join(dir, '.github', 'skills', 'ensemble-create-prd', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.github', 'plugin'))).toBe(false);

    const refused = run([dir, '--link']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('--force');

    const forced = run([dir, '--link', '--force']);
    expect(forced.status).toBe(0);
    expect(fs.lstatSync(path.join(dir, '.github', 'skills')).isSymbolicLink()).toBe(true);
  });
});
