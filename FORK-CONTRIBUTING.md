# Working on ensemble from the ProgenyHealth450 fork

This guide covers **only what is specific to this fork and to Windows**. Upstream's own
`CONTRIBUTING.md`, `CLAUDE.md` and `AGENTS.md` (on `main`) cover how ensemble itself is built.
Where the two disagree on branches or PR targets, this file is current and upstream's
`CONTRIBUTING.md` is stale. It still says `develop` and `rebase upstream/main`.

Only installing the plugins? Read [TEAM-SETUP.md](TEAM-SETUP.md) instead. Nothing here is needed
for that.

## Setup: make Claude Code read this file

Claude Code does not load this file from the `automation` branch. Copy it into your clone as
`CLAUDE.local.md`, which upstream already gitignores, so every session in the clone loads it:

```bash
git clone https://github.com/ProgenyHealth450/ensemble.git
cd ensemble
git remote add upstream https://github.com/Sunstone-Partners/ensemble.git
git checkout main
git show origin/automation:FORK-CONTRIBUTING.md > CLAUDE.local.md
git update-index --skip-worktree .beads/issues.jsonl   # see "Beads" below
npm ci --legacy-peer-deps
```

Re-run the `git show` line after this file changes. Each new git worktree needs its own copy,
because `CLAUDE.local.md` is untracked and a worktree does not inherit it.

**Node:** use Node 22 (`>=22.22.2`) or Node 24 (`>=24.15.0`). The repo sets `engine-strict`, so
Node 25 fails `npm ci`. If you are stuck on 25, add `--engine-strict=false` to `npm ci` and never
commit that flag anywhere.

## The refs, and which one you work from

| Ref | What it is | Rule |
|---|---|---|
| `automation` | Default branch. Holds only the sync workflow, `README.md`, `TEAM-SETUP.md` and this file. It shares no history with upstream. | Not code. Not out of date. |
| `main` | Byte-for-byte mirror of `Sunstone-Partners/ensemble` `main`, fast-forwarded nightly. | **Never commit to it.** |
| `stable` | What the plugin marketplace installs. Moves to `main` once a commit passes the Windows gate. | Never commit to it. |
| `dev` | Rebuilt nightly as `main` plus the maintainer's open upstream PRs. | Never commit to it. The next rebuild discards it. |

The fork is not out of date when GitHub shows `automation` as thousands of commits behind
upstream. Compare `main` or `stable` instead. Full reasoning for this layout is in `README.md`
on this branch.

**Never click "Sync fork"** on GitHub. It targets the default branch, which is `automation`, and
would overwrite the sync workflow with upstream's code. The branch is protected, so the click now
fails, but don't try.

Nothing gets merged into the fork. All real changes go to `Sunstone-Partners/ensemble` by pull
request.

## Making a change

1. **Branch from upstream's `dev`, not `main`.** Every upstream PR targets `dev`. Upstream `main`
   only receives the `dev`→`main` release PR, and `dev` usually runs well ahead of it (117 commits
   ahead on 2026-11-25). Code you read on `main` may already have changed on `dev`, so read it
   there:

   ```bash
   git fetch upstream dev
   git worktree add -b fix/<short-name> ../ensemble.<short-name> upstream/dev
   cp CLAUDE.local.md ../ensemble.<short-name>/
   cd ../ensemble.<short-name> && npm ci --legacy-peer-deps
   ```

   Put worktrees beside the main checkout (`<repo>.<purpose>`) or under `.claude/worktrees/`,
   never under `/tmp` or `%TEMP%`.

2. **Edit sources, not generated files.** Edit `packages/*/agents/*.yaml`,
   `packages/*/commands/*.yaml` and `SKILL.md` files. A `.md` that says `DO NOT EDIT` is generated,
   and so is everything under `packages/pi`, `packages/codex` and `packages/opencode`.

3. **Regenerate and commit the output.** CI fails if generated files drift from their sources:

   ```bash
   npm run generate && npm run generate:pi && npm run generate:codex && npm run validate
   ```

   `generate:pi` bumps Pi's own patch version. That is expected, so commit it.

   On Windows, `npm run generate` may rewrite a handful of dispatcher outputs with `\` in paths.
   Confirm those files differ from `HEAD` **only** by backslashes, then `git checkout --` just
   those files.

4. **Watch the prompt word budget.** `npm run validate` fails when a command or skill grows past its
   entry in `scripts/prompt-budget-baseline.json`. Make room by trimming, not by raising the
   baseline. Several commands sit right at their limit, so adding a sentence means cutting one.

5. **New tests go in new files.** Parallel PRs that all append to one shared test file (for example
   `trd-cli.test.js`) conflict at end-of-file.

6. **Don't bump plugin versions.** Upstream's release PR does that. The exception is Pi's
   self-bump in step 3.

7. **Stage explicit paths.** Never `git add -A` or `git add .`, because a working checkout collects
   untracked strays.

8. **Chain branch operations with `&&`, never `;`.** If a failed `git checkout -b` is followed by
   `;`, the next `git merge` runs on whatever branch you were left on.

### Adding things that need registering

- **New agent:** add it to its package's `plugin.json` `agents` array and to `packages/full`'s.
  An `agents` array replaces auto-discovery, so an unlisted agent file never loads. Pi auto-discovers
  everything and hides the gap, so don't use Pi as evidence that an agent is registered.
- **New `packages/development/lib/*.js`:** it needs a symlink in `packages/full/lib/`
  (`MSYS=winsymlinks:nativestrict ln -s ../../development/lib/x.js x.js` in Git Bash; it stages as
  mode `120000`, and `validate` enforces it). It also changes the closure count asserted in
  `packages/pi/tests/lib-bundler.test.ts`.
- **Path handling in `scripts/`:** normalize with `p.split(path.sep).join('/')`, never
  `.replace(/\\/g, '/')`. Add a regression test under `scripts/tests/`. Maintainers run Linux, so
  this class of bug passes CI and breaks only Windows. It has shipped at least three times.

## Testing on Windows

Upstream CI runs on Linux. Several suites fail **only on Windows** at baseline (glob and
path-separator assertions, symlinks under `packages/full/` checked out as text files, process-tree
tests). So a local failure is never, on its own, evidence that you broke something:

1. **Before** editing, run the package's tests and save the names of the failing tests.
2. After editing, run them again in the **same tree**.
3. Only failing tests that are **new by name** are yours.

A fresh worktree with no local build state reports more failures than an established checkout, so
take the baseline in the tree you are working in. Don't trust failure counts written down earlier,
including in this file. Measure.

If your shell exports `ENSEMBLE_PR_BACKEND`, unset it for test runs (`env -u ENSEMBLE_PR_BACKEND npm test`),
because some tests read it.

`npm run ci:local` clones `HEAD` into a temporary directory and runs the CI steps. The PR template
asks for it. It does not need `act`. Native runs on Windows inherit the same baseline failures,
so a clean Linux run (Docker or WSL with Node 22 and 24) is the better signal when you can get one.

## Opening the PR

**If you have write access to `Sunstone-Partners/ensemble`**, push the branch there and open the
PR against `dev`:

```bash
git push -u upstream fix/<short-name>
gh pr create --repo Sunstone-Partners/ensemble --base dev
```

This is the preferred route. A PR whose branch lives upstream gets the full hosted CI including
review jobs that need secrets, and maintainers can push fixes onto it.

**Otherwise**, push to this fork and open a cross-fork PR, still against upstream `dev`:

```bash
git push -u origin fix/<short-name>
gh pr create --repo Sunstone-Partners/ensemble --base dev --head ProgenyHealth450:fix/<short-name>
```

Pushing to the fork needs **Write** as a collaborator. Being an org member is not enough, so ask an
org owner. Two limits apply to fork PRs. Workflows that need secrets do not run on them. Upstream
maintainers also **cannot push to a branch in an organization's fork**, even with "allow edits by
maintainers" ticked. They will ask you to apply their fixes, or they will replay your PR on a branch
of their own.

Fill in every section of the PR template. Unfilled sections count as missing. In particular:

- the hand-written diff size (about 400 lines, excluding generated files, or justify the overage)
- **Testing**, **Risk** and how to revert
- `Directed by: @<your-login>` on its own line when an agent wrote the change

**Before any later push to a PR branch**, run `git fetch upstream <branch>` and check
`git log` for commits you didn't write. Maintainers push fixes directly onto PR branches. Never
force-push over them. If a force push is truly needed, use
`--force-with-lease=<branch>:<expected-sha>`. Any new push changes the head commit, so approvals
given on the old head no longer apply.

Automated `reviewdog` markdownlint comments on **generated** `commands/**/*.md` files are advisory
(`fail_level: none`). Never apply their suggestions, because hand-editing generated output fails
the drift check.

## Beads

Upstream tracks `.beads/issues.jsonl`, but your local beads are not Sunstone's issue database.
`git update-index --skip-worktree .beads/issues.jsonl` (in Setup) lets `br` write the file freely
while `git status` stays clean and it never lands in a PR. This is per-clone index state, so every
fresh clone needs the command again. Undo it with `--no-skip-worktree`.

Two consequences:

- **Fast-forwarding local `main` can fail** when upstream changed that file. Back up `.beads/`,
  run `git update-index --no-skip-worktree .beads/issues.jsonl`, `git checkout -- .beads/issues.jsonl`,
  `git merge --ff-only origin/main`, then restore your copy and set `--skip-worktree` again. Branching
  worktrees off `upstream/dev` instead of switching branches in place avoids this entirely.
- **In a worktree, `br` silently builds a separate database** from the tracked upstream file, so your
  beads disappear. Point it at the main checkout's database from every worktree:
  `br --db <main-checkout>/.beads/beads.db <command>`. The environment variables `BEADS_DB` and `BR_DB`
  are not honoured.

## Keeping your clone current

The nightly workflow moves `main` and `stable` **on GitHub only**. Your local branches stay where
they were until you move them:

```bash
git fetch origin && git merge --ff-only origin/main
```

A pull updates tracked files only. Afterwards:

- **Lockfile moved?** Run `npm ci --legacy-peer-deps`. Skipping it shows up as test failures that
  look unrelated to the pull.
- **Plugins:** the marketplace install tracks `stable` and doesn't change when your clone does. See
  TEAM-SETUP.md's Update section.

`fetch.prune` deletes ad-hoc remote-tracking refs. To peek at upstream without a named remote, use
`git fetch https://github.com/Sunstone-Partners/ensemble main` and read `FETCH_HEAD`.

## Trying out unmerged work

The marketplace installs `stable`, which contains only merged upstream work. The `dev` ref adds
open PRs, but **only those authored by the fork's maintainer**, so your own PR won't appear there.
To try your own branch, load the plugin from your working tree for one session:
`claude --plugin-dir <worktree>/packages/<plugin>` (repeatable). Plugin changes only take effect in a
**new** Claude Code session.
