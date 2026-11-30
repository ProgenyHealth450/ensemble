# @sunstone-partners/ensemble-copilot

GitHub Copilot runtime support for the Ensemble ecosystem.

## Overview

`ensemble-copilot` translates Ensemble's agents, commands, skills and hooks into the GitHub Copilot customization layout, the `.github/` tree that Copilot CLI, VS Code and Copilot in the cloud read. The generator writes:

- `.github/copilot-instructions.md`: repository instructions, the role `AGENTS.md` plays for Codex and Pi
- `.github/agents/<name>.agent.md`: 24 custom agents with translated tool lists
- `.github/prompts/ensemble-<command>.prompt.md`: 32 prompt files, invoked as `/ensemble-<command>` in VS Code; 8 hidden commands under `prompts/_hidden/`
- `.github/skills/<name>/`: 122 Agent Skills copied from the sources, with their `references/`, `reference/`, `scripts/`, `REFERENCE.md` and `adapter.yaml`
- `.github/hooks/ensemble.json`: the hooks Copilot can honour, run through `.github/ensemble/hook-adapter.js`
- `.github/ensemble/lib/<package>/`: vendored runtime files for every `${CLAUDE_PLUGIN_ROOT}` path, rewritten to the installed layout
- `.github/plugin/plugin.json`: the Copilot CLI plugin manifest

Everything under `.github/` is generated. Edit the source YAML, `SKILL.md` or `hooks.json` in its own package and regenerate.

## Generate

From the monorepo root:

```bash
npm run generate:copilot
npm run generate:copilot:check   # exit 1 and list the files when the committed output is stale
```

Or from this package: `npm run generate --workspace=packages/copilot`. The generator is deterministic: sorted iteration, LF line endings, no timestamps, so the check runs in `npm run generate:validate`.

## Install

### As a Copilot CLI plugin

The plugin is the primary install path. The package root is the plugin root and `.github/plugin/plugin.json` is its manifest (legacy format, which can bundle agents, skills and hooks; the Agent Plugins 1.0 format cannot).

```bash
copilot plugin install Sunstone-Partners/ensemble:packages/copilot
```

Or add the Ensemble repository as a marketplace and install from it:

```bash
copilot plugin marketplace add Sunstone-Partners/ensemble
copilot plugin install ensemble-copilot@ensemble
```

Not verified on a live Copilot CLI: the CLI also recognises `.claude-plugin/plugin.json` as a legacy manifest location, and which of the two files it reads first is undocumented. Both carry the same name and version; only the generated one lists the agents, skills and hooks.

### Into a project's .github/ tree

From the monorepo:

```bash
npm run generate:copilot
npm run install:copilot -- /path/to/project
```

From npm:

```bash
npm install -D @sunstone-partners/ensemble-copilot
npx ensemble-copilot-install . --force
```

The installer copies the files listed in `.github/ensemble/manifest.json` into the project's `.github/` and touches nothing else there (workflows, templates and the project's own agents stay). Flags:

| Flag | Effect |
|------|--------|
| none | Refuse when any target file exists |
| `--force` | Replace those files; remove files a previous install recorded that this version no longer ships |
| `--link` | Symlink the owned top-level entries instead of copying (junctions on Windows) |

`--link` needs the entries (`agents`, `prompts`, `skills`, `hooks`, `ensemble`, `plugin`, `copilot-instructions.md`) to be absent, or `--force`. A project that has its own `copilot-instructions.md` needs `--force`, which replaces it; keep a copy and merge it back.

## Invoke

| Surface | Commands | Agents | Skills |
|---------|----------|--------|--------|
| VS Code | `/ensemble-<command>` (prompt file or skill) | agent picker | by description or `/<skill>` |
| Copilot CLI | `/ensemble-<command>` (skill) | `/agent`, `--agent <id>` | by description or `/<skill>` |
| Copilot in the cloud | not available | agent picker | by description |

A command is a skill named `ensemble-<command>`; VS Code and Copilot CLI list every skill as a slash command. Two things change in the shipped `SKILL.md` and nowhere else. The source's `disable-model-invocation: true` is dropped: a slash command injects the skill whether or not the flag is set, but the flag refuses the model's own `skill` tool call (`Skill model invocation disabled`), which is how a skill named in prose loads, and the model burns a turn on that refusal after a slash command too. And a skill that uses `$ARGUMENTS` gets a note under its frontmatter that states the arguments once, through the placeholder: Copilot CLI substitutes the text after the slash command for every occurrence in the body, but a sentence with no placeholder ("if no description was passed as arguments") gives a small model nothing to see, and it halted on the first live run. The note also covers a surface that substitutes nothing. The prompt file of the same name exists for VS Code's Local harness only; VS Code documents that harness as deprecated, with removal planned for February 2027, and Copilot CLI and the cloud agent do not read prompt files. The hand-authored `/ensemble:init-project` has no YAML source and is not generated, as for Pi.

Paths in the generated files (`.github/skills/...`, `.github/ensemble/lib/...`) are relative to the repository after a project install and to the plugin directory after a plugin install; `copilot-instructions.md` and every agent say so.

## Tool mapping

Copilot agents list tools by identifier. The portable aliases below are documented for VS Code, Copilot CLI and the cloud agent; a Copilot CLI native name is added where no alias reaches the CLI. Every surface ignores an identifier it does not know.

| Ensemble tool | Copilot identifiers | Where it works |
|---------------|---------------------|----------------|
| `Read` | `read` | everywhere |
| `Write`, `Edit`, `NotebookEdit` | `edit` | everywhere |
| `Bash` | `execute` | everywhere |
| `Grep`, `Glob` | `search` | everywhere |
| `Task` | `agent` | everywhere |
| `WebFetch` | `web`, `web_fetch` | VS Code, Copilot CLI |
| `WebSearch` | `web` | VS Code, as page fetching only |
| `TodoWrite` | `todo` | VS Code |
| `AskUserQuestion` | `ask_user`, `vscode/askQuestions` | Copilot CLI; VS Code when provided |
| `Skill` | `skill` | Copilot CLI |

A tool that does not work everywhere gets a note in the agent body saying what to do instead. Agent model tiers (`high`, `medium`) are not translated: VS Code, the CLI and the cloud agent take incompatible `model` values, so the user's default model applies.

## Hooks

Copilot hooks fire on their own events, take JSON on stdin and answer with JSON on stdout. `.github/ensemble/hook-adapter.js` rebuilds the Claude Code payload, applies the original matcher, runs the original Ensemble script and translates its answer.

| Ensemble event | Copilot event | Answer translation |
|----------------|---------------|--------------------|
| `PreToolUse` | `preToolUse` | exit 2 becomes `permissionDecision: deny` with the reason |
| `PostToolUse` | `postToolUse` | none needed |
| `Stop` | `agentStop` | exit 2 becomes `decision: block` with the reason |
| `SubagentStop` | `subagentStop` | exit 2 becomes `decision: block` with the reason |
| `SessionEnd` | `sessionEnd` | none needed |
| `UserPromptSubmit` | `userPromptSubmitted` | partial, see below |
| `PermissionRequest` | `permissionRequest` | Claude `decision.behavior` becomes Copilot `behavior` |

Partial translations:

- `UserPromptSubmit`: Copilot runs the hook but ignores its answer. A hook that blocks the prompt in Claude Code (exit 2) only produces a warning here. The adapter rewrites `/ensemble-<command>` to `/ensemble:<command>` so the lifecycle hook recognises the command.
- `PermissionRequest`: Copilot CLI only. The cloud agent pre-approves every tool and VS Code does not fire the event. A Claude `mcp__*` matcher never matches a Copilot MCP tool name, so only the shell part of the permitter applies.

Unsupported, not translated:

- `StopFailure`: Copilot has no event for a turn that ended in an API error. `errorOccurred` fires for any error, including tool errors mid-turn, so the lifecycle "failed" signal would fire at the wrong moments.
- `SessionStart`, `Notification`, `PreCompact`: no Ensemble package uses them.

Hook commands locate the adapter under `COPILOT_PLUGIN_ROOT` when the package runs as a plugin (the CLI sets the variable) and under the git repository root otherwise, so the process working directory does not matter. A missing adapter exits 0, because a failed `preToolUse` command hook would otherwise deny every tool call. The cloud agent ignores the `powershell` command and runs `bash`.

## Known gaps

- Only Copilot CLI has run this package so far, on a free plan: the plugin installs, the skill appears as `/ensemble-copilot:ensemble-create-prd`, and the two skill adaptations above came out of that run. VS Code and the cloud agent are not verified.
- The model may now load a command skill on its own when its description matches, since the flag that prevented it cannot ship. Claude Code keeps the flag through the source skill.
- Prompt files are VS Code Local-harness only and deprecated there; the skills carry the slash commands elsewhere. On VS Code the prompt file and the skill answer to the same `/ensemble-<command>` name.
- Ensemble ships no MCP servers, so no MCP configuration is generated.
- `copilot-instructions.md` replaces a project's own file under `--force`; there is no merge.
- The bare word `CLAUDE_PLUGIN_ROOT` survives in one agent's prose and in vendored JavaScript that reads the environment variable; only path tokens are rewritten.
- The repository's CI workflows do not run the generator yet; `npm run generate:validate` does.

## Release

`package.json`, `.claude-plugin/plugin.json`, the `ensemble-copilot` entry in `marketplace.json` and the generated `.github/plugin/plugin.json` carry the same version. Bump the first three together and regenerate.

## License

Apache License 2.0. See the repository [LICENSE](../../LICENSE) and [NOTICE](../../NOTICE).
