'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PACKAGE_DIR = path.join(ROOT, 'packages', 'copilot');
const OUTPUT_DIR = path.join(PACKAGE_DIR, '.github');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

describe('ensemble-copilot package structure', () => {
  const pkg = readJson(path.join(PACKAGE_DIR, 'package.json'));
  const plugin = readJson(path.join(PACKAGE_DIR, '.claude-plugin', 'plugin.json'));

  test('package.json has the expected name, bin and publish metadata', () => {
    expect(pkg.name).toBe('@sunstone-partners/ensemble-copilot');
    expect(pkg.bin).toEqual({ 'ensemble-copilot-install': './bin/install.js' });
    expect(pkg.publishConfig).toEqual({ access: 'public' });
    expect(pkg.files).toEqual(expect.arrayContaining(['.github/', 'bin/', '.claude-plugin/', 'README.md', 'CHANGELOG.md']));
    expect(pkg.scripts.prepublishOnly).toContain('npm pack --dry-run');
  });

  test('package.json, plugin.json, the marketplace entries and the Copilot plugin manifest agree on the version', () => {
    expect(plugin.name).toBe('ensemble-copilot');
    expect(plugin.version).toBe(pkg.version);
    for (const file of ['marketplace.json', path.join('.claude-plugin', 'marketplace.json')]) {
      const entry = readJson(path.join(ROOT, file)).plugins.find((p) => p.name === 'ensemble-copilot');
      expect({ file, entry }).toEqual({ file, entry: expect.objectContaining({ version: pkg.version, source: './packages/copilot', category: 'core' }) });
    }
    const copilotManifest = readJson(path.join(OUTPUT_DIR, 'plugin', 'plugin.json'));
    expect(copilotManifest).toEqual(
      expect.objectContaining({
        name: 'ensemble-copilot',
        version: pkg.version,
        agents: './.github/agents',
        skills: './.github/skills',
        hooks: './.github/hooks/ensemble.json',
      })
    );
  });

  test('root package.json exposes the generate, check and install scripts and the check runs in generate:validate', () => {
    const rootPkg = readJson(path.join(ROOT, 'package.json'));
    expect(rootPkg.scripts['generate:copilot']).toBe('node scripts/generate-copilot/index.js');
    expect(rootPkg.scripts['generate:copilot:check']).toBe('node scripts/generate-copilot/index.js --check');
    expect(rootPkg.scripts['install:copilot']).toBe('node scripts/install-copilot-project.js');
    expect(rootPkg.scripts['generate:validate']).toContain('scripts/generate-copilot/index.js --check');
  });

  test('generated Copilot artifacts and the installer exist', () => {
    for (const rel of ['copilot-instructions.md', 'agents', 'prompts', 'skills', 'hooks/ensemble.json', 'ensemble/manifest.json', 'ensemble/hook-adapter.js', 'plugin/plugin.json']) {
      expect({ rel, exists: fs.existsSync(path.join(OUTPUT_DIR, rel)) }).toEqual({ rel, exists: true });
    }
    expect(fs.existsSync(path.join(PACKAGE_DIR, 'bin', 'install.js'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'scripts', 'install-copilot-project.js'))).toBe(true);
  });

  test('copilot-instructions.md stays concise and names the invocation form', () => {
    const text = fs.readFileSync(path.join(OUTPUT_DIR, 'copilot-instructions.md'), 'utf8');
    expect(text.trim().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toContain('/ensemble-create-prd');
    expect(text).toContain('.github/skills/');
  });

  test('the install manifest lists every file in the output directory and nothing else', () => {
    const manifest = readJson(path.join(OUTPUT_DIR, 'ensemble', 'manifest.json'));
    const onDisk = [];
    const walk = (dir, prefix) => {
      for (const name of fs.readdirSync(dir).sort()) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
        else onDisk.push(`${prefix}${name}`);
      }
    };
    walk(OUTPUT_DIR, '');
    expect([...manifest.files].sort()).toEqual([...onDisk].sort());
    expect(manifest.version).toBe(pkg.version);
  });
});
