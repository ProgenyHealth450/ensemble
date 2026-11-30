---
document_id: TRD-2026-c0295a43
label: trd-copilot-runtime
kind: trd
prd_reference: docs/PRD/PRD-2026-c0295a43-copilot-runtime.md
version: 1.0.0
status: Draft
date: 2026-11-25
design_readiness_score: 4.2
test_approach: standard
Constitution compliance: passed
ensemble_implement_trd_beads:
  branch_name: feat/copilot-runtime
  use_proposed: false
  stacked_prs: false
---

# TRD-2026-c0295a43: GitHub Copilot Runtime

Based on PRD: docs/PRD/PRD-2026-c0295a43-copilot-runtime.md (v1.0.0, Locked)

Branch `feat/copilot-runtime` carries the implementation. This TRD records what was built, the Copilot formats it targets, and the documentation each format was confirmed against. Nobody ran any of it on a live Copilot CLI, VS Code or cloud agent.

## Architecture Decision

Four choices shaped the runtime. The maintainer decided and built all four.

### Generator location

| Option | Summary | Verdict |
|---|---|---|
| **A. Script under `scripts/` (chosen)** | One JS generator beside the Codex and OpenCode generators, sharing their helper library | **Chosen.** Mirror-package, skill-backed-command and file-discovery helpers already exist there. The three JS runtimes resolve a command's skill and a file's owning package the same way |
| B. Generator inside the package | A self-contained TypeScript generator under the package, as Pi does | Pi is the only self-contained runtime because it predates the shared library. A second copy of the helpers would drift |

The output is committed under the package in the exact installed layout. The generator replaces the output directory wholesale on every run, sorts every iteration, normalizes line endings to LF and writes no timestamp. A check mode diffs a fresh generation against the committed tree and runs as the last step of the generate-validate gate.

### Primary install path

| Option | Summary | Verdict |
|---|---|---|
| **A. Copilot CLI plugin (chosen)** | Install by `OWNER/REPO:packages/copilot`, or from the repository marketplace, which Copilot recognises at its Claude location | **Chosen.** One command, no files written into the project, plugin hooks get the plugin-root variable, VS Code reads the CLI's installed plugins |
| B. Project `.github/` install as primary | Copy the tree into every project | Kept as the secondary path. The cloud agent reads only the repository tree, so a project install is still needed there |

The plugin manifest uses the legacy Copilot format. Agent Plugins 1.0 defines portable skills and MCP only; agents and hooks would have to move under a Copilot-specific directory, and the CLI rejects path fields in that format. The manifest sits at the `.github/plugin/` location. Whether the CLI prefers it over the package's Claude manifest, both being recognised legacy locations, is not verified on a live CLI.

### Commands: prompt files or skills

| Option | Summary | Verdict |
|---|---|---|
| **A. Stub prompt file over the command skill (chosen)** | Every command YAML is a skill-backed manifest, so the prompt file sends the model to the shipped `SKILL.md` and passes the trailing text as arguments | **Chosen.** Zero prose duplication. The command skill itself, shipped with model invocation disabled, is the slash command on VS Code and Copilot CLI. The prompt file is the VS Code duplicate under the same name |
| B. Skills only, no prompt files | Drop prompt files because VS Code deprecates them | Prompt files still work in VS Code today and cost nothing to generate. They go when VS Code removes the Local harness in February 2027 |
| C. Render the command body into the prompt file | Expand the YAML into prose, as the Codex generator once did | No command carries a body any more. A non-skill-backed command fails generation and names the migration script |

### Hooks: adapter or raw Claude hook files

| Option | Summary | Verdict |
|---|---|---|
| **A. One Copilot hook file through an adapter (chosen)** | A Copilot-format file whose every entry runs the adapter, which rebuilds the Claude payload, applies the original matcher, runs the original script and translates the answer | **Chosen.** One deterministic contract on every surface. Scripts stay unchanged |
| B. Ship the Claude `hooks.json` files as they are | Copilot CLI reads Claude-format hook files and maps PascalCase events and Claude tool names | The hooks reference documents that mapping for the CLI, and the CLI changelog claims it for VS Code too. Exit 2 is a warning outside preToolUse and permissionRequest, the Local harness ignores matchers, the payload shape in that mode is not pinned down, and the scripts parse `/ensemble:<cmd>` and plugin-root paths that mean nothing to Copilot |

Decisions fixed by the PRD and carried here: model tiers are dropped; hidden commands keep a prompt file outside the scanned folder; unsupported events are named, never skipped; no MCP configuration ships; no CI workflow changes; pre-existing files change additively only.

## Copilot target research

The digest behind this section fetched official GitHub Docs and VS Code pages. The `code.visualstudio.com` pages for agents, skills, prompt files, hooks, MCP, plugins and tools carried the date 11/25/2026 and the notice that the VS Code Local harness is deprecated with removal in February 2027. The VS Code instructions pages exposed no date. No `docs.github.com` page exposes a last-updated date. Each subsection records the confirmed contract, the pages, and what stayed unresolved.

### Custom agents

| Item | Confirmed |
|---|---|
| Location | `.github/agents/<name>.agent.md` on VS Code, Copilot CLI and the cloud agent |
| Frontmatter | `name` optional, `description` required, `tools` string or array |
| Unknown tool identifier | ignored on every surface |
| Body limit | 30,000 characters |
| `model` | string in the GitHub reference, applied in IDEs only, not by the cloud agent; string or array in VS Code; `provider/id` in the CLI |
| Identity | filename minus extension; lowest level wins |
| `target` | `vscode` or `github-copilot`; unset means both |
| `disable-model-invocation` | boolean, replaces retired `infer` |

Confirmed against:

- https://docs.github.com/en/copilot/reference/custom-agents-configuration
- https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/create-custom-agents
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
- https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/use-copilot-agents/use-custom-agents
- https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference (dated 11/25/2026)
- https://code.visualstudio.com/docs/copilot/customization/custom-agents
- https://code.visualstudio.com/docs/copilot/agents/subagents (dated 11/25/2026)

Unresolved:

- No page states whether an unknown frontmatter key is ignored or an error at runtime. VS Code flags it in the editor only.
- No official list of `model` values exists. The three surfaces take incompatible forms. The generator emits no `model`.
- No length or character limit for `name` is documented. Only the filename is constrained.

### Agent Skills

| Item | Confirmed |
|---|---|
| Location | `.github/skills/<name>/SKILL.md`; also `.claude/skills` and `.agents/skills` |
| `name` | required, lowercase with hyphens, must equal the directory in VS Code |
| `name` length | 64 characters (VS Code) |
| `description` | required; 1,024 characters (VS Code) |
| `disable-model-invocation: true` | slash command only (VS Code); on Copilot CLI a slash command injects the skill anyway, the flag only refuses the model's `skill` tool call, so the generator drops it |
| `$ARGUMENTS` | Copilot CLI substitutes the text after the slash command for every occurrence (observed, CLI 1.0.114); the generator prepends a note stating it once |
| Explicit invocation | `/<skill-name>` in VS Code and Copilot CLI |
| Extra files | auto-discovered in the skill directory; VS Code loads only referenced files |
| Surfaces | VS Code, Visual Studio, GitHub.com, Copilot CLI; JetBrains preview |

Confirmed against:

- https://docs.github.com/en/copilot/concepts/agents/about-agent-skills
- https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/add-skills
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills
- https://docs.github.com/en/copilot/reference/customization-cheat-sheet
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference
- https://code.visualstudio.com/docs/agent-customization/agent-skills (dated 11/25/2026)

Unresolved:

- GitHub Docs say `name` "typically" matches the directory. VS Code says it must. The generator enforces the stricter rule.
- The 64 and 1,024 limits come from VS Code only. GitHub Docs defer to the Agent Skills specification.
- No fetched page says whether the cloud agent honours `disable-model-invocation` or `argument-hint`.
- Named `references/` and `scripts/` folders are a convention, not a documented contract.

### Prompt files

| Item | Confirmed |
|---|---|
| Location | `.github/prompts/*.prompt.md`; default setting `{ ".github/prompts": true }` |
| Frontmatter | `name`, `description`, `argument-hint`, `agent` (`ask`, `agent`, `plan` or a custom agent), `model`, `tools` |
| Invocation | `/<name>` in VS Code chat; trailing text passed as context |
| Readers | VS Code Local harness only |
| Not read by | Copilot CLI, the cloud agent, the VS Code Copilot harness |
| Status | deprecated with the Local harness; removal February 2027 |
| Migration | convert to a skill with `disable-model-invocation: true` |

Confirmed against:

- https://code.visualstudio.com/docs/agent-customization/prompt-files (dated 11/25/2026)
- https://code.visualstudio.com/docs/agent-customization/migrate-customizations
- https://code.visualstudio.com/docs/agents/reference/ai-settings
- https://code.visualstudio.com/updates/v1_100 and https://code.visualstudio.com/updates/v1_106 (`mode` became `agent`)
- https://docs.github.com/en/copilot/reference/customization-cheat-sheet
- https://docs.github.com/en/copilot/tutorials/customization-library/prompt-files/your-first-prompt-file

Unresolved:

- No page documents how trailing text is interpolated. The stub tells the model in prose to treat it as the arguments.
- No page states whether the prompt folder scan is recursive. The hidden-prompt placement relies on it not being so.
- `mode` is legacy and `agent` is current, with no explicit deprecation notice.

### Repository instructions

| Item | Confirmed |
|---|---|
| Location | `.github/copilot-instructions.md`, no frontmatter |
| Readers | GitHub.com chat, cloud agent, code review, VS Code, Visual Studio, JetBrains, Copilot CLI |
| Path-specific | `.github/instructions/*.instructions.md` with `applyTo` globs |
| Agent instructions | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` also read by the CLI and cloud agent |
| Size | no numeric limit; short self-contained statements recommended |
| Combination | all applicable files are sent; no cross-harness precedence |

Confirmed against:

- https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
- https://docs.github.com/en/copilot/reference/custom-instructions-support
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions
- https://docs.github.com/en/copilot/concepts/prompting/response-customization?tool=webui
- https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference
- https://code.visualstudio.com/docs/agent-customization/custom-instructions

Unresolved:

- GitHub Docs give a precedence order for GitHub.com chat. VS Code says none exists across harnesses.
- A project that owns this file today gets it replaced under a forced install. See the Risk Register.

### Hooks

| Item | Confirmed |
|---|---|
| Location | `.github/hooks/*.json`; the cloud agent reads only this location |
| File schema | `version: 1`, `hooks` keyed by camelCase event, arrays of entries |
| Entry fields | `type: command`, `bash`, `powershell`, `command`, `cwd`, `env`, `timeoutSec` (default 30), `matcher` |
| Matcher | compiled as `^(?:PATTERN)$` over the tool name |
| Stdin | `sessionId`, `timestamp`, `cwd`, `toolName`, `toolArgs` (JSON string), `toolResult`, `prompt`, `reason` |
| preToolUse answer | `permissionDecision` allow, deny or ask, with `permissionDecisionReason` |
| agentStop, subagentStop answer | `decision` block or allow, with `reason` |
| permissionRequest answer | `behavior` allow or deny, with `message` |
| Exit 2 | warning by default; deny for preToolUse and permissionRequest |
| Cloud agent | ignores `powershell`; `permissionRequest` has no effect; `ask` becomes deny |
| VS Code | nine events; no `errorOccurred` or `permissionRequest`; Local harness ignores matchers |
| Claude compatibility | PascalCase events and Claude tool names accepted by the CLI |

Confirmed against:

- https://docs.github.com/en/copilot/reference/hooks-reference
- https://docs.github.com/en/copilot/reference/hooks-configuration
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-hooks
- https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/use-hooks
- https://docs.github.com/en/copilot/concepts/agents/hooks
- https://code.visualstudio.com/docs/copilot/customization/hooks (dated 11/25/2026)

Unresolved:

- The event list differs by page: fourteen in the reference, nine in VS Code, six in the cloud how-to.
- No page says whether exit-2 stderr reaches the model. The adapter puts the reason in the decision object where one exists.
- The two reference pages contradict each other on load order. Order has no effect since every entry runs.
- Payload field names come from documentation only. The adapter never invents an absent field.

### MCP configuration

Ensemble ships no MCP server, so the generator emits no MCP file. The formats are recorded for a future need.

| Surface | File | Shape |
|---|---|---|
| VS Code Local harness | `.vscode/mcp.json` | `servers`, `inputs`, optional `sandbox`; deprecated with Local |
| VS Code Copilot harness, Copilot CLI | `.mcp.json` (local) or `.github/mcp.json` (shared) | `mcpServers`; `type` local, http or sse; per-server `tools` allowlist |
| Copilot CLI user level | `~/.copilot/mcp-config.json` | `mcpServers`; project files win |
| Cloud agent | repository Settings, Copilot, MCP servers | `mcpServers` JSON; `tools` and `type` required; `COPILOT_MCP_*` secrets |
| Custom agent | `mcp-servers` frontmatter | YAML form of the repository JSON; not used by IDE agents |

Confirmed against:

- https://code.visualstudio.com/docs/agents/reference/mcp-configuration (dated 11/25/2026)
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference
- https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/configure-mcp-servers
- https://docs.github.com/en/copilot/reference/custom-agents-configuration

Unresolved:

- The local transport is `local` on the CLI and cloud pages and `stdio` on the VS Code portable page. The cloud agent accepts both.
- Whether the CLI honours `mcp-servers` in an agent file is not stated on the CLI page.

### CLI plugins

| Item | Confirmed |
|---|---|
| Manifest formats | Agent Plugins 1.0 (`$schema`, root `plugin.json`) and legacy (no `$schema`) |
| Legacy manifest locations | `.plugin/plugin.json`, `plugin.json`, `.github/plugin/plugin.json`, `.claude-plugin/plugin.json` |
| Legacy fields | `name` (kebab-case, 64 max), `description`, `version`, `author`, `homepage`, `repository`, `license`, `keywords`, plus `agents`, `skills`, `commands`, `hooks`, `mcpServers`, `lspServers` paths |
| Agent Plugins 1.0 | only `$schema`, `name`, `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords`, `extensions`; no portable agents or hooks |
| Install sources | `plugin@marketplace`, `OWNER/REPO`, `OWNER/REPO:PATH`, git URL, local path |
| Marketplace file locations | `marketplace.json`, `.plugin/`, `.github/plugin/`, `.claude-plugin/marketplace.json` |
| Plugin hooks | receive `PLUGIN_ROOT`, `COPILOT_PLUGIN_ROOT` and `CLAUDE_PLUGIN_ROOT` (changelog 1.0.26) |
| Precedence | project and personal agents and skills beat plugin ones |
| Cloud agent | plugins via `.github/copilot/settings.json` `enabledPlugins`; hooks only from `.github/hooks/` |
| VS Code | reads the CLI's installed plugins; supports Copilot, Claude and OpenPlugin formats |

Confirmed against:

- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-finding-installing
- https://docs.github.com/en/copilot/concepts/customizations/plugins
- https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/configuring-agent-settings
- https://code.visualstudio.com/docs/agent-customization/agent-plugins (dated 11/25/2026)
- https://raw.githubusercontent.com/github/copilot-cli/refs/heads/main/changelog.md (newest entry 1.0.116, 2026-11-25)

Unresolved:

- Which legacy manifest wins when `.github/plugin/plugin.json` and `.claude-plugin/plugin.json` both exist. Not documented, not run live.
- No page guarantees field-by-field compatibility for a Claude manifest loaded as a legacy plugin.
- Direct installs from a repository or path print a deprecation warning; changelog 1.0.108 extended it from the terminal command to the `/plugin install` slash form. Marketplace installs do not.
- No `instructions` field exists in either manifest format. The instructions file reaches a user only through a project install.

### Tool identifiers

| Alias | Compatible names | Cloud tool | CLI native |
|---|---|---|---|
| `execute` | shell, Bash, powershell | `bash`, `powershell` | `bash`, `powershell` |
| `read` | Read, NotebookRead | `view` | `view` |
| `edit` | Edit, MultiEdit, Write, NotebookEdit | `str_replace_editor` | `edit`, `create`, `apply_patch` |
| `search` | Grep, Glob | `search` | `grep`, `glob` |
| `agent` | custom-agent, Task | custom agent tools | `task` |
| `web` | WebSearch, WebFetch | not applicable | `web_fetch` |
| `todo` | TodoWrite | not supported | none documented |

Other CLI native names: `ask_user`, `skill`. VS Code client tools keep a qualified name such as `vscode/askQuestions`. Aliases are case-insensitive. Every surface ignores an identifier it does not know.

Confirmed against:

- https://docs.github.com/en/copilot/reference/custom-agents-configuration
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
- https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference (dated 11/25/2026)
- https://code.visualstudio.com/docs/agents/reference/tools-reference (dated 11/25/2026)
- https://code.visualstudio.com/docs/agent-customization/migrate-customizations
- https://github.com/github/awesome-copilot/blob/main/instructions/agents.instructions.md

Unresolved:

- `tools: []` disables all tools on GitHub.com. VS Code never defines the empty list.
- VS Code does not say whether `task` or `Task` is accepted in a `tools` list; the generator emits `agent`.
- MCP tool names are `server/tool` on VS Code and GitHub.com and `server-tool` at runtime in the CLI.
- No surface documents a web search tool. `web` fetches pages only.

## System Architecture

### Package structure

```
packages/copilot/
├── package.json                      @sunstone-partners/ensemble-copilot 1.0.0, bin ensemble-copilot-install
├── .claude-plugin/plugin.json        Claude manifest, same version
├── AGENTS.md, README.md, CHANGELOG.md
├── bin/install.js                    project installer
├── tests/
│   ├── package-structure.test.js
│   ├── generator.test.js
│   ├── hook-adapter.test.js
│   └── installer.test.js
└── .github/                          generated; the exact installed layout
    ├── copilot-instructions.md
    ├── agents/<name>.agent.md        24
    ├── prompts/ensemble-<cmd>.prompt.md   32
    ├── prompts/_hidden/              8
    ├── skills/<name>/                122: SKILL.md, references/, reference/, scripts/, REFERENCE.md, adapter.yaml
    ├── hooks/ensemble.json           9 hooks from 4 packages
    ├── ensemble/
    │   ├── hook-adapter.js
    │   ├── manifest.json             counts, maps, file list, pluginOnly
    │   └── lib/<pkg>/                7 vendored packages
    └── plugin/plugin.json            Copilot CLI plugin manifest, plugin-only

scripts/generate-copilot/
├── index.js                          generator; constants at the top are the maps
└── hook-adapter.js                   source of the shipped adapter
scripts/install-copilot-project.js    root wrapper for the installer
```

### Components

| Component | Where | Role |
|---|---|---|
| Generator | `index.js` in the generator directory | Discovers sources, builds every artifact in memory, flushes or checks |
| Output collector | `Output` class in the generator | Collision check, LF normalization, sorted wholesale write, diff against disk |
| Plugin-root rewriter | `rewritePluginRoot` | Three rules; marks packages for vendoring |
| Skill copier | `copySkills`, `checkSkill` | Byte copy, rewrite, VS Code constraints |
| Prompt generator | `generatePrompts` | Stub per command YAML; builds the command-to-skill map |
| Agent generator | `generateAgents`, `translateTools` | Frontmatter, preamble, rewritten body, tool notes, body limit |
| Hook translator | `translateHooks`, `translateMatcher`, `adapterCommands` | One Copilot hook file; partial and unsupported records |
| Vendoring | `vendorPackages` | Runtime directories plus a dependency `package.json` per package |
| Instructions and manifests | `buildInstructions`, `buildPluginManifest` | Repository instructions, plugin manifest, install manifest |
| Hook adapter | `hook-adapter.js` beside the generator; copied into the output | Payload rebuild, matcher, script run, answer translation |
| Installer | `install.js` in the package `bin` | Manifest-driven copy, force, link |
| Root wrapper | `install-copilot-project.js` under root scripts | Forwards `npm run install:copilot` to the installer |

### Data flow

1. The generator lists source packages, excluding the mirrors and the other runtime layers.
2. Prompts first: every command YAML must be skill-backed; the map from command to skill feeds the rewriter.
3. Skills: each source skill is checked, copied, rewritten where it names a plugin-root path, and shipped with its referenced material.
4. Agents: each agent YAML needs its generated Claude Markdown beside it; the body is rewritten and wrapped with the preamble and tool notes.
5. Hooks: every package's `hooks.json` is translated into one Copilot file or recorded as unsupported.
6. The union of packages marked for vendoring is copied under the vendored runtime directory.
7. Instructions, the plugin manifest and the install manifest are written last. The manifest lists every file.
8. `flush` replaces the output directory; `--check` diffs instead and lists missing, changed and stale paths.

### Tool map

| Claude tool | Copilot identifiers | Surfaces | Body note |
|---|---|---|---|
| Read | `read` | all | none |
| Write, Edit, NotebookEdit | `edit` | all | none |
| Bash | `execute` | all | none |
| Grep, Glob | `search` | all | none |
| Task | `agent` | all | none |
| WebFetch | `web`, `web_fetch` | VS Code, CLI; not cloud | ask the user to paste the page |
| WebSearch | `web` | VS Code only; fetch, no search | ask for the URL or the facts |
| TodoWrite | `todo` | VS Code only | keep the list in the reply or a scratch file |
| AskUserQuestion | `ask_user`, `vscode/askQuestions` | CLI; VS Code when provided; not cloud | ask in a plain message |
| Skill | `skill` | CLI only | read the `SKILL.md` directly |

Identifiers emit in source order without duplicates. A tool missing from the map is recorded as dropped and named in the notes; no source tool is in that case. Six agents carry notes today: `ensemble-orchestrator`, `tech-lead-orchestrator`, `product-management-orchestrator` (TodoWrite, AskUserQuestion), `beads-build-wave` and `infrastructure-specialist` (Skill), `deep-debugger` (TodoWrite, Skill). Model tiers and Claude aliases emit no `model` key. The body limit is 30,000 characters; the largest body is 19,427 characters after the frontmatter, in a 19,712-byte file.

### Hook map

| Claude event | Copilot event | Status | Answer translation |
|---|---|---|---|
| PreToolUse | `preToolUse` | full | exit 2 becomes `permissionDecision: deny` with the reason |
| PostToolUse | `postToolUse` | full | none |
| Stop | `agentStop` | full | exit 2 becomes `decision: block` with the reason |
| SubagentStop | `subagentStop` | full | exit 2 becomes `decision: block` with the reason |
| SessionEnd | `sessionEnd` | full | none |
| UserPromptSubmit | `userPromptSubmitted` | partial | Copilot ignores the answer; exit 2 is a warning |
| PermissionRequest | `permissionRequest` | partial | Claude `decision.behavior` becomes `behavior`; CLI only; `mcp__*` never matches |
| StopFailure | none | unsupported | `errorOccurred` fires for any error, including mid-turn tool errors |
| SessionStart, Notification, PreCompact | none | unsupported | no Ensemble package uses them |

Translated hooks today: guards (PreToolUse on Bash, Stop, SubagentStop), lifecycle-claude (UserPromptSubmit, Stop, SessionEnd), permitter (PermissionRequest on `Bash|mcp__.*`), telemetry (PostToolUse on `Skill|Task|Agent`, UserPromptSubmit). The one unsupported source hook is lifecycle-claude's StopFailure. A hook whose type is not `command` is recorded as unsupported with the type named.

Matcher widening in the Copilot file:

| Claude name | Copilot names |
|---|---|
| Bash | `bash`, `powershell`, `shell`, `execute` |
| Read | `view`, `read` |
| Write | `create` |
| Edit | `edit`, `apply_patch` |
| Grep | `grep`, `rg` |
| Glob | `glob` |
| Task, Agent | `task` |
| Skill | `skill` |
| WebFetch | `web_fetch` |

A part that is not a plain Claude tool name stays as written. The adapter applies the original matcher again over the mapped-back Claude name, so the file's matcher only has to be no narrower than the source.

Adapter contract:

- Rebuilds the Claude payload: every camelCase key becomes snake_case; `hook_event_name`, `session_id`, `cwd` set; `tool_name` mapped from the Copilot name; `tool_input` parsed from the `toolArgs` JSON string; `tool_response` from `toolResult`.
- Rewrites a `/ensemble-<cmd>` prompt to `/ensemble:<cmd>` on UserPromptSubmit.
- Exits 0 without running the script when the matcher does not match on a tool event.
- Runs the script with `cwd` set to the payload `cwd`, `CLAUDE_PROJECT_DIR` set, and `ENSEMBLE_HOOK_HOST=copilot`.
- Resolves `.github/ensemble/` paths in the command against its own location, so the working directory does not matter.
- Hook commands invoke it under `COPILOT_PLUGIN_ROOT` when the package runs as a plugin, else under `git rev-parse --show-toplevel`, else the current directory, in bash and the PowerShell equivalent, so they resolve as a plugin and in a project whatever the process working directory. Each command ends in `exit 0`, so a missing adapter never turns a `preToolUse` command failure into a denial of every tool call. A source timeout becomes `timeoutSec`.

### Plugin-root rewrite rules

| Rule | Source path | Result |
|---|---|---|
| 1 | `${CLAUDE_PLUGIN_ROOT}/skills/<x>` | `.github/skills/<x>` |
| 2 | `${CLAUDE_PLUGIN_ROOT}/commands/ensemble/<cmd>.md` | `.github/skills/<skill>/SKILL.md` for a skill-backed command |
| 3 | any other `${CLAUDE_PLUGIN_ROOT}` | `.github/ensemble/lib/<owning package>`; package marked for vendoring |

Both spellings, braced and bare, are rewritten. The bare word survives in one agent's prose and in vendored JavaScript that reads the environment variable; only path tokens change. Paths are relative to the repository for a project install and to the plugin directory for a plugin install. The instructions file and every agent preamble say so. The generator rewrites nine skills and lists them in the manifest under `rewrittenPluginRoot`; the manifest is the source for that count.

### Vendored packages

| Package | Files | Why |
|---|---|---|
| development | 150 | toolchain CLI, TRD graph and work-graph libraries named by skills |
| e2e-testing | 25 | Playwright adapter scripts |
| guards | 4 | pre-bash and stop-gate hooks |
| lifecycle-claude | 2 | lifecycle bundle |
| permitter | 4 | permitter hook |
| product | 8 | feature-test and binding scripts |
| telemetry | 1 | record hook |

Each vendored package ships its `lib/`, `toolchain/`, `hooks/` and `bundle/` directories as present, minus `hooks.json`, tests and fixtures, with a `package.json` naming the dependencies its modules require. The `lib/` placement matches the repository ESLint ignore for every vendored tree.

### Installer contract

| Mode | Behaviour |
|---|---|
| plain | copies every manifest file except plugin-only entries under `<path>/.github/`; refuses if any owned path exists |
| `--force` | replaces owned files; removes files a previous install's manifest listed that this version no longer ships; prunes emptied directories |
| `--link` | symlinks the owned top-level entries; junctions on Windows; a present entry blocks without `--force` |
| no output beside installer | fails and names the generate command |

Nothing outside the manifest is created, changed or removed in any mode. The root wrapper forwards `npm run install:copilot <path> [--force] [--link]` to the package installer.

### Plugin manifest

The generated manifest carries the package name, version, description, author, homepage, repository, license and keywords, plus `agents`, `skills` and `hooks` paths relative to the package. It is listed as plugin-only in the install manifest, so a project install skips it.

## Master Task List

Branch `feat/copilot-runtime` holds every task, done. Hours are the estimates the work would have carried.

### PR 1: Generator core

**Shippable State:** `npm run generate:copilot` writes the full layout from the sources, twice identically, and `--check` passes on the committed tree.

- [x] **TRD-001** Generator skeleton, source discovery and shared helpers (`scripts/generate-copilot/index.js`) [satisfies REQ-001] (4h)
  - Validates PRD ACs: AC-001-1, AC-001-2, AC-001-3
  - Implementation AC:
    - [x] Given the repository, when the generator runs, then it reads agent YAML, command YAML, `SKILL.md` and `hooks.json` from source packages only, excluding `pi`, `full`, `codex`, `opencode` and `copilot`
    - [x] Given a skill-backed command or a file's owning package, when resolved, then the shared `skill-backed-command`, `mirror-packages` and `file-discovery` helpers answer, as for Codex and OpenCode
    - [x] Given a new source package, when the generator runs, then its artifacts appear with no generator change

- [x] **TRD-001-TEST** Source discovery [verifies TRD-001] [satisfies REQ-001] [depends: TRD-001] (2h)
  - Validates PRD ACs: AC-001-1, AC-001-3
  - Test AC:
    - [x] Scenario: one agent file per source YAML -- Given every agent YAML under the source packages, When the output is listed, Then exactly one `.agent.md` exists per YAML and none without a source
    - [x] Scenario: no prompt without a source -- Given the prompt directories, When compared with the command YAMLs, Then every prompt file has a source command

- [x] **TRD-002** Deterministic wholesale output (`Output` class, `normalizeLineEndings`, `flush`) [satisfies REQ-002] [depends: TRD-001] (3h)
  - Validates PRD ACs: AC-002-1, AC-002-2, AC-002-3, AC-002-4
  - Implementation AC:
    - [x] Given a run, when it flushes, then the output directory is removed and rewritten with exactly the registered files
    - [x] Given the same sources, when run twice, then every file is byte-identical: sorted iteration, LF endings, no timestamps
    - [x] Given a CRLF checkout, when text sources are read, then line endings normalize before any output
    - [x] Given two registrations of one path with different bytes, when registered, then the generator fails naming the collision

- [x] **TRD-002-TEST** Determinism [verifies TRD-002] [satisfies REQ-002] [depends: TRD-002] (2h)
  - Validates PRD ACs: AC-002-2, AC-002-4
  - Test AC:
    - [x] Scenario: two generations identical -- Given two in-memory generations, When their file sets are compared, Then paths and bytes match
    - [x] Scenario: manifest lists everything -- Given the install manifest, When compared with the output directory, Then it lists every file and nothing else

- [x] **TRD-003** Check mode and the generate-validate gate (`diffAgainstDisk`, root `package.json` scripts) [satisfies REQ-003] [depends: TRD-002] (2h)
  - Validates PRD ACs: AC-003-1, AC-003-2, AC-003-3, AC-003-4
  - Implementation AC:
    - [x] Given matching output, when `--check` runs, then it exits 0 and prints the file count
    - [x] Given a stale tree, when `--check` runs, then it exits 1 and lists each missing, changed or stale path
    - [x] Given `npm run generate:validate`, when it runs, then the Copilot check is its last step

- [x] **TRD-003-TEST** The gate can fail [verifies TRD-003] [satisfies REQ-003] [depends: TRD-003] (1h)
  - Validates PRD ACs: AC-003-1, AC-003-3, AC-003-4
  - Test AC:
    - [x] Scenario: committed output current -- Given the committed tree, When `--check` runs in the test, Then it reports no difference
    - [x] Scenario: scripts wired -- Given the root `package.json`, When read, Then `generate:copilot`, `generate:copilot:check` and `install:copilot` exist and `generate:validate` ends with the check
    - [x] Scenario: edited file fails -- Given a generated copy with one file edited, one removed and one added, When `diffAgainstDisk` runs, Then the three paths are reported as changed, missing and stale

- [x] **TRD-004** Plugin-root rewriting (`rewritePluginRoot`) [satisfies REQ-017] [depends: TRD-001] (3h)
  - Validates PRD ACs: AC-017-1, AC-017-2, AC-017-3, AC-017-4, AC-017-5
  - Implementation AC:
    - [x] Given `<root>/skills/<x>`, when rewritten, then the result is `.github/skills/<x>`
    - [x] Given `<root>/commands/ensemble/<cmd>.md` for a skill-backed command, when rewritten, then the result is that skill's `SKILL.md`
    - [x] Given any other plugin-root path, when rewritten, then the result is the vendored package directory and the package is marked
    - [x] Given both spellings, when rewritten, then neither survives as a path token; the bare word in prose or JavaScript is untouched

- [x] **TRD-004-TEST** Rewrite rules [verifies TRD-004] [satisfies REQ-017] [depends: TRD-004] (2h)
  - Validates PRD ACs: AC-017-1, AC-017-2, AC-017-3, AC-017-4
  - Test AC:
    - [x] Scenario: three rules -- Given one sample per rule, When rewritten, Then each yields the documented result and rule 3 marks the package
    - [x] Scenario: no token survives -- Given every generated text file, When searched for either spelling followed by a path, Then none is found
    - [x] Scenario: targets ship -- Given every rewritten `.github/` path in the output, When resolved, Then the file exists in the output

- [x] **TRD-005** Vendoring (`vendorPackages`) [satisfies REQ-018] [depends: TRD-004] (3h)
  - Validates PRD ACs: AC-018-1, AC-018-2, AC-018-3, AC-018-4
  - Implementation AC:
    - [x] Given a marked package, when vendored, then its `lib/`, `toolchain/`, `hooks/` and `bundle/` ship with layout preserved, minus `hooks.json`, tests and fixtures
    - [x] Given a vendored package, when written, then a `package.json` names its source dependencies
    - [x] Given the current sources, when counted, then seven packages are vendored
    - [x] Given the ESLint configuration, when lint runs, then `**/lib/**` covers the vendored tree

- [x] **TRD-005-TEST** Vendored packages [verifies TRD-005] [satisfies REQ-018] [depends: TRD-005] (1h)
  - Validates PRD ACs: AC-018-2, AC-018-3
  - Test AC:
    - [x] Scenario: dependencies carried -- Given each vendored package, When its `package.json` is read, Then it lists the dependencies the source package declares
    - [x] Scenario: count -- Given the manifest, When counted, Then `vendoredPackages` is 7 and the named packages are present

### PR 2: Agents, commands, skills and instructions

**Shippable State:** 24 agents, 40 prompt files, 122 skills and the instructions file exist in the committed output and pass their constraints.

- [x] **TRD-006** Agent files (`generateAgents`) [satisfies REQ-004] [depends: TRD-004] (3h)
  - Validates PRD ACs: AC-004-1, AC-004-2, AC-004-3, AC-004-4
  - Implementation AC:
    - [x] Given an agent YAML, when generated, then `agents/<name>.agent.md` carries `name`, `description` and `tools`
    - [x] Given the body, when read, then it is the generated Claude Markdown, rewritten, after a preamble naming both install paths
    - [x] Given no generated Markdown beside the YAML, when the generator runs, then it fails naming the file
    - [x] Given the current sources, when counted, then 24 agent files exist

- [x] **TRD-006-TEST** Agent files [verifies TRD-006] [satisfies REQ-004] [depends: TRD-006] (1h)
  - Validates PRD ACs: AC-004-1, AC-004-4
  - Test AC:
    - [x] Scenario: valid frontmatter -- Given every agent file, When parsed, Then `name`, `description` and `tools` are present and the name equals the file name

- [x] **TRD-007** Tool map and tool notes (`TOOL_MAP`, `TOOL_GAP_NOTES`, `translateTools`) [satisfies REQ-005] [depends: TRD-006] (3h)
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-3, AC-005-4
  - Implementation AC:
    - [x] Given a tool list, when translated, then identifiers emit in source order without duplicates
    - [x] Given a tool whose surfaces are not all, when the file is written, then a "Copilot tool notes" section names the tool, identifiers, surfaces and the fallback
    - [x] Given a tool missing from the map, when translated, then it is recorded as dropped and named in the notes
    - [x] Given any agent file, when its tools are inspected, then every identifier is one the map produces

- [x] **TRD-007-TEST** Tool translation [verifies TRD-007] [satisfies REQ-005] [depends: TRD-007] (2h)
  - Validates PRD ACs: AC-005-1, AC-005-2, AC-005-3, AC-005-4
  - Test AC:
    - [x] Scenario: known identifiers only, partial noted -- Given every agent file and its source YAML, When compared, Then the tool list equals the translation and every partial tool is named in the body
    - [x] Scenario: unknown tool dropped -- Given a list with an unknown tool and a duplicate, When translated, Then the unknown is dropped with a note and the order holds without duplicates

- [x] **TRD-008** Model omission and body limit (`MODEL_TIERS`, `AGENT_BODY_MAX_CHARS`) [satisfies REQ-006] [depends: TRD-006] (1h)
  - Validates PRD ACs: AC-006-1, AC-006-2, AC-006-3
  - Implementation AC:
    - [x] Given a tier or Claude alias, when written, then no `model` key is emitted
    - [x] Given a body over 30,000 characters, when generated, then the generator fails naming the agent and length
    - [x] Given the current sources, when measured, then the largest body is 19,427 characters

- [x] **TRD-008-TEST** Model and limit [verifies TRD-008] [satisfies REQ-006] [depends: TRD-008] (1h)
  - Validates PRD ACs: AC-006-1, AC-006-3
  - Test AC:
    - [x] Scenario: no model key -- Given every agent file, When parsed, Then none carries `model`
    - [x] Scenario: under the limit -- Given every agent file, When measured, Then each body is under 30,000 characters

- [x] **TRD-009** Prompt-file stubs (`generatePrompts`) [satisfies REQ-007] [depends: TRD-001] (2h)
  - Validates PRD ACs: AC-007-1, AC-007-2, AC-007-3, AC-007-4
  - Implementation AC:
    - [x] Given a skill-backed command, when generated, then `prompts/ensemble-<cmd>.prompt.md` carries `name`, `description`, `agent: agent` and `argument-hint` when the YAML has one
    - [x] Given the body, when read, then it sends the model to the shipped `SKILL.md` and passes the trailing text as the arguments
    - [x] Given a command that is not skill-backed, when generated, then the generator fails naming the migration script
    - [x] Given a command whose skill does not resolve, when generated, then the generator fails naming the command

- [x] **TRD-009-TEST** Prompt stubs [verifies TRD-009] [satisfies REQ-007] [depends: TRD-009] (1h)
  - Validates PRD ACs: AC-007-1, AC-007-2
  - Test AC:
    - [x] Scenario: stub points at a shipped skill -- Given every command YAML, When its prompt file is read, Then the frontmatter is valid and the named `SKILL.md` exists in the output

- [x] **TRD-010** Hidden prompts (`LAYOUT.hiddenPrompts`) [satisfies REQ-008] [depends: TRD-009] (1h)
  - Validates PRD ACs: AC-008-1, AC-008-2, AC-008-3
  - Implementation AC:
    - [x] Given hidden visibility, when generated, then the file lands in `prompts/_hidden/`
    - [x] Given the current sources, when counted, then 32 visible and 8 hidden prompt files exist
    - [x] Given the hand-authored init-project command, when the generator runs, then no prompt file exists for it

- [x] **TRD-010-TEST** Hidden placement [verifies TRD-010] [satisfies REQ-008] [depends: TRD-010] (1h)
  - Validates PRD ACs: AC-008-1, AC-008-2
  - Test AC:
    - [x] Scenario: hidden under _hidden -- Given every command YAML with hidden visibility, When located, Then its prompt file is under `_hidden/` and no visible copy exists

- [x] **TRD-011** Command skill as the slash command (`buildInstructions`, shipped command skills) [satisfies REQ-009] [depends: TRD-009] [depends: TRD-012] (1h)
  - Validates PRD ACs: AC-009-1, AC-009-2
  - Implementation AC:
    - [x] Given a command skill `ensemble-<cmd>` with model invocation disabled, when shipped, then VS Code and Copilot CLI expose `/ensemble-<cmd>`
    - [x] Given the instructions file, when read, then it states the invocation form and names the prompt files as the VS Code duplicate

- [x] **TRD-011-TEST** Invocation statement [verifies TRD-011] [satisfies REQ-009] [depends: TRD-011] (1h)
  - Validates PRD ACs: AC-009-2
  - Test AC:
    - [x] Scenario: instructions name the form -- Given the instructions file, When read, Then it contains `/ensemble-<name>` and the prompt-file note

- [x] **TRD-012** Skill copy with referenced material (`copySkills`) [satisfies REQ-010] [depends: TRD-004] (3h)
  - Validates PRD ACs: AC-010-1, AC-010-2, AC-010-3, AC-010-4
  - Implementation AC:
    - [x] Given a source skill, when copied, then `SKILL.md` is byte-identical unless it names a plugin-root path
    - [x] Given `references/`, `reference/`, `scripts/`, `REFERENCE.md` or `adapter.yaml`, when copied, then they ship; templates, examples, fixtures and tests stay behind
    - [x] Given a rewritten skill, when listed, then the manifest marks it `rewrittenPluginRoot`
    - [x] Given the current sources, when counted, then 122 skill directories exist

- [x] **TRD-012-TEST** Skill copies [verifies TRD-012] [satisfies REQ-010] [depends: TRD-012] (2h)
  - Validates PRD ACs: AC-010-1, AC-010-2, AC-010-4
  - Test AC:
    - [x] Scenario: count and names -- Given the source skills, When compared with the output, Then the sets are equal name for name
    - [x] Scenario: equal after rewrite -- Given each `SKILL.md`, When compared with its source after the rewrite, Then they are equal, and byte-identical where the source has no plugin-root path
    - [x] Scenario: shipped entries only -- Given each skill directory, When listed, Then only the shipped directories and files are present

- [x] **TRD-013** Skill constraints (`checkSkill`, `discoverSkills`) [satisfies REQ-011] [depends: TRD-012] (1h)
  - Validates PRD ACs: AC-011-1, AC-011-2, AC-011-3, AC-011-4
  - Implementation AC:
    - [x] Given a name unequal to the directory, when checked, then the generator fails naming the file
    - [x] Given a name over 64 or a description over 1,024 characters, when checked, then it fails naming the limit
    - [x] Given no description, when checked, then it fails
    - [x] Given two packages shipping one skill name, when discovered, then it fails naming both packages

- [x] **TRD-013-TEST** Skills conform to the specification [verifies TRD-013] [satisfies REQ-011] [depends: TRD-013] (1h)
  - Validates PRD ACs: AC-011-1, AC-011-3
  - Test AC:
    - [x] Scenario: skills-ref passes -- Given every shipped skill, When the skills-ref validator runs over them, Then it reports no violation

- [x] **TRD-014** Repository instructions (`buildInstructions`) [satisfies REQ-012] [depends: TRD-006] [depends: TRD-009] [depends: TRD-012] (2h)
  - Validates PRD ACs: AC-012-1, AC-012-2, AC-012-3
  - Implementation AC:
    - [x] Given the output, when written, then the file states the counts, locations, slash-command form, vendored runtime location and the relative-path rule
    - [x] Given the file, when read, then it lists every visible command with its description and the agent routing
    - [x] Given the file, when measured, then it is 67 lines, within 150

- [x] **TRD-014-TEST** Instructions file [verifies TRD-014] [satisfies REQ-012] [depends: TRD-014] (1h)
  - Validates PRD ACs: AC-012-1, AC-012-3
  - Test AC:
    - [x] Scenario: concise and explicit -- Given the file, When read, Then it is at most 150 lines and names the invocation form

### PR 3: Hooks

**Shippable State:** One Copilot hook file runs the nine translatable Ensemble hooks through the adapter, and the unsupported event is documented.

- [x] **TRD-015** Hook event map and hook file (`HOOK_EVENT_MAP`, `translateHooks`) [satisfies REQ-013] [depends: TRD-004] (3h)
  - Validates PRD ACs: AC-013-1, AC-013-2, AC-013-3, AC-013-4, AC-013-5
  - Implementation AC:
    - [x] Given every `hooks.json`, when translated, then one `hooks/ensemble.json` exists whose events are only the mapped Copilot events
    - [x] Given the current sources, when counted, then 9 hooks from 4 packages are translated
    - [x] Given UserPromptSubmit and PermissionRequest, when translated, then the manifest records the partial notes
    - [x] Given a non-command hook type, when translated, then it is recorded unsupported with the reason

- [x] **TRD-015-TEST** Hook file [verifies TRD-015] [satisfies REQ-013] [depends: TRD-015] (1h)
  - Validates PRD ACs: AC-013-1, AC-013-2
  - Test AC:
    - [x] Scenario: mapped events only -- Given the hook file, When parsed, Then `version` is 1, every event is a mapped one, and every entry runs the adapter

- [x] **TRD-016** Hook adapter (`scripts/generate-copilot/hook-adapter.js`) [satisfies REQ-014] [depends: TRD-015] (4h)
  - Validates PRD ACs: AC-014-1 to AC-014-8
  - Implementation AC:
    - [x] Given a Copilot payload, when rebuilt, then it carries snake_case fields, the event name, session id, cwd, mapped tool name, parsed tool input and tool response
    - [x] Given a `/ensemble-<cmd>` prompt, when rebuilt, then it reads `/ensemble:<cmd>`
    - [x] Given the original matcher, when it does not match the Claude tool name, then the adapter exits 0 without running the script
    - [x] Given the script, when spawned, then cwd is the payload cwd and `CLAUDE_PROJECT_DIR` is set
    - [x] Given exit 2 on PreToolUse, Stop or SubagentStop, when answered, then stdout carries the deny or block object with the reason
    - [x] Given a PermissionRequest decision object, when answered, then stdout carries the behavior object
    - [x] Given exit 2 on any other event, when answered, then the reason goes to stderr and the adapter exits 0

- [x] **TRD-016-TEST** Adapter translation [verifies TRD-016] [satisfies REQ-014] [depends: TRD-016] (3h)
  - Validates PRD ACs: AC-014-1 to AC-014-7
  - Test AC:
    - [x] Scenario: payload rebuilt -- Given a camelCase preToolUse payload, When rebuilt, Then fields are snake_case, `toolArgs` is parsed and the tool name maps back
    - [x] Scenario: snake_case passes through -- Given a Claude-compatible payload, When rebuilt, Then it is unchanged
    - [x] Scenario: command rewritten -- Given a prompt starting with the Copilot form, When rebuilt, Then it starts with the Claude form
    - [x] Scenario: matcher over Claude name -- Given a matcher and mapped names, When tested, Then only matching names pass
    - [x] Scenario: deny and block answers -- Given scripts exiting 2, When run under PreToolUse, Stop and SubagentStop, Then stdout carries the deny or block object; exit 0 answers nothing
    - [x] Scenario: no match, no run -- Given a tool the matcher does not name, When run, Then the script does not execute
    - [x] Scenario: behavior object -- Given a Claude decision object on PermissionRequest, When answered, Then stdout carries `behavior`
    - [x] Scenario: payload and environment delivered -- Given a script that echoes stdin and environment, When run, Then it sees the Claude payload and `CLAUDE_PROJECT_DIR`

- [x] **TRD-017** Unsupported events named (`UNSUPPORTED_HOOKS`, README) [satisfies REQ-015] [depends: TRD-015] (1h)
  - Validates PRD ACs: AC-015-1, AC-015-2, AC-015-3
  - Implementation AC:
    - [x] Given an event with no counterpart, when translated, then the manifest records package, event, source file and reason
    - [x] Given StopFailure, when documented, then the reason names `errorOccurred` and mid-turn tool errors
    - [x] Given the README, when read, then every unsupported event in the manifest appears

- [x] **TRD-017-TEST** README names every gap [verifies TRD-017] [satisfies REQ-015] [depends: TRD-017] (1h)
  - Validates PRD ACs: AC-015-1, AC-015-3
  - Test AC:
    - [x] Scenario: translated or unsupported, and documented -- Given every source hook, When checked, Then it is translated or listed unsupported, and the README names every unsupported and partial event

- [x] **TRD-018** Hook command resolution and matcher widening (`adapterCommands`, `translateMatcher`, `resolveCommand`) [satisfies REQ-016] [depends: TRD-016] (2h)
  - Validates PRD ACs: AC-016-1, AC-016-2, AC-016-3, AC-016-4
  - Implementation AC:
    - [x] Given a translated hook, when written, then bash and PowerShell commands use the plugin-root variable, fall back to the git toplevel and then `.`, and end in `exit 0`
    - [x] Given any working directory, when the adapter resolves the command, then `.github/ensemble/` paths resolve against its own location
    - [x] Given a Claude matcher, when written, then tool names widen to Copilot names and other parts stay as written
    - [x] Given a timeout, when written, then the entry carries `timeoutSec`

- [x] **TRD-018-TEST** Resolution and widening [verifies TRD-018] [satisfies REQ-016] [depends: TRD-018] (1h)
  - Validates PRD ACs: AC-016-2, AC-016-3
  - Test AC:
    - [x] Scenario: widened matcher -- Given `Bash|mcp__.*`, When translated, Then the result names the four shell tools and keeps `mcp__.*`
    - [x] Scenario: absolute resolution -- Given a command naming `.github/ensemble/`, When resolved, Then the path is absolute under the install root and a bare script runs with node

### PR 4: Install and release

**Shippable State:** The package installs as a Copilot CLI plugin or into a project's `.github/` tree, and every version entry agrees on 1.0.0.

- [x] **TRD-019** Copilot plugin manifest (`buildPluginManifest`) [satisfies REQ-019] [depends: TRD-002] (1h)
  - Validates PRD ACs: AC-019-1, AC-019-2, AC-019-3, AC-019-4
  - Implementation AC:
    - [x] Given the output, when written, then `plugin/plugin.json` is a legacy manifest naming the agents directory, skills directory and hook file
    - [x] Given the manifest, when read, then its metadata is the package's
    - [x] Given the marketplace entry, when a CLI user installs from it or by `OWNER/REPO:packages/copilot`, then the package is reachable; manifest precedence is not verified live
    - [x] Given the install manifest, when read, then `plugin` is plugin-only

- [x] **TRD-019-TEST** Plugin manifest [verifies TRD-019] [satisfies REQ-019] [depends: TRD-019] (1h)
  - Validates PRD ACs: AC-019-2, AC-019-4
  - Test AC:
    - [x] Scenario: metadata and version agree -- Given the Copilot manifest, When compared with the package, Then name and version match
    - [x] Scenario: plugin skipped in a project -- Given a project install, When listed, Then no `plugin/` entry exists

- [x] **TRD-020** Project installer and root wrapper (`bin/install.js`, `scripts/install-copilot-project.js`) [satisfies REQ-020] [depends: TRD-002] (3h)
  - Validates PRD ACs: AC-020-1, AC-020-2, AC-020-3, AC-020-4
  - Implementation AC:
    - [x] Given a clean project, when installed, then every manifest file except plugin-only lands under `.github/` and nothing else changes
    - [x] Given an owned path present, when run without `--force`, then it refuses, names the count and an example, and writes nothing
    - [x] Given no generated output, when run, then it fails naming the generate command
    - [x] Given `npm run install:copilot <path>`, when run, then the wrapper forwards to the installer

- [x] **TRD-020-TEST** Plain install [verifies TRD-020] [satisfies REQ-020] [depends: TRD-020] (2h)
  - Validates PRD ACs: AC-020-1, AC-020-2
  - Test AC:
    - [x] Scenario: usage -- Given no target, When run, Then usage prints and the exit code is 1
    - [x] Scenario: copies owned files only -- Given a project with its own `.github/` content, When installed, Then every non-plugin manifest file exists and the project's files are untouched

- [x] **TRD-021** Force and link modes (`bin/install.js`) [satisfies REQ-021] [depends: TRD-020] (3h)
  - Validates PRD ACs: AC-021-1, AC-021-2, AC-021-3
  - Implementation AC:
    - [x] Given `--force` over an earlier install, when run, then owned files are replaced, files the earlier manifest listed and this version lacks are removed, and emptied directories pruned
    - [x] Given `--link`, when run, then owned top-level entries are symlinked, junctions on Windows, and a present entry blocks without `--force`
    - [x] Given either mode, when finished, then nothing outside the manifest changed

- [x] **TRD-021-TEST** Force and link [verifies TRD-021] [satisfies REQ-021] [depends: TRD-021] (2h)
  - Validates PRD ACs: AC-021-1, AC-021-2, AC-021-3
  - Test AC:
    - [x] Scenario: refuse then replace -- Given a second install, When run without and then with `--force`, Then the first refuses and the second replaces and removes a stale file from the previous manifest
    - [x] Scenario: link -- Given `--link`, When run on a clean and then an occupied target, Then entries are links, the occupied run refuses, and `--force` replaces them

- [x] **TRD-022** Version and marketplace entries (package, Claude manifest, both marketplace files, Copilot manifest) [satisfies REQ-025] [depends: TRD-019] (1h)
  - Validates PRD ACs: AC-025-1, AC-025-2, AC-025-3
  - Implementation AC:
    - [x] Given the release, when read, then all five carry 1.0.0
    - [x] Given the version-sync script, when run, then the package passes
    - [x] Given both marketplace files, when read, then an `ensemble-copilot` entry points at the package with category core

- [x] **TRD-022-TEST** Version agreement [verifies TRD-022] [satisfies REQ-025] [depends: TRD-022] (1h)
  - Validates PRD ACs: AC-025-1, AC-025-3
  - Test AC:
    - [x] Scenario: five versions equal -- Given the five files, When read, Then every version is the same and the marketplace entries have category core

### PR 5: Gates, tests, documentation and constraints

**Shippable State:** Repository validation, generate-validate, lint, markdown lint and the package tests pass with the package present, and the package documents its gaps.

- [x] **TRD-023** Repository gates (prompt-budget baseline, lint scope, markdown lint) [satisfies REQ-022] [depends: TRD-002] (2h)
  - Validates PRD ACs: AC-022-1, AC-022-2, AC-022-3, AC-022-4
  - Implementation AC:
    - [x] Given `npm run validate`, when run, then every Markdown file under the generated tree passes the frontmatter check and 12 baseline entries cover skill copies over 1,500 words
    - [x] Given `npm run lint`, when run, then the generator, adapter, installer, tests and copied skill scripts are linted and the vendored tree is ignored
    - [x] Given `npm run lint:md`, when run, then dot directories are skipped
    - [x] Given the shared skills validator, when this release ships, then it is unchanged

- [x] **TRD-023-TEST** Gates pass with the package present [verifies TRD-023] [satisfies REQ-022] [depends: TRD-023] (1h)
  - Validates PRD ACs: AC-022-1, AC-022-4
  - Test AC:
    - [x] Scenario: skills-ref instead of the shared validator -- Given the shipped skills, When the package test runs skills-ref, Then it passes, and the shared validator script is unchanged in the diff

- [x] **TRD-024** Package test suite (`packages/copilot/tests/`) [satisfies REQ-023] [depends: TRD-003] [depends: TRD-021] (4h)
  - Validates PRD ACs: AC-023-1 to AC-023-10
  - Implementation AC:
    - [x] Given the four test files, when run, then they cover structure and versions, agents, prompts, skills, hooks, plugin-root tokens, installer modes, determinism and check, skills-ref, adapter translation and manifest completeness

- [x] **TRD-024-TEST** Test suite runs green [verifies TRD-024] [satisfies REQ-023] [depends: TRD-024] (1h)
  - Validates PRD ACs: AC-023-8, AC-023-10
  - Test AC:
    - [x] Scenario: jest green -- Given `npx jest packages/copilot`, When run, Then every test passes, including the two-generation and `--check` test

- [x] **TRD-025** Documentation (README, AGENTS.md, CHANGELOG, this TRD) [satisfies REQ-024] [depends: TRD-017] (2h)
  - Validates PRD ACs: AC-024-1, AC-024-2, AC-024-3, AC-024-4
  - Implementation AC:
    - [x] Given the README, when read, then it describes both install paths, the layout, the tool map, the hook map, every unsupported event and every partial tool
    - [x] Given AGENTS.md and the CHANGELOG, when read, then they describe the generated layout as shipped: one hook file, the vendored runtime under `ensemble/lib/`, the plugin manifest
    - [x] Given this TRD, when read, then it records the confirmed layout per feature with its URLs and the MCP formats
    - [x] Given either document, when read, then it states that nothing ran on a live surface

- [x] **TRD-025-TEST** Documentation checks [verifies TRD-025] [satisfies REQ-024] [depends: TRD-025] (1h)
  - Validates PRD ACs: AC-024-1
  - Test AC:
    - [x] Scenario: README lists every gap -- Given the manifest's unsupported and partial entries, When the README is searched, Then each event appears

- [x] **TRD-026** Additive-only changes to pre-existing files [satisfies REQ-026] [depends: TRD-023] (1h)
  - Validates PRD ACs: AC-026-1, AC-026-2, AC-026-3, AC-026-4, AC-026-5
  - Implementation AC:
    - [x] Given the root `package.json` diff, when read, then it only adds three scripts and appends the check to generate-validate
    - [x] Given both marketplace diffs, when read, then each only gains the new entry
    - [x] Given the baseline diff, when read, then it only gains 12 entries
    - [x] Given the root `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `CONTRIBUTING.md` and `QUICKSTART.md` diffs, when read, then each only gains a Copilot paragraph, list entry or command name beside the existing runtimes
    - [x] Given every other pre-existing file, when diffed, then it is unchanged; no workflow, shared validator or source YAML changes

- [x] **TRD-026-TEST** Diff review [verifies TRD-026] [satisfies REQ-026] [depends: TRD-026] (1h)
  - Validates PRD ACs: AC-026-4, AC-026-5
  - Test AC:
    - [x] Scenario: modified set is nine files -- Given `git status` on the branch, When listed, Then the modified pre-existing files are the root `package.json`, both marketplace files, the baseline and the five root documents, and everything else is new

- [x] **TRD-027** No MCP configuration [satisfies REQ-027] (1h)
  - Validates PRD ACs: AC-027-1, AC-027-2
  - Implementation AC:
    - [x] Given the generated tree, when searched, then no `mcp.json` or MCP server entry exists
    - [x] Given a future Ensemble MCP server, when added, then the MCP table above names where its configuration goes per surface

- [x] **TRD-027-TEST** No MCP file [verifies TRD-027] [satisfies REQ-027] [depends: TRD-027] (1h)
  - Validates PRD ACs: AC-027-1
  - Test AC:
    - [x] Scenario: none emitted -- Given the manifest file list, When searched, Then no path ends in `mcp.json`

## Quality Requirements

- **Security:** no secrets in generated files; the adapter passes the process environment through and adds two variables. Hook scripts run with the payload cwd, never a guessed one. The installer touches manifest paths only.
- **Determinism:** sorted iteration, LF, no timestamps, collision detection. Proven by the two-generation test and the check gate.
- **Testing:** Jest in the package; no test calls a model or a live Copilot surface. The check gate is exercised on the committed tree; the negative proof is an open scenario under TRD-003-TEST.
- **Editable behaviour:** agent, command, skill and hook sources stay the single source of truth. Tool, hook and matcher maps live as constants at the top of the generator.
- **Dependencies:** none added. The generator uses `js-yaml` and `glob` as the other generators do.
- **Reachability:** `npm run generate:copilot`, `npm run generate:copilot:check`, `npm run install:copilot`, `npx ensemble-copilot-install`.

## Acceptance Criteria Traceability

| REQ-NNN | Description | Implementation Tasks | Test Tasks |
|---|---|---|---|
| REQ-001 | One generator, shared library | TRD-001 | TRD-001-TEST |
| REQ-002 | Committed, wholesale, deterministic | TRD-002 | TRD-002-TEST |
| REQ-003 | Check mode and gate | TRD-003 | TRD-003-TEST |
| REQ-004 | Agent files | TRD-006 | TRD-006-TEST |
| REQ-005 | Tool map and notes | TRD-007 | TRD-007-TEST |
| REQ-006 | Model omitted, body limit | TRD-008 | TRD-008-TEST |
| REQ-007 | Prompt stubs | TRD-009 | TRD-009-TEST |
| REQ-008 | Hidden prompts | TRD-010 | TRD-010-TEST |
| REQ-009 | Command skill is the slash command | TRD-011 | TRD-011-TEST |
| REQ-010 | Skills byte for byte | TRD-012 | TRD-012-TEST |
| REQ-011 | Skill constraints | TRD-013 | TRD-013-TEST |
| REQ-012 | Repository instructions | TRD-014 | TRD-014-TEST |
| REQ-013 | Hook event map | TRD-015 | TRD-015-TEST |
| REQ-014 | Hook adapter | TRD-016 | TRD-016-TEST |
| REQ-015 | Unsupported events named | TRD-017 | TRD-017-TEST |
| REQ-016 | Hook commands resolve on both paths | TRD-018 | TRD-018-TEST |
| REQ-017 | Plugin-root rewriting | TRD-004 | TRD-004-TEST |
| REQ-018 | Vendoring | TRD-005 | TRD-005-TEST |
| REQ-019 | Copilot CLI plugin | TRD-019 | TRD-019-TEST |
| REQ-020 | Project installer | TRD-020 | TRD-020-TEST |
| REQ-021 | Force and link | TRD-021 | TRD-021-TEST |
| REQ-022 | Repository gates | TRD-023 | TRD-023-TEST |
| REQ-023 | Package tests | TRD-024 | TRD-024-TEST |
| REQ-024 | Documentation | TRD-025 | TRD-025-TEST |
| REQ-025 | Version and marketplace | TRD-022 | TRD-022-TEST |
| REQ-026 | Additive-only changes | TRD-026 | TRD-026-TEST |
| REQ-027 | No MCP configuration | TRD-027 | TRD-027-TEST |

Traceability check: 27 requirements covered, 0 uncovered, 0 orphaned annotations.

## Design Readiness Scorecard

| Dimension | Score | Note |
|---|---|---|
| Architecture completeness | 4.5 | Layout, maps, adapter, installer and manifests are built and described; every format cites its page |
| Task coverage | 5 | All 27 requirements map to an implementation and a test task |
| Dependency clarity | 4.5 | Acyclic; generator core first, then artifacts, hooks, install, gates |
| Estimate confidence | 3 | Estimates are retrospective; live-surface effort is unknown |
| **Overall** | **4.2 (PASS)** | Live verification is the single largest gap |

## Risk Register

| Risk | Effect | Follow-up |
|---|---|---|
| No live verification | Payload fields, manifest precedence and tool identifiers rest on documentation | Run the plugin and a project install on Copilot CLI, VS Code and the cloud agent; record findings here |
| No CI workflow runs the generator | Drift is caught only by `generate:validate` locally | Add the check to `generated-drift.yml` or a new `copilot-generate.yml` |
| Manifest precedence | The CLI may read the Claude manifest instead of the Copilot one | Both agree on name and version; confirm on a live CLI and drop one if needed |
| Prompt-file deprecation | Stubs stop working when VS Code removes the Local harness in February 2027 | Command skills already carry the slash command; stop generating stubs then |
| Instructions file merge | A forced project install replaces a project's own `copilot-instructions.md` | Add a merge or append mode, or emit an `.instructions.md` beside it |
| StopFailure gap | Lifecycle "failed" signal never fires under Copilot | Filter `errorOccurred` on error class once a live payload is seen |
| Prompt folder recursion | Hidden placement assumes VS Code does not scan `prompts/_hidden/` | Confirm in VS Code; move hidden prompts elsewhere if scanned |

## Open Questions

The PRD's five open questions stay open. All five need a live Copilot surface to close.

## Constitution Gate

Constitution compliance: passed (`docs/standards/constitution.md`, Non-Negotiable Rules 1-9).

## Changelog

| Version | Date | Changes |
|---|---|---|
| 1.0.0 | 2026-11-25 | Initial TRD written against the implemented branch, 27 tasks with paired tests, all done |
| 1.0.1 | 2026-11-25 | First live Copilot CLI run (free plan): shipped skills drop `disable-model-invocation` and state `$ARGUMENTS` once at the top; research table updated |

## Evidence

- Architecture, layout constants, tool map, hook map, matcher map: `scripts/generate-copilot/index.js:53-180`
- Output collector and check mode: `scripts/generate-copilot/index.js:232-299`, `scripts/generate-copilot/index.js:905-942`
- Plugin-root rewriting: `scripts/generate-copilot/index.js:347-374`
- Skills: `scripts/generate-copilot/index.js:380-455`
- Prompts: `scripts/generate-copilot/index.js:465-519`
- Agents: `scripts/generate-copilot/index.js:531-609`
- Hooks and adapter commands: `scripts/generate-copilot/index.js:617-720`
- Vendoring: `scripts/generate-copilot/index.js:727-781`
- Instructions, plugin manifest, install manifest: `scripts/generate-copilot/index.js:787-902`
- Adapter: `scripts/generate-copilot/hook-adapter.js:41-64`, `scripts/generate-copilot/hook-adapter.js:94-163`
- Installer: `packages/copilot/bin/install.js`, `scripts/install-copilot-project.js`
- Counts, partial hooks, unsupported hook, rewritten skills, vendored files: `packages/copilot/.github/ensemble/manifest.json`
- Generated hook file: `packages/copilot/.github/hooks/ensemble.json`
- Copilot plugin manifest: `packages/copilot/.github/plugin/plugin.json`
- Largest agent body: `packages/copilot/.github/agents/ensemble-orchestrator.agent.md` (19,712 bytes on disk, 19,427 characters after the frontmatter)
- Instructions file length: `packages/copilot/.github/copilot-instructions.md` (67 lines)
- Tests: `packages/copilot/tests/package-structure.test.js`, `packages/copilot/tests/generator.test.js`, `packages/copilot/tests/hook-adapter.test.js`, `packages/copilot/tests/installer.test.js`
- Root scripts: `package.json:27-35`
- Marketplace entries: `marketplace.json:489-506`, `.claude-plugin/marketplace.json:489-506`
- Baseline entries: `scripts/prompt-budget-baseline.json:6-17`
- Lint ignore for vendored trees: `eslint.config.mjs:47-76`
- CHANGELOG wording: `packages/copilot/CHANGELOG.md:17-19` (corrected in this release)
- Modified pre-existing files: `git status --short` on branch `feat/copilot-runtime` (`package.json`, `marketplace.json`, `.claude-plugin/marketplace.json`, `scripts/prompt-budget-baseline.json`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `QUICKSTART.md`)
- Pi predates the shared generator library: `git log --diff-filter=A` dates `packages/pi/package.json` 2026-03-29 and `scripts/lib/mirror-packages.js` 2026-11-11
- README gaps: `packages/copilot/README.md:106-139`
- Documentation URLs: the Copilot target research sections of this document (custom agents, agent skills, prompt files, repository instructions, hooks, MCP configuration, CLI plugins, tool identifiers)
