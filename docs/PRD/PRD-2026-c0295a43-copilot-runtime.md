---
document_id: PRD-2026-c0295a43
label: prd-copilot-runtime
version: 1.0.0
status: Locked
date: 2026-11-25
scale_depth: STANDARD
total_requirements: 27
readiness_score: 3.9
---

# PRD-2026-c0295a43: GitHub Copilot Runtime

## PRD Health Summary

- **Risk flags:** REQ-007, REQ-012, REQ-014, REQ-019
- **Dependencies:** 31 cross-requirement dependencies (see Dependency Map)
- **Constitution compliance:** passed (`docs/standards/constitution.md`, Non-Negotiable Rules 1-9)

## Product Summary

**Problem:** Ensemble runs in Claude Code, Pi, Codex and OpenCode. A team whose editor, terminal agent or cloud agent is GitHub Copilot gets none of it. Copilot reads its own customization layout under `.github/`: custom agents, prompt files, Agent Skills, repository instructions and hooks. Nothing in the repository produces that layout, so a Copilot user has to hand-port 24 agents, 40 commands, 122 skills and 10 hooks, and that port drifts the moment a source YAML changes.

**Who feels it:** Ensemble maintainers, who have to answer "does this work in Copilot" with "no". Developers who use Copilot in VS Code, Copilot CLI or the Copilot cloud agent, who cannot use the Ensemble workflow at all.

**Solution:** A fourth runtime. A generator reads the same sources the other three runtimes read and writes the full Copilot layout into a new package. The output is committed, deterministic and checked for drift by the existing generate-validate gate. The package installs as a Copilot CLI plugin or copies into a project's `.github/` tree. A hook adapter lets the existing Ensemble hook scripts run unchanged under Copilot's event and payload contract.

**Value proposition:** One source of truth, four runtimes. A change to an agent, command, skill or hook reaches Copilot users on the next regeneration, with no hand port and no drift.

**Target users:**

- Ensemble maintainers who own the sources and the generators.
- Developers using Copilot in VS Code.
- Developers using Copilot CLI in a terminal.
- Teams running the Copilot cloud agent on GitHub.com.

**Source:** Maintainer request for a Copilot runtime. Branch `feat/copilot-runtime` carries the implementation. This PRD records what was built and the decisions behind it. A companion TRD records the confirmed Copilot formats and the documentation each was confirmed against.

**Decisions already made:**

- The generator is a JavaScript script beside the Codex and OpenCode generators and shares their helper library. Pi stays the only TypeScript, self-contained runtime.
- Output is committed under the package, in the exact installed layout, and regenerated wholesale.
- The Copilot CLI plugin is the primary install path. The project installer is secondary.
- The plugin manifest uses the legacy Copilot format, because the Agent Plugins 1.0 format carries no portable agents or hooks.
- Every command is a skill-backed manifest, so each prompt file is a stub over its skill.
- Hidden commands keep a prompt file, placed where VS Code does not scan.
- Agent model tiers are dropped. The three Copilot surfaces take incompatible model values.
- Unsupported hook events are listed in the package documentation, never silently skipped.
- Nobody ran this release on a live Copilot CLI, VS Code or cloud agent. Both documents say so.
- No MCP servers ship. No CI workflow files change in this release.
- Changes to files that existed before this work are additive only.

## User Analysis

**Roles:**

- **Maintainer:** edits sources, runs the generator, keeps the committed output current and owns the version and marketplace entries.
- **VS Code Copilot user:** picks an Ensemble agent from the agent list, runs `/ensemble-<name>` as a skill or prompt file, and gets hooks through the hook file.
- **Copilot CLI user:** installs the package as a plugin, runs `/ensemble-<name>` from the shipped command skill, and gets agents and hooks from the plugin manifest.
- **Cloud agent user:** gets agents, skills, instructions and hooks from the repository's `.github/` tree after a project install.
- **Drift gate (automated):** fails the generate-validate step when the committed output differs from a fresh generation.

**Pain points:** no Copilot support at all; no way to keep a hand port in sync; Copilot's three surfaces disagree on tools, hooks, models and prompt files, so a naive port works on one surface and breaks on another; Ensemble skills shell out to plugin-root paths that mean nothing outside Claude Code.

**Success metrics:**

- Every source agent, command, skill and translatable hook has a generated Copilot counterpart.
- Two consecutive generations are byte-identical, and the drift check passes on the committed tree.
- The package tests, repository validation, generate-validate, lint and markdown lint pass with the package present.
- The package installs into a project's `.github/` tree without touching any file it does not own.
- Every hook event, tool and surface that Copilot does not honour is named in the package documentation and in the agent bodies.

## Goals and Non-Goals

**Goals:**

- Give Copilot users the full Ensemble agent, command, skill and hook set from the same sources as the other runtimes.
- Keep the generated output deterministic and gated so it cannot drift from the sources.
- Keep the existing hook scripts unchanged by adapting Copilot's contract to Claude Code's.
- Make the limits of each Copilot surface visible to the model and to the reader.

**Non-Goals (Won't, this release):**

- Running or verifying anything on a live Copilot CLI, VS Code or cloud agent.
- Shipping MCP servers or an MCP configuration file.
- Changing any CI workflow file. A drift workflow for Copilot output is a follow-up.
- Translating the hand-authored init-project command, which has no YAML source.
- Translating the StopFailure hook event.
- Mapping agent model tiers to Copilot model names.
- Rewriting skill prose for Copilot. Skills ship byte for byte apart from plugin-root paths.
- Extending the shared skills validator script. The package tests run the skills-ref validator over the shipped skills instead.

## Approvals and Decision Ownership

- **Approver:** the Ensemble repository owner (maintainer).
- **Acceptance criteria the approver judges against:** the generator produces the full layout from the sources; the drift check passes on the committed output; the package tests and every repository gate pass; the installer never touches an unowned file; every unsupported event, tool and surface is documented; the two documents state that no live-runtime verification took place.
- **Dependency approval:** the package adds no new runtime dependency. The generator uses the `js-yaml` and `glob` packages the other generators already use. No second reviewer is required.

## Entry and Exit Criteria

**Entry:**

- The Copilot formats for agents, skills, prompt files, instructions, hooks and CLI plugins are confirmed against official GitHub and VS Code documentation, and the TRD records each format with its source.
- Every command YAML is skill-backed. The generator refuses a command that is not.
- The generated Claude agent Markdown exists beside every agent YAML, because the Copilot agent body is built from it.

**Exit:**

- The committed output under the package matches a fresh generation, and the drift check is part of generate-validate.
- The package tests pass and cover every acceptance criterion below that a test can reach.
- Repository validation, lint and markdown lint pass with the package present.
- The package, its plugin manifest, both marketplace files and the Copilot plugin manifest agree on version 1.0.0.
- The package README lists every unsupported hook event and every partially supported tool and surface.
- Both documents name the absence of live-runtime verification as an open item.

## Requirements

### Generator

### REQ-001: One generator reads the shared sources and shares the generator library (Must)

The generator lives beside the Codex and OpenCode generators and uses the same helpers for package mirroring, skill-backed commands and file discovery.

- AC-001-1: Given the repository sources, when a maintainer runs `npm run generate:copilot`, then the generator reads every agent YAML, command YAML, `SKILL.md` and `hooks.json` from the source packages and nothing from the mirror or runtime packages.
- AC-001-2: Given the Codex or OpenCode generator resolves a skill-backed command or an owning package, when the Copilot generator does the same, then both use the same shared helper and give the same answer.
- AC-001-3: Given a source package is added, when the generator runs, then its agents, commands, skills and hooks appear in the output with no generator change.

### REQ-002: Output is committed, wholesale and deterministic (Must)

- AC-002-1: Given the generator runs, when it writes, then it replaces the output directory with exactly the registered files and nothing else survives from a previous run.
- AC-002-2: Given the same sources, when the generator runs twice, then every output file is byte-identical, with sorted iteration, LF line endings and no timestamps.
- AC-002-3: Given a checkout with CRLF line endings, when the generator runs, then the output is identical to a checkout with LF line endings.
- AC-002-4: Given the output, when it is committed, then the committed tree is the exact installed layout a project or plugin receives.

### REQ-003: A check mode diffs a fresh generation against the committed tree (Must)

- AC-003-1: Given committed output that matches the sources, when a maintainer runs `npm run generate:copilot:check`, then it exits 0 and reports the file count.
- AC-003-2: Given a source change not yet regenerated, when the check runs, then it exits 1 and lists each missing, changed or stale path.
- AC-003-3: Given `npm run generate:validate`, when it runs, then the Copilot check is its final step and a stale tree fails the command.
- AC-003-4: Given a deliberately edited generated file, when the check runs, then it fails. This proves the gate can fail (Constitution rule 7).

### Agents

### REQ-004: Every agent YAML becomes a Copilot custom agent file (Must)

- AC-004-1: Given an agent YAML, when the generator runs, then an `agents/<name>.agent.md` exists with frontmatter `name`, `description` and `tools`.
- AC-004-2: Given the agent file, when it is read, then its body is the generated Claude agent Markdown with plugin-root paths rewritten, preceded by a preamble naming where skills and runtime files live on both install paths.
- AC-004-3: Given an agent YAML with no generated Markdown beside it, when the generator runs, then it fails and names the missing file.
- AC-004-4: Given the generated set, when counted, then 24 agent files exist, one per source agent.

### REQ-005: Claude tools map to Copilot tool identifiers, and gaps are noted in the body (Must)

The map uses the documented cross-surface aliases plus Copilot CLI native names. Every surface ignores an unknown identifier, so no tool is dropped.

| Claude tool | Copilot identifiers | Surfaces |
|---|---|---|
| Read | read | all |
| Write, Edit, NotebookEdit | edit | all |
| Bash | execute | all |
| Grep, Glob | search | all |
| Task | agent | all |
| WebFetch | web, web_fetch | VS Code, CLI; not cloud |
| WebSearch | web | VS Code only; page fetch, no search |
| TodoWrite | todo | VS Code only |
| AskUserQuestion | ask_user, vscode/askQuestions | CLI; VS Code when provided; not cloud |
| Skill | skill | CLI only |

- AC-005-1: Given an agent's tool list, when translated, then each tool emits its identifiers in source order with no duplicates.
- AC-005-2: Given a tool whose surfaces are not "all", when the agent file is written, then a "Copilot tool notes" section names the tool, its identifiers, the surfaces and what the agent does where the tool is missing.
- AC-005-3: Given a tool with no entry in the map, when translated, then it is recorded as dropped and named in the notes section. No source tool is in that case today.
- AC-005-4: Given an agent file, when its tool list is inspected, then every identifier is one the map produces.

### REQ-006: Model tiers are omitted and the body limit is enforced (Must)

- AC-006-1: Given an agent whose model is a tier (high, medium, low) or a Claude alias, when the agent file is written, then it carries no `model` key and the user's default model applies.
- AC-006-2: Given an agent body longer than 30,000 characters, when the generator runs, then it fails and names the agent and its length.
- AC-006-3: Given the current sources, when the generator runs, then the largest agent body is under the limit by a visible margin: 19,427 characters, measured after the frontmatter.

### Commands

### REQ-007: Every command YAML becomes a prompt-file stub over its skill (Must) [RISK: prompt files are deprecated by VS Code]

VS Code documents the Local harness, which is the only reader of prompt files, as deprecated with removal in February 2027. Copilot CLI and the cloud agent do not read prompt files.

- AC-007-1: Given a skill-backed command YAML, when the generator runs, then `prompts/ensemble-<cmd>.prompt.md` exists with frontmatter `name`, `description`, `agent: agent` and, when the YAML has one, `argument-hint`.
- AC-007-2: Given the prompt file, when read, then its body sends the model to the shipped `SKILL.md` of the command's skill and passes the text typed after the command as the arguments.
- AC-007-3: Given a command YAML that is not skill-backed, when the generator runs, then it fails and names the conversion script to run.
- AC-007-4: Given a command whose skill does not resolve, when the generator runs, then it fails and names the command.

### REQ-008: Hidden commands live outside the scanned prompt directory (Must)

- AC-008-1: Given a command with hidden visibility, when the generator runs, then its prompt file is written to `prompts/_hidden/`, which VS Code does not scan.
- AC-008-2: Given the current sources, when counted, then 32 visible and 8 hidden prompt files exist.
- AC-008-3: Given the hand-authored init-project command, when the generator runs, then no prompt file is produced for it, as for Pi.

### REQ-009: The command skill is the slash command on VS Code and Copilot CLI (Must)

Each command skill ships as `ensemble-<cmd>` with model invocation disabled, so VS Code and Copilot CLI expose it as `/ensemble-<cmd>`.

- AC-009-1: Given a command skill in the shipped skills, when a VS Code or Copilot CLI user types `/ensemble-<cmd>`, then the skill answers on both surfaces, and on VS Code the prompt file answers to the same name.
- AC-009-2: Given the repository instructions file, when read, then it states this invocation form and names the prompt files as the VS Code duplicate.

### Skills

### REQ-010: Skills ship byte for byte with their referenced material (Must)

- AC-010-1: Given a source skill, when the generator runs, then `skills/<name>/SKILL.md` is byte-identical to the source unless the source names a plugin-root path.
- AC-010-2: Given a skill with `references/`, `reference/`, `scripts/`, `REFERENCE.md` or `adapter.yaml`, when copied, then those ship beside `SKILL.md` and templates, examples, fixtures and tests stay behind.
- AC-010-3: Given a skill whose `SKILL.md` names a plugin-root path, when copied, then the path is rewritten and the skill is listed in the install manifest under `rewrittenPluginRoot`. Nine skills are in that list at generation time.
- AC-010-4: Given the current sources, when counted, then 122 skill directories exist and the count equals the source count.

### REQ-011: The generator enforces the Copilot skill constraints (Must)

- AC-011-1: Given a skill whose frontmatter name differs from its directory name, when the generator runs, then it fails and names the file.
- AC-011-2: Given a skill name over 64 characters or a description over 1,024 characters, when the generator runs, then it fails and names the limit.
- AC-011-3: Given a skill with no description, when the generator runs, then it fails.
- AC-011-4: Given two packages shipping a skill with the same name, when the generator runs, then it fails and names both packages.

### Instructions

### REQ-012: A repository instructions file describes the installed layout (Must) [RISK: a project may already own this file]

- AC-012-1: Given the generator runs, when `copilot-instructions.md` is written, then it states the agent, command and skill counts, where each lives, the slash-command form, the vendored runtime location and that `.github/` paths are relative to the repository or to the plugin directory.
- AC-012-2: Given the file, when read, then it lists every visible command with its description and the agent routing by task type.
- AC-012-3: Given the file, when measured, then it stays within 150 lines.

### Hooks

### REQ-013: Claude hook events map to Copilot events with the same meaning (Must)

| Claude event | Copilot event | Status |
|---|---|---|
| PreToolUse | preToolUse | full |
| PostToolUse | postToolUse | full |
| Stop | agentStop | full |
| SubagentStop | subagentStop | full |
| SessionEnd | sessionEnd | full |
| UserPromptSubmit | userPromptSubmitted | partial |
| PermissionRequest | permissionRequest | partial |
| StopFailure | none | unsupported |

- AC-013-1: Given every package's `hooks.json`, when the generator runs, then one `hooks/ensemble.json` exists whose events are only the mapped Copilot events.
- AC-013-2: Given the current sources, when counted, then 9 hooks from 4 packages are translated.
- AC-013-3: Given UserPromptSubmit, when translated, then the install manifest records that Copilot ignores the hook's answer and a blocking exit becomes a warning.
- AC-013-4: Given PermissionRequest, when translated, then the manifest records that only Copilot CLI fires it and that a Claude `mcp__*` matcher never matches a Copilot MCP tool name.
- AC-013-5: Given a hook whose type is not `command`, when translated, then it is recorded as unsupported with the reason.

### REQ-014: A hook adapter runs the original scripts under Copilot's contract (Must) [RISK: payload fields confirmed from documentation only]

- AC-014-1: Given a Copilot payload, when the adapter runs, then it rebuilds the Claude payload with snake_case fields, `hook_event_name`, `session_id`, `cwd`, `tool_name` mapped from the Copilot tool name, `tool_input` parsed from the `toolArgs` JSON string and `tool_response` from `toolResult`.
- AC-014-2: Given a UserPromptSubmit prompt starting with `/ensemble-<cmd>`, when rebuilt, then the prompt reads `/ensemble:<cmd>` so the existing scripts parse it.
- AC-014-3: Given the original Claude matcher, when the adapter runs for a tool event, then it applies the matcher over the Claude tool name and exits 0 without running the script on no match.
- AC-014-4: Given the script runs, when spawned, then its working directory is the payload `cwd` and `CLAUDE_PROJECT_DIR` is set.
- AC-014-5: Given a PreToolUse script exits 2, when the adapter answers, then stdout carries a deny permission decision with the stderr text as the reason.
- AC-014-6: Given a Stop or SubagentStop script exits 2, when the adapter answers, then stdout carries a block decision with the reason.
- AC-014-7: Given a PermissionRequest script returns a Claude decision object, when the adapter answers, then stdout carries the Copilot behavior object.
- AC-014-8: Given any other event exits 2, when the adapter answers, then the reason goes to stderr and the adapter exits 0.

### REQ-015: Unsupported hook events are named, never silently skipped (Must)

- AC-015-1: Given a Claude event with no Copilot counterpart, when the generator runs, then the install manifest records the package, event, source file and reason.
- AC-015-2: Given StopFailure, when documented, then the reason states that `errorOccurred` fires for any error including mid-turn tool errors, so the lifecycle "failed" signal would misfire.
- AC-015-3: Given the package README, when read, then every unsupported event in the manifest appears in it.

### REQ-016: Hook commands resolve on both install paths (Must)

- AC-016-1: Given a translated hook, when written, then its bash command and its PowerShell command invoke the adapter through the plugin root variable, falling back to the git repository root and then the current directory, and exit 0 when the adapter is missing, so a failed `preToolUse` command hook does not deny every tool call.
- AC-016-2: Given the adapter runs from any working directory, when it resolves the original command, then `.github/ensemble/` paths resolve against the adapter's own location.
- AC-016-3: Given a Claude matcher naming Claude tools, when written to the Copilot file, then it is widened to the Copilot tool names, so Bash becomes `bash|powershell|shell|execute`, and a non-tool part stays as written.
- AC-016-4: Given a hook with a timeout, when written, then the Copilot entry carries `timeoutSec`.

### Plugin-root rewriting

### REQ-017: Plugin-root paths rewrite to the installed layout (Must)

- AC-017-1: Given `${CLAUDE_PLUGIN_ROOT}/skills/<x>`, when rewritten, then the result is `.github/skills/<x>`.
- AC-017-2: Given `${CLAUDE_PLUGIN_ROOT}/commands/ensemble/<cmd>.md` for a skill-backed command, when rewritten, then the result is that command's `SKILL.md` under `.github/skills/`.
- AC-017-3: Given any other plugin-root path, when rewritten, then the result is `.github/ensemble/lib/<owning package>` and that package is marked for vendoring.
- AC-017-4: Given both spellings, `${CLAUDE_PLUGIN_ROOT}` and `$CLAUDE_PLUGIN_ROOT`, when rewritten, then neither survives in any generated text file.
- AC-017-5: Given the bare word in prose or in vendored JavaScript that reads the environment variable, when rewritten, then it is left alone. Only path tokens change.

### REQ-018: Packages a rewritten path points at are vendored (Must)

- AC-018-1: Given a package marked for vendoring, when the generator runs, then its `lib/`, `toolchain/`, `hooks/` and `bundle/` directories ship under `.github/ensemble/lib/<pkg>/` with their layout preserved, minus `hooks.json`, tests and fixtures.
- AC-018-2: Given a vendored package, when written, then a `package.json` beside it names the dependencies its modules require.
- AC-018-3: Given the current sources, when counted, then 7 packages are vendored: development, e2e-testing, guards, lifecycle-claude, permitter, product and telemetry.
- AC-018-4: Given the repository ESLint configuration, when lint runs, then the vendored tree is ignored as every other vendored tree is.

### Installer and plugin install

### REQ-019: The package installs as a Copilot CLI plugin (Must) [RISK: manifest precedence unverified]

- AC-019-1: Given the package, when the generator runs, then `plugin/plugin.json` exists in the legacy Copilot format naming the agents directory, the skills directory and the hook file.
- AC-019-2: Given the plugin manifest, when read, then its name, version, description, author, homepage, repository, license and keywords are those of the package.
- AC-019-3: Given the repository marketplace file, when a Copilot CLI user installs from it or by `OWNER/REPO:packages/copilot`, then the package is reachable as a plugin. Whether the CLI prefers `.github/plugin/plugin.json` over `.claude-plugin/plugin.json` is not verified on a live CLI and is an open question.
- AC-019-4: Given the install manifest, when read, then `plugin` is listed as plugin-only and a project install skips it.

### REQ-020: A project installer copies the owned files into a project's `.github/` tree (Must)

- AC-020-1: Given `npx ensemble-copilot-install <path>`, when it runs against a project with none of the owned paths present, then every manifest-listed file is copied under `<path>/.github/` and nothing else there changes.
- AC-020-2: Given a project whose `.github/` already holds any owned path, when the installer runs without `--force`, then it refuses, names the count and an example, and writes nothing.
- AC-020-3: Given no generated output beside the installer, when it runs, then it fails and names the generate command.
- AC-020-4: Given `npm run install:copilot <path>`, when it runs from the repository root, then it forwards to the package installer.

### REQ-021: Force and link modes behave as documented (Must)

- AC-021-1: Given `--force`, when the installer runs over an earlier install, then owned files are replaced and files recorded by the earlier install's manifest that this version no longer ships are removed, with emptied directories cleaned up.
- AC-021-2: Given `--link`, when the installer runs, then the owned top-level entries are symlinked to the package, with junctions on Windows, and a present entry blocks the run unless `--force` is given.
- AC-021-3: Given either mode, when it finishes, then no file outside the manifest is created, changed or removed.

### Determinism and CI gate

### REQ-022: Repository gates cover the generated tree (Must)

- AC-022-1: Given `npm run validate`, when it runs, then every Markdown file under the generated tree passes the frontmatter check and the skill copies count toward the prompt budget, with 12 baseline entries for copies over the 1,500-word ceiling.
- AC-022-2: Given `npm run lint`, when it runs, then the generator, the adapter, the installer, the tests and the copied skill scripts are linted and the vendored tree is ignored.
- AC-022-3: Given `npm run lint:md`, when it runs, then dot directories are skipped, so the generated tree does not fail it.
- AC-022-4: Given the shared skills validator script, when this release ships, then it is unchanged and the package tests run the skills-ref validator over the shipped skills instead.

### Tests

### REQ-023: Package tests cover structure, translation, install and adapter behaviour (Must)

- AC-023-1: Given the package tests, when they run, then they check the package name, bin, publish metadata and version agreement across the package, its plugin manifest, both marketplace entries and the Copilot plugin manifest.
- AC-023-2: Given every agent YAML, when tested, then a `.agent.md` exists with valid frontmatter, only known tool identifiers, and a body note for each partial tool.
- AC-023-3: Given every command YAML, when tested, then a prompt file exists and points at a shipped skill.
- AC-023-4: Given the skills, when tested, then the count equals the source count and each `SKILL.md` equals its source after the rewrite.
- AC-023-5: Given the hook file, when tested, then its events are only the mapped ones and every unsupported event appears in the README.
- AC-023-6: Given the generated text, when searched, then no plugin-root token survives.
- AC-023-7: Given the installer, when tested, then plain, force and link behaviour match REQ-020 and REQ-021.
- AC-023-8: Given the generator, when run twice in tests, then the outputs are byte-identical and the check passes on the committed output.
- AC-023-9: Given the adapter, when tested, then payload and answer translation match REQ-014.
- AC-023-10: Given the install manifest, when tested, then it lists every file in the output directory and nothing else.

### Documentation

### REQ-024: The package documents its scope, gaps and install paths (Must)

- AC-024-1: Given the package README, when read, then it describes both install paths, the layout, the tool map, the hook map, every unsupported event and every partially supported tool and surface.
- AC-024-2: Given the package AGENTS.md and CHANGELOG, when read, then they describe the generated layout as shipped, including the single hook file.
- AC-024-3: Given the TRD, when read, then it records the confirmed layout per feature with the documentation URL it was confirmed against, and the MCP formats for a future need.
- AC-024-4: Given either document, when read, then it states that nothing was verified on a live Copilot surface.

### Version and marketplace rules

### REQ-025: Version and marketplace entries agree (Must)

- AC-025-1: Given the package, when released, then `package.json`, `.claude-plugin/plugin.json`, both marketplace entries and the Copilot plugin manifest carry 1.0.0.
- AC-025-2: Given the version-sync script, when it runs, then the Copilot package passes it.
- AC-025-3: Given the marketplace files, when read, then an `ensemble-copilot` entry points at the package directory with category core.

### Constraints

### REQ-026: Changes to pre-existing files are additive only (Must)

- AC-026-1: Given the root `package.json`, when diffed, then it only adds the generate, check and install scripts and appends the Copilot check to generate-validate.
- AC-026-2: Given both marketplace files, when diffed, then each only gains the new entry.
- AC-026-3: Given the prompt budget baseline, when diffed, then it only gains the 12 Copilot entries.
- AC-026-4: Given the root `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `CONTRIBUTING.md` and `QUICKSTART.md`, when diffed, then each only gains a Copilot paragraph, list entry or command name beside the existing runtimes.
- AC-026-5: Given any other pre-existing file, when diffed, then it is unchanged. No CI workflow, shared validator or source YAML changes in this release.

### REQ-027: No MCP configuration ships (Must)

- AC-027-1: Given the generated tree, when searched, then no `mcp.json` or MCP server entry exists.
- AC-027-2: Given a future Ensemble MCP server, when it is added, then the TRD's recorded formats name where the configuration goes for each Copilot surface.

## Dependency Map

- REQ-002 depends on REQ-001
- REQ-003 depends on REQ-002
- REQ-004 depends on REQ-001
- REQ-005 depends on REQ-004
- REQ-006 depends on REQ-004
- REQ-007 depends on REQ-001
- REQ-008 depends on REQ-007
- REQ-009 depends on REQ-007
- REQ-009 depends on REQ-010
- REQ-010 depends on REQ-001
- REQ-010 depends on REQ-017
- REQ-011 depends on REQ-010
- REQ-012 depends on REQ-004
- REQ-012 depends on REQ-007
- REQ-012 depends on REQ-010
- REQ-013 depends on REQ-001
- REQ-014 depends on REQ-013
- REQ-015 depends on REQ-013
- REQ-016 depends on REQ-014
- REQ-016 depends on REQ-017
- REQ-017 depends on REQ-007
- REQ-018 depends on REQ-017
- REQ-019 depends on REQ-002
- REQ-020 depends on REQ-002
- REQ-021 depends on REQ-020
- REQ-022 depends on REQ-002
- REQ-023 depends on REQ-003
- REQ-023 depends on REQ-021
- REQ-024 depends on REQ-015
- REQ-025 depends on REQ-019
- REQ-026 depends on REQ-022

**Clusters to implement together:**

- Generator core: REQ-001 to REQ-003, REQ-017, REQ-018.
- Artifacts: REQ-004 to REQ-012.
- Hooks: REQ-013 to REQ-016.
- Install and release: REQ-019 to REQ-021, REQ-025.
- Gates, tests and documentation: REQ-022 to REQ-024, REQ-026, REQ-027.

The map has no circular dependencies.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| VS Code removes prompt files in February 2027 | Prompt stubs stop working on VS Code | Command skills carry the slash command; stubs are redundant |
| Plugin manifest precedence unverified | CLI may read the Claude manifest instead | Both manifests agree on name and version; verify on a live CLI |
| Project already owns copilot-instructions.md | Installer refuses or force overwrites it | Refuse without force; document the merge step |
| Hook payload fields confirmed from docs only | Adapter may miss a field on one surface | Adapter never guesses an absent field; verify live |
| Skill-backed command assumption | A non-skill command breaks generation | Generator fails loudly and names the migration script |
| Cloud agent lacks web, todo, ask tools | Agents lose a capability silently | Agent body notes name the fallback per tool |

## Success Metrics

- 24 agents, 40 prompt files, 122 skills and 9 hooks generated from the sources, matching the install manifest counts.
- Zero diff from the drift check on the committed tree.
- Zero plugin-root tokens in generated text.
- Package tests, validate, generate-validate, lint and markdown lint all green.
- Zero files outside the manifest touched by a project install.

## Open Questions

- Does Copilot CLI prefer `.github/plugin/plugin.json` over `.claude-plugin/plugin.json` when both are present? Not verified on a live CLI.
- Does the adapter's payload rebuild match the live payload on all three surfaces? Confirmed from documentation only.
- Should a project install merge, rather than replace, a project's own `copilot-instructions.md`?
- Which CI workflow should run the Copilot drift check? Deferred to a follow-up.
- Should the StopFailure gap be closed by filtering `errorOccurred` on error class once a live run shows what the payload carries?

## Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Completeness | 4 | Every feature area has requirements and acceptance criteria |
| Testability | 4 | Every Must has at least two ACs; most are reachable by the package tests |
| Clarity | 4 | Design decisions are stated as decided; five open questions remain |
| Feasibility | 3.5 | Formats confirmed from documentation; no live-surface run |
| **Overall** | **3.9 (PASS)** | Live verification is the single largest gap |

## Notes

- The install manifest lists nine skills under `rewrittenPluginRoot` at generation time. Any count stated elsewhere should defer to the manifest.
- Four test files cover REQ-023: package structure, generator output, hook adapter and installer. The negative proof for AC-003-4 runs `diffAgainstDisk` against an edited copy of the output.
- The package README lists every unsupported and partial hook event. The package CHANGELOG describes the shipped layout: one hook file, the vendored runtime under `ensemble/lib/` and the plugin manifest.

## Changelog

- **1.0.0 (2026-11-25):** Initial document, written against the implemented branch.

## Evidence

- REQ-001 to REQ-003: `scripts/generate-copilot/index.js:24-31`, `scripts/generate-copilot/index.js:905-942`, `package.json:27-35`
- REQ-004 to REQ-006: `scripts/generate-copilot/index.js:99-130`, `scripts/generate-copilot/index.js:554-609`
- REQ-007 to REQ-009: `scripts/generate-copilot/index.js:465-519`, `packages/copilot/.github/copilot-instructions.md`
- REQ-010, REQ-011: `scripts/generate-copilot/index.js:380-455`, `packages/copilot/.github/ensemble/manifest.json`
- REQ-012: `scripts/generate-copilot/index.js:787-828`, `packages/copilot/tests/package-structure.test.js:59-61`
- REQ-013, REQ-015, REQ-016: `scripts/generate-copilot/index.js:141-180`, `scripts/generate-copilot/index.js:617-720`
- REQ-014: `scripts/generate-copilot/hook-adapter.js:94-163`, `scripts/generate-copilot/hook-adapter.js:165-192`
- REQ-017, REQ-018: `scripts/generate-copilot/index.js:347-374`, `scripts/generate-copilot/index.js:727-781`
- REQ-019: `scripts/generate-copilot/index.js:836-851`, `packages/copilot/.github/plugin/plugin.json`
- REQ-020, REQ-021: `packages/copilot/bin/install.js`, `scripts/install-copilot-project.js`
- REQ-022: `scripts/prompt-budget-baseline.json:6-17`, `package.json:27`, `eslint.config.mjs:47-76`
- REQ-023: `packages/copilot/tests/package-structure.test.js`, `packages/copilot/tests/generator.test.js`, `packages/copilot/tests/hook-adapter.test.js`, `packages/copilot/tests/installer.test.js`
- REQ-024: `packages/copilot/README.md:106-139`, `packages/copilot/AGENTS.md`, `packages/copilot/CHANGELOG.md:17-19`
- REQ-025: `packages/copilot/package.json`, `packages/copilot/.claude-plugin/plugin.json`, `marketplace.json:489-506`, `.claude-plugin/marketplace.json:489-506`
- REQ-026: `git status --short` on branch `feat/copilot-runtime` lists nine modified pre-existing files: `package.json`, `marketplace.json`, `.claude-plugin/marketplace.json`, `scripts/prompt-budget-baseline.json`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `QUICKSTART.md`
- Largest agent body: `packages/copilot/.github/agents/ensemble-orchestrator.agent.md` (19,712 bytes on disk, 19,427 characters after the frontmatter)
- Prompt-file deprecation and body limit: research digest, custom-agents and prompt-files sections
