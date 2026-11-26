# Changelog

All notable changes to ensemble-copilot will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-25

### Added

- `scripts/generate-copilot/index.js`: generates the GitHub Copilot customization layout under `packages/copilot/.github/` from the Ensemble agent YAML, command YAML, `SKILL.md` and `hooks.json` sources.
- `.github/agents/<name>.agent.md` for every Ensemble agent, with the Claude Code tool list translated to Copilot tool identifiers and a note for each tool that has no equivalent.
- `.github/prompts/ensemble-<command>.prompt.md` for every command, invoked as `/ensemble-<command>` in VS Code; hidden commands go to `prompts/_hidden/`.
- `.github/skills/<name>/` for every source skill, with `references/`, `reference/`, `scripts/`, `REFERENCE.md` and `adapter.yaml` beside the `SKILL.md`. The shipped `SKILL.md` drops `disable-model-invocation` (on Copilot CLI it refuses the model's `skill` tool call, which is how a skill named in prose loads) and, where the skill uses `$ARGUMENTS`, gains a note that states the arguments once at the top through the placeholder, because the first live run showed the model halting as if none were passed.
- `.github/copilot-instructions.md` with the agent routing, command list and workflow notes.
- `.github/hooks/ensemble.json` for the hook events Copilot can honour, run through `.github/ensemble/hook-adapter.js`, which rebuilds the Claude Code payload and translates the exit-code and decision contract; the partial and unsupported events are listed in the README.
- `.github/ensemble/lib/<package>/` vendored runtime files for every `${CLAUDE_PLUGIN_ROOT}` path, rewritten to the installed layout.
- `.github/plugin/plugin.json`, a Copilot CLI plugin manifest in the legacy format, so the package installs with `copilot plugin install`.
- `bin/install.js` (`npx ensemble-copilot-install <path> [--force] [--link]`) installs the owned entries into a project's `.github/` tree without touching anything else there.
- `--check` mode that diffs a fresh generation against the committed output.
