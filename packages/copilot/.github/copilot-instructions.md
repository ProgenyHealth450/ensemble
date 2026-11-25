# Ensemble for GitHub Copilot

This repository carries Ensemble: 24 custom agents, 32 commands and 122 Agent Skills, generated from the Ensemble sources by `scripts/generate-copilot/index.js`.

## What Copilot should know

- Custom agents live in `.github/agents/`; pick one when the task clearly matches its description.
- An Ensemble command is a skill named `ensemble-<name>` in `.github/skills/`, invoked as `/ensemble-<name>` (for example `/ensemble-create-prd`) in VS Code and Copilot CLI. VS Code also has the same commands as prompt files in `.github/prompts/`.
- Other skills in `.github/skills/<name>/SKILL.md` load by description. Framework and test skills (`react`, `dotnet`, `jest`, ...) apply before framework-specific implementation.
- Runtime helpers the skills shell out to are vendored under `.github/ensemble/lib/<package>/`; a skill names the exact script to run. `.github/` paths are relative to this repository, or to the plugin directory when Ensemble is installed as a Copilot plugin.
- `.github/hooks/ensemble.json` runs the Ensemble guard, lifecycle and telemetry hooks through `.github/ensemble/hook-adapter.js`.

## Recommended workflow

1. Read the nearest instructions files that apply to the files you touch.
2. Pick a specialized agent when the task clearly matches one.
3. Load the relevant framework or test skill before editing implementation code.
4. Prefer small, verifiable changes and run focused tests after edits.
5. Summarize changed files, the validation you ran and any remaining risks.

## Agent routing

- Product and spec work: `product-management-orchestrator`, `documentation-specialist`
- Application code: `backend-developer`, `frontend-developer`, `tech-lead-orchestrator`
- Quality: `code-reviewer`, `deep-debugger`, `test-runner`, `playwright-tester`
- Infrastructure and release: `infrastructure-developer`, `build-orchestrator`, `deployment-orchestrator`

## Commands

- `/ensemble-assess`: Dispatch to a repository, team, config, or report assessment by keyword; repo --only <dimension> runs a single dimension
- `/ensemble-fold-prompt`: Optimize CLAUDE.md for token efficiency, standards discovery, and progressive context loading
- `/ensemble-reinstall-plugins`: Force-refresh installed plugins by uninstalling and reinstalling them, picking up marketplace content that version-gated updates miss
- `/ensemble-sessionlog`: Save a structured session transcript to SessionLogs with key decisions, commands, and resolutions
- `/ensemble-standards`: Dispatch to a coding-standards subcommand by keyword (discover, inject, fold)
- `/ensemble-analyze-complexity`: Score work complexity and choose an adaptive Ensemble planning route
- `/ensemble-analyze-requirements`: Pre-implementation cross-artifact consistency sweep — checks PRD<->TRD alignment before coding begins
- `/ensemble-beads-build`: Drive an existing bead hierarchy to completion through the full builder, code-review, and close pipeline
- `/ensemble-configure-team`: Analyze TRD complexity and auto-configure team roles, agent assignments, and marketplace plugins
- `/ensemble-create-trd`: Create Technical Requirements Document from PRD with architecture design and adversarial review; --parser-tables emits Foreman parser-compatible tables instead
- `/ensemble-feature`: Dispatch to the feature-lifecycle workflow by keyword (new, resume, status, abandon)
- `/ensemble-fix-issue`: Lightweight workflow for bug fixes and small issues
- `/ensemble-implement-bead`: Implement one bead by ID on a feature branch using the same branching and commit policy as beads-build and implement-trd-tasks, opening its change request through the configured host adapter
- `/ensemble-implement-trd-tasks`: Implement TRD with beads project management — persistent bead hierarchy, dependency-aware execution via toolchain-cli tracker/work-graph capabilities, and cross-session resumability
- `/ensemble-issue`: Dispatch to an issue-management subcommand by keyword
- `/ensemble-list-issue`: List open Beads issues for triage via the toolchain-cli tracker abstraction (tracker.list / work-graph.plan)
- `/ensemble-new-feature`: Resumable, checkpointed workflow from an idea through PRD, TRD, bead planning, and approved implementation, with an optional PR.
- `/ensemble-onboard`: Onboard onto an existing (brownfield) codebase - architecture overview, exact build/test/lint commands, hotspots, optional debt backlog
- `/ensemble-refine-trd`: Refine and enhance existing TRD with stakeholder feedback and additional detail
- `/ensemble-requirement-status`: On-demand requirement satisfaction report — TRD checkbox rollups plus bead status and req-verified tokens
- `/ensemble-retro`: Post-release retrospective - estimate accuracy, PRD success-metric status, incidents, and proposed follow-ups
- `/ensemble-trd-dependency-graph`: Build a dependency graph across TRDs and report likely-duplicate work (overlapping target files)
- `/ensemble-trd`: Dispatch to a TRD-authoring, analysis, or implementation subcommand by keyword
- `/ensemble-validate-requirements`: Pre-implementation traceability gate — validates REQ-NNN coverage and TEST task pairing between PRD and TRD
- `/ensemble-verify-requirements`: Post-implementation REQ->AC->code traceability verifier - chains PRD requirements through TRD tasks to code and tests and writes a proof report
- `/ensemble-author-playwright-tests`: Interactive, post-implementation Playwright test-authoring session grounded in shipped code and PRD acceptance criteria
- `/ensemble-pr-merge`: Drive an open PR to green and merged by dispatching one subagent per failing CI check and unresolved review thread, routed through the correct orchestrator
- `/ensemble-release`: Automated release workflow orchestration with quality gates, smoke test integration, and deployment coordination. Supports standard, hotfix, and rollback release types.
- `/ensemble-create-prd`: Create comprehensive Product Requirements Document with structured elicitation and adversarial review, or from a meeting summary with --from-meeting
- `/ensemble-prd`: Dispatch to a PRD-authoring or PRD-refinement subcommand by keyword
- `/ensemble-refine-prd`: Refine and enhance existing PRD with stakeholder feedback and additional detail, or from a meeting summary with --from-meeting
- `/ensemble-reqnroll`: Dispatch to a PRD-to-Reqnroll acceptance-test subcommand by keyword (features, feature-drift, bindings, binding-drift, tdd)

## Beads

- Start with `bv --robot-triage` or `br ready` when working from the issue queue.
- Claim with `br update <id> --status in_progress` and close with `br close <id>` when done.
- Run `br sync --flush-only` before ending a work session that changed bead state.
