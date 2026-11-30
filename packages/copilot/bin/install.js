#!/usr/bin/env node
'use strict';

/**
 * Install the generated Copilot layout into a project's .github/ tree.
 *
 *   ensemble-copilot-install <target-dir> [--force] [--link]
 *
 * A target repository already has a `.github/` directory (workflows, templates, its own
 * copilot-instructions.md), so this never replaces `.github/` wholesale. It installs the
 * entries the generator owns, read from `.github/ensemble/manifest.json`:
 *
 *   .github/copilot-instructions.md
 *   .github/agents/<name>.agent.md         one file per Ensemble agent
 *   .github/prompts/ensemble-*.prompt.md   (and prompts/_hidden/)
 *   .github/skills/<name>/                 one directory per skill
 *   .github/hooks/ensemble-*.json
 *   .github/ensemble/                      vendored runtime, hook adapter, manifest
 *
 * The manifest's `pluginOnly` entries (the Copilot plugin manifest under plugin/) are for the
 * package as a plugin and are never installed into a project.
 *
 * Without --force, the install refuses if any of those paths already exists in the target.
 * With --force, existing files at those paths are replaced, and files a previous Ensemble
 * install recorded in the target's manifest that this version no longer ships are removed.
 * Nothing outside the manifest is ever touched.
 *
 * --link symlinks the owned top-level entries (the directories `agents`, `prompts`, `skills`,
 * `hooks`, `ensemble` and the instructions file) to this package instead of copying, for
 * local development. It needs those entries to be absent, or --force to replace them, because
 * a linked `agents/` directory cannot hold the project's own agents as well; a copy install
 * can. On Windows directory links are junctions, which need no elevated privileges.
 */

const fs = require('fs');
const path = require('path');

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(PACKAGE_ROOT, '.github');
const MANIFEST_REL = path.join('ensemble', 'manifest.json');

function usage() {
  console.log('Usage: ensemble-copilot-install <target-dir> [--link] [--force]');
}

function readManifest(dir) {
  const file = path.join(dir, MANIFEST_REL);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** True for a manifest path that only matters when the package runs as a plugin. */
function pluginOnly(manifest, rel) {
  return Array.isArray(manifest.pluginOnly) && manifest.pluginOnly.includes(rel.split('/')[0]);
}

/** The top-level entries (file or directory names directly under .github/) a project install owns. */
function ownedTopLevel(manifest) {
  return [...new Set(manifest.files.filter((rel) => !pluginOnly(manifest, rel)).map((rel) => rel.split('/')[0]))].sort();
}

function copyFile(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function linkEntry(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const isDir = fs.statSync(source).isDirectory();
  if (process.platform === 'win32') {
    fs.symlinkSync(source, target, isDir ? 'junction' : 'file');
  } else {
    fs.symlinkSync(source, target, isDir ? 'dir' : 'file');
  }
}

function exists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function removeEmptyParents(file, stopAt) {
  let dir = path.dirname(file);
  while (dir.startsWith(stopAt + path.sep) && exists(dir) && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

function main(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    usage();
    process.exit(args.length === 0 ? 1 : 0);
  }

  const targetDir = path.resolve(args[0]);
  const link = args.includes('--link');
  const force = args.includes('--force');
  const targetGithub = path.join(targetDir, '.github');

  const manifest = readManifest(SOURCE_DIR);
  if (!manifest || !Array.isArray(manifest.files)) {
    console.error('ensemble-copilot artifacts not found next to installer (run npm run generate:copilot).');
    process.exit(1);
  }

  if (link) {
    const entries = ownedTopLevel(manifest);
    const present = entries.filter((e) => exists(path.join(targetGithub, e)));
    if (present.length > 0 && !force) {
      console.error(`Target .github/ already contains ${present.join(', ')}. Re-run with --force to replace.`);
      process.exit(1);
    }
    for (const e of present) fs.rmSync(path.join(targetGithub, e), { recursive: true, force: true });
    for (const e of entries) linkEntry(path.join(SOURCE_DIR, e), path.join(targetGithub, e));
    console.log(`Symlinked ensemble-copilot into ${targetGithub}`);
    return;
  }

  const files = manifest.files.filter((rel) => !pluginOnly(manifest, rel)).sort();
  const present = files.filter((rel) => exists(path.join(targetGithub, ...rel.split('/'))));
  if (present.length > 0 && !force) {
    console.error(
      `Target .github/ already contains ${present.length} file(s) this package installs ` +
        `(for example ${present[0]}). Re-run with --force to replace.`
    );
    process.exit(1);
  }

  // Files a previous Ensemble install put here that this version no longer ships.
  const previous = readManifest(targetGithub);
  const shipped = new Set(files);
  const stale = previous && Array.isArray(previous.files) ? previous.files.filter((rel) => !shipped.has(rel) && !pluginOnly(previous, rel)) : [];

  for (const rel of files) {
    copyFile(path.join(SOURCE_DIR, ...rel.split('/')), path.join(targetGithub, ...rel.split('/')));
  }
  for (const rel of stale) {
    const file = path.join(targetGithub, ...rel.split('/'));
    fs.rmSync(file, { force: true });
    removeEmptyParents(file, targetGithub);
  }

  console.log(
    `Installed ensemble-copilot into ${targetGithub} (${files.length} files${stale.length ? `, removed ${stale.length} stale` : ''})`
  );
}

if (require.main === module) {
  main(process.argv);
}

module.exports = { main, ownedTopLevel, pluginOnly };
