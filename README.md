# Brain & Muscle

Brain & Muscle is a local-first `bm` CLI for Codex CLI, Claude Code, and Antigravity (AGY). It uses recoverable context handling, explicit provider state, shared JSON settings, and local execution guardrails.

## Install

The package is not published to npm yet. Install from the repository and verify a local package tarball:

```sh
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle
cd Brain-Muscle
npm install
npm pack
npm exec --package ./brain-muscle-cli-0.2.5.tgz -- bm --help
```

First-run setup is deliberately preview-first:

```sh
bm setup          # discover Codex and Claude; show the planned changes
bm setup --apply  # create only missing B&M Skill files
bm doctor         # inspect installation and authentication hints
```

`bm setup --apply` never bypasses provider authentication or host trust. Removal is explicit and only deletes a Skill whose contents still exactly match the B&M-managed source:

```sh
bm setup --remove
```

## Claude Code

Install the plugin through the repository marketplace:

```sh
claude plugin marketplace add Dont-Do-it-Now/Brain-Muscle
claude plugin install brain-muscle@brain-muscle --scope user
```

Use Claude through the session wrapper so the package plugin is available for that run:

```sh
bm setup
bm setup --apply
bm run claude
```

Unless you provide `--plugin-dir` yourself, `bm run claude` supplies B&M's own plugin directory. Validate the plugin manifest without making a model call:

```sh
claude plugin validate .
```

The Claude `PostToolUse` hook can prepare a recoverable output replacement. Actual hook execution still depends on Claude's project trust and host acceptance.

## Codex CLI

Codex uses the project/plugin hook boundary and requires its own trust review:

```sh
bm setup
bm setup --apply
bm run codex
```

Codex hooks use the current `SessionStart`/`SessionEnd`/`UserPromptSubmit`/`PreToolUse`/`PostToolUse`/`Stop` schema and require review in `/hooks`. They record session and tool state; Codex `PostToolUse` currently does not support replacing the original tool result, so B&M remains record-only there.

## Antigravity (AGY)

Install the plugin from the latest `master` branch on GitHub. This uses AGY's remote plugin installer, not the current local checkout:

```sh
agy plugin install https://github.com/Dont-Do-it-Now/Brain-Muscle.git
agy plugin enable brain-muscle
agy plugin list --json
```

The `/bm:orchestrate`, `/bm:status`, `/bm:config`, `/bm:goal` commands (`bm-orchestrate`, `bm-status`, `bm-config`, `bm-goal` skills in Codex and AGY) are installed separately with `bm setup --apply`. The plugin provides the `brain-muscle-acceleration` MCP server, and the `brain-muscle-snapshot` SessionStart hook. To update to the latest remote branch, reinstall the plugin:

```sh
agy plugin uninstall brain-muscle
agy plugin install https://github.com/Dont-Do-it-Now/Brain-Muscle.git
```

Validate or remove the plugin with:

```sh
agy plugin validate https://github.com/Dont-Do-it-Now/Brain-Muscle.git --strict
agy plugin uninstall brain-muscle
```

AGY's CLI capability and actual model/tool selection remain `unknown` until the host exposes authoritative evidence. Check the observed provider state and metrics with `bm acceleration status`.

## Configuration

The TUI, `bm config`, and the installed agent Skill use the same JSON schema. Configuration is resolved in this order:

```text
defaults → global → project → provider → session → task
```

Project data is stored in `.bm/`. Global settings use the operating system's user configuration directory. Writes are atomic.

In an interactive terminal, `bm tui` supports Tab/arrow navigation, Enter to edit or cycle a value, `/` to search settings, and Esc to cancel. Non-TTY use keeps the prompt-based compatibility path.

### Read the effective configuration

```sh
bm config get
```

This prints the merged configuration currently in effect, including the selected optimization mode, context policy, handoff policy, resume policy, and guardrails.

### Set optimization intensity

```sh
bm config set mode 4
```

`mode` is an optimization policy from 1 to 5. It is not a guessed model name and does not silently replace the provider's current model. Without a verified session event, model and Effort remain `unknown`.

### Set a global default

```sh
bm config set --global mode 3
```

This changes the user-wide default. A project or narrower scope can override it without modifying the global file.

### Set a provider-specific policy

```sh
bm config set --provider codex mode 2
```

Provider overrides apply only when the matching provider context is active. Session and task scopes are also available:

```sh
bm config set --session SESSION_ID mode 3
bm config set --task TASK_ID resume.enabled true
```

### Resume policy

```sh
bm resume on
bm resume off
bm resume status
```

Resume is OFF by default and task-scoped. `bm resume on` changes policy; it does not resurrect a closed session or submit a new model call without a verified host path. `bm resume status` shows active local tasks and whether automatic submission is enabled.

### Provider and routing state

```sh
bm doctor
bm status
bm route
```

Installed, authenticated, connected, and runnable are reported separately. An authentication file is only an authentication hint; it is not proof that a current session is connected or runnable.

### Context routing and compression

Brain & Muscle exposes local tool routing through stdio MCP. `ctx_execute` runs commands from an allowlist. Use it only with trusted commands and arguments since tools such as Node and npm can execute scripts with the current user's permissions. Output compression follows `context.enabled` and `context.compression`. When compression meets the configured minimum savings after including the recovery notice, BM stores the original and returns a recovery reference. `ctx_index`, `ctx_search`, and `ctx_stats` expose the searchable context and compression metrics.

```sh
bm gain              # tool output kept out of the context, last 30 days (by CLI, tool, filter, day)
bm gain --days 7 --json
bm acceleration status
```

`bm gain` compares output sizes only. It is not a billing figure, does not subtract what the host would have cut by itself, and warns when one large run dominates the total.

This command reports provider capability, observed routing metrics, provider-visible replacements, and estimated savings. Host discovery and model tool selection remain separate acceptance checks; unsupported provider boundaries are not counted as savings.

#### Claude Code hook behavior

- `context.compression.filters.search` (default `true`): groups `grep`/`rg`/`findstr`/`Select-String` and Grep tool output by file.
- `lint` (`eslint`/`biome`/`ruff`/`flake8`/`oxlint`) and `typecheck` (`tsc`/`mypy`/`pyright`) filters strip progress/metadata noise while preserving errors, warnings, diagnostics, and summaries.
- `context.dedupeReads` (default `true`): blocks a repeated Read of an unchanged range once; the next identical Read passes.
- A blocked large code or Markdown file comes with a short symbol outline (comments excluded).
- Recovery files under `.bm/recovery/` are written atomically; orphaned `.tmp` files older than 1 hour are automatically reclaimed during cleanup.
- Hook events are spooled atomically to `.bm/spool/` using claim-then-commit semantics so failed DB writes do not drop records.

Ideas (reimplemented, no code copied) come from read-once, token-optimizer, aider, and [RTK](https://github.com/rtk-ai/rtk).

## Context recovery

Explicit stdin compression keeps the original when the result is smaller:

```sh
some-command | bm compress
bm recover sha256:<hash>
```

Original bytes are stored in `.bm/recovery/` and verified with SHA-256. They are never deleted automatically unless you opt in with `contextOptimization.storage.recoveryRetentionDays` (default `0`, keep forever). `bm context stats` shows their size. Code blocks, commands, errors, stack traces, and diff-like lines are preserved. If compression is not smaller, input passes through unchanged.

### SQLite context pipeline

Context sources and checkpoints are stored per project in `.bm/context/context.sqlite`. The feature uses FTS5 and performs incremental retention cleanup when a session starts or ends; resumable, handoff-pending, quota-waiting, and pinned sessions are protected. An `ACTIVE` session that has not been used for `retentionDays` is treated as abandoned and removed, and statistics older than `statsRetentionDays` (30) are dropped. When the database exceeds `maxDbMiB`, the least recently used sources go first, only as many as needed.

The Claude hook does not open SQLite on every tool call. It leaves small records in `.bm/spool/`, and the next command, MCP call, or session end moves them into the database.

```sh
bm context session start --provider codex
some-command | bm context index SESSION_ID --kind tool-output --label build-log
bm context search "error code" --session SESSION_ID
bm context benchmark record sample --mode baseline --provider codex --source provider --provider-visible true --input 12000 --output 500
bm context benchmark record sample --mode bm --provider codex --source provider --provider-visible true --input 8400 --output 500
bm context benchmark report sample --task "same task comparison"
bm context trigram status
bm context trigram rebuild   # backfill existing chunks into the optional trigram index
bm context stats
bm context gc
bm context doctor
```

By default, substring fallback scans `chunks` when FTS5 prefix search returns no hits. To accelerate substring search for queries of 3+ characters on large databases, opt in to the FTS5 trigram index:

```sh
bm config set contextOptimization.storage.trigramIndex true
bm context trigram rebuild
```

Queries shorter than 3 characters continue to fall back to the full chunk scan. `bm context doctor` reports whether the trigram table is present.

Provider-visible savings require an accepted replacement or an MCP route that the host actually used. Hook-only records, local estimates, and unsupported Codex/AGY replacement paths are reported separately.

## Continuous Goal Mode

Brain & Muscle supports local, file-based tracking for iterative autonomous improvement cycles without adding a background daemon or GUI. Use `/bm:goal` in Claude Code, `bm-goal` in Codex/AGY, or the `bm goal` CLI directly:

```sh
bm goal init --goal "Improve reliability and compression"  # creates .improvement/STATE.json (preserves existing)
bm goal status                                             # shows cycle state, research schedule, and circuit breaker
bm goal record --progress true --note "Cycle completed"
bm goal record --progress false --note "No actionable items"
```

After `continuousGoal.circuitBreakerMaxNoProgress` (default `2`) consecutive cycles without progress, status automatically transitions to `needs_user` to prevent wasted token usage. Configure it under `continuousGoal` in `config.json`:

- `continuousGoal.enabled` (default `false`)
- `continuousGoal.stateDir` (default `".improvement"`)
- `continuousGoal.maxCyclesPerRun` (default `3`): max consecutive automatic re-entries without recorded progress; `--progress true` resets it, so it is not a cap on total cycles
- `continuousGoal.externalResearchCycle` (`"every_cycle"` | `"every_3_cycles"` | `"every_5_cycles"` | `"when_exhausted"`, default `"when_exhausted"`)
- `continuousGoal.circuitBreakerMaxNoProgress` (default `2`)

## Handoff contracts

Handoff is a local contract first. Check the target before preparing one:

```sh
bm handoff check --to claude
bm handoff create --to claude \
  --goal "Review the storage boundary" \
  --file src/config.mjs \
  --acceptance "Report path and permission risks"
```

Contracts contain the goal, related files, constraints, and acceptance criteria. Cross-provider execution requires explicit consent and is not started automatically.

## Orchestrator

The orchestrator keeps the existing Single mode and adds an explicit Planner/Executor run:

```sh
bm orchestrate create --goal "Task goal" --brain codex   # brain and muscle must use the same CLI
bm orchestrate list
bm orchestrate status <run-id>
bm orchestrate retry <run-id>   # after reset time and backoff have elapsed
bm orchestrate execute <run-id>
```

Role models come from `orchestrator.hosts.<cli>.brain|muscle`. When a run stops on quota it continues from the step that stopped instead of planning again.

- `resume.max_retries` (default `3`): how many times a live run resumes by itself. After that it stays `WAITING_QUOTA`.
- `retry.enabled` (default `false`): retries transient connection errors, only in the read-only planning and review steps.
- `orchestrator.fallback` (default off): continues with the next candidate model after confirmed quota exhaustion. A candidate from another CLI is used only when `handoff.cross_provider` is `true`.

```sh
bm config set orchestrator.fallback '{"enabled":true,"brain":[],"muscle":[{"model":"haiku"}]}'
```

Execution is provider-aware and uses the verified CLI flags available in the local probe. The planner is read-only, the executor uses the configured write policy, and review is optional. A quota retry job is scheduled only when the provider supplies a reset timestamp; with `resume.enabled=true`, a live orchestrator waits for reset plus the configured grace and resumes the same run, while `bm orchestrate retry` remains the explicit path when resume is off. `agy` is detected as unsupported when its CLI is absent; it is never guessed or silently substituted. Model lists and quota exhaustion remain unknown until the provider exposes authoritative evidence.

## Benchmark

```sh
node benchmarks/bench.mjs --n 30 <package-path> [other-package-path]
```

With two paths it alternates samples between them and prints P50/P95/P99/max. It never calls a model. Results are in [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

## Support boundaries

Implemented locally:

- `bm` CLI, `.bm/` state, atomic JSON configuration, TUI/Skill schema parity
- explicit Orchestrator Planner/Executor path, same-CLI fallback, and quota resume (mock-verified; real quota exhaustion not observed)
- provider discovery and conservative state reporting
- recoverable context compression and SHA-256 restoration
- Claude `PostToolUse` response generation
- task attempts, parallel-task, and runtime guardrails
- setup preview, create-only Skill installation, and safe removal

Not claimed as complete:

- real provider session connection, model/Effort application, or paid model-call smoke
- Codex tool-output replacement (the current Codex hook contract supports feedback, not result replacement)
- automatic reuse of an existing live session across providers (new Orchestrator sessions are separate)
- automatic quota-reset resume while a live orchestrator is running; BM does not guarantee execution while the process is stopped or when reset is unknown
- unverified provider fallback or silent account switching
- public npm `@latest` installation
- macOS/Linux runtime evidence until the CI matrix runs there

See [`capability-matrix.md`](capability-matrix.md) and [`docs/11_CAVEMAN_REUSE_MATRIX.md`](docs/11_CAVEMAN_REUSE_MATRIX.md) in a source checkout for the detailed evidence boundary.

## License

Apache-2.0. See [`NOTICE`](NOTICE) for attribution and third-party notices.
