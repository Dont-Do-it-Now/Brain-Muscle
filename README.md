# Brain & Muscle

**Stop paying for tool output your model never needed.** Brain & Muscle (`bm`) trims noisy test runs, diffs, searches, and logs before they fill the context window, and keeps every original on your disk. It works with Claude Code, Antigravity (AGY), and Codex CLI.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/session-dark.svg">
  <img src="docs/assets/session-light.svg" alt="Claude Code session with and without BM: input tokens down 27.5%, cost down 49.5%, 8 of 8 correct answers on both sides" width="880">
</picture>

## What you get

- **Smaller context.** Seven typical command outputs shrank by 83.6% in total, and all 5 planted error lines survived.
- **Nothing lost.** Each replaced output is stored locally and restored with a SHA-256 check through `bm recover`.
- **[Goal mode](#goal-mode-keep-improving-without-being-asked).** Set a goal once and BM starts each next cycle by itself, until progress stops or you pause it.
- **[Orchestrate](#orchestrate-build-fast-review-with-the-full-picture).** In AGY, 41% less time and 77% less quota than Gemini Carbon alone on two coding tasks, with the same checks passed.
- **[Swarm](#swarm-several-muscles-at-once).** A separate command for large work: two to five models build different files at the same time.
- **Local and light.** No background daemon and no telemetry. The MCP process used about 25 MB of memory and 0.04% of one CPU core when idle.

## Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/output-dark.svg">
  <img src="docs/assets/output-light.svg" alt="Tool output size before and after BM for seven kinds of command output, 83.6% smaller in total" width="880">
</picture>

| Claude Code session, median of 8 per side | Without BM | With BM | Change |
|---|---:|---:|---:|
| Input tokens, including cached | 163,645 | 118,563 | **−27.5%** |
| Cost reported by the CLI | $0.0097 | $0.0049 | **−49.5%** |
| Output tokens | 537 | 616 | +14.7% |
| Wall time | 5.7 s | 6.4 s | +13.0% |
| Correct answers | 8/8 | 8/8 | same |

| Local speed and stability | Measured |
|---|---:|
| Search 1,900 files for one pattern (P50) | 116 ms |
| Hook run on a large output (P50) | about 60 ms |
| Errors in 5,000 consecutive MCP tool calls | 0 |

**How to read these numbers.** The session test uses Haiku 5.5 and three commands that each print 320 to 400 lines, which is where BM helps most. Sessions with short outputs save little or nothing, and each hook call adds a short delay. Codex does not let plugins replace tool output, so these savings apply to Claude Code and AGY only, and the session comparison was run only in Claude Code.

Measure it yourself:

```sh
node benchmarks/savings.mjs               # output sizes, no model calls
node benchmarks/claude-session.mjs        # real Claude Code sessions, uses your quota
node benchmarks/orchestrate-compare.mjs   # orchestrate vs single models, uses a lot of quota
bm gain                                   # savings from your own work
```

Test conditions and earlier results are in [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

## Goal mode: keep improving without being asked

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/goal-dark.svg">
  <img src="docs/assets/goal-light.svg" alt="Goal mode loop: find, change, record, then start the next cycle automatically; stop and ask after two cycles without progress" width="880">
</picture>

Agents tend to finish one round and ask "shall I continue?" Goal mode answers for you. State is saved in `.improvement/STATE.json`, so you can see what was done and pick it up later.

```text
/bm:goal Improve reliability and test coverage     # Claude Code
/bm-goal Improve reliability and test coverage     # AGY; choose the bm-goal skill in Codex
```

| Longest consecutive test run | Cycles |
|---|---:|
| Claude Code | 11 |
| Codex | 11 |
| AGY | 20 |

- **Knows when to stop.** Five cycles in a row without progress end the loop and hand control back to you by default (`continuousGoal.circuitBreakerMaxNoProgress`, configurable). `bm goal pause` stops it at any time.
- **No premature self-stop.** When `pending_items` is empty, BM prompts the agent to discover new work (research, reliability, tests, refactors) instead of quitting early.
- **Stays in its lane.** Only the session that started the goal continues. Other sessions in the same project end normally.
- **Gets past AGY's turn limit.** AGY allows 10 automatic continuations per turn, so BM opens a new turn before reaching it.
- **Not blocked by servers or hung commands.** In AGY, unfinished background tasks no longer end the goal.

These runs used small test cycles to check continuation. They do not measure how much the code improved. Every cycle uses your quota. See [settings](#continuous-goal-mode).

## Orchestrate: build fast, review with the full picture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/orchestrate-result-dark.svg">
  <img src="docs/assets/orchestrate-result-light.svg" alt="In AGY, BM orchestrate took 234 seconds against 395 for Gemini Carbon alone, and used 7 points of five-hour quota against 31" width="880">
</picture>

A fast model writes the code. BM then packs your goal, the diff, and the test result, and a second model reviews that pack for anything the tests missed.

| AGY, two coding tasks, three runs each | Gemini Carbon alone | BM orchestrate | Change |
|---|---:|---:|---:|
| Time, sum of task medians | 395 s | 234 s | **−41%** |
| 5-hour Gemini quota, all six runs | 31 points | 7 points | **−77%** |
| Runs that passed every hidden check | 6/6 | 6/6 | same |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/orchestrate-dark.svg">
  <img src="docs/assets/orchestrate-light.svg" alt="Orchestrate flow: the muscle builds, BM packs the goal, diff and test result, the brain reviews the pack, with one fix by default when the review does not pass" width="880">
</picture>

```text
/bm:orchestrate Add input validation to the signup form. Check with npm test     # Claude Code
/bm-orchestrate Add input validation to the signup form. Check with npm test     # AGY; choose the bm-orchestrate skill in Codex
```

- **A cheaper review.** With the pack, Opus read 70% fewer input tokens and cost 39% less than when it searched the repository itself. Either way it caught all three planted bugs, none of which the tests covered (one task, one run per bug).
- **Your work stays separate.** The diff covers only what the run changed, not your earlier uncommitted edits. BM does not touch your Git index or commits.
- **Asks when it is stuck.** A failed test, a blocked model, or a failed review gets one fix by default. If that is not enough, BM stops and tells you.
- **Picks up where it stopped.** After a quota stop, the run resumes from the same stage. This was tested with simulated quota errors.

| CLI | Reviews (brain) | Builds (muscle) |
|---|---|---|
| Claude Code | `opus` | `sonnet` |
| Codex | `gpt-6.2-sol` | `gpt-6-luna` |
| AGY | `gemini-4-neon-low` | `gemini-4-hydrogen-medium` |

Know the limits of these numbers. The two tasks are our own, not a public benchmark, and Carbon ran at low effort. The building model alone was faster still (176 s) and also passed every check, so the review is there for bugs your tests do not cover. AGY reports quota in whole percentages, so the quota figures are approximate. Details are in [RESULTS.md](benchmarks/RESULTS.md).

## Swarm: several muscles at once

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/swarm-dark.svg">
  <img src="docs/assets/swarm-light.svg" alt="Swarm flow: the brain splits the files, two to five muscles build at the same time, then your test command or a review covers the combined result" width="880">
</picture>

Swarm trades tokens for speed on work that divides cleanly across files. It is a separate command because of that cost, and it never starts on its own.

| Claude Code, three features in one repository | Time | Cost | Input tokens |
|---|---:|---:|---:|
| Sonnet alone, median of 2 | 207 s | $0.66 | 358K |
| Swarm, median of 2 | **118 s (−43%)** | $1.23 (+86%) | 1,055K |

All runs passed 116 of 116 hidden checks. Two runs per side is an early result, and the Sonnet runs varied a lot (145 s and 269 s). Swarm has not been run with real models in Codex or AGY yet.

```text
/bm:swarm Add tags, undo and recurring tasks. Check with npm test     # Claude Code
/bm-swarm Add tags, undo and recurring tasks. Check with npm test     # AGY; choose the bm-swarm skill in Codex
```

- **One owner per file.** BM rejects a plan that gives the same file to two workers. If a file nobody owns changes, BM reports it.
- **Stops before spending more.** If the work does not divide, BM ends after planning and leaves your files unchanged.
- **Checks the combined result.** BM runs your test command after the workers finish. Without one, the brain reviews how the parts fit together. A failure gets one fix by default before BM asks you.

## Install

The package is not published to npm yet. Install from the repository and verify a local package tarball:

```sh
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle
cd Brain-Muscle
npm install
npm pack
npm exec --package ./brain-muscle-cli-0.3.0.tgz -- bm --help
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

The `/bm:orchestrate`, `/bm:status`, `/bm:config`, `/bm:goal`, `/bm:swarm` commands (`bm-orchestrate`, `bm-status`, `bm-config`, `bm-goal`, `bm-swarm` skills in Codex and AGY) are installed separately with `bm setup --apply`. The plugin provides the `brain-muscle-acceleration` MCP server, and the `brain-muscle-snapshot` SessionStart hook. To update to the latest remote branch, reinstall the plugin:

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
- `context.dedupeReads` (default `true`): blocks a repeated Read of a range whose file metadata is unchanged (size, modification/change time, device and inode) once; the next identical Read passes. The metadata uses lossless 64-bit file IDs and nanosecond timestamps; missing or legacy identity metadata allows the read. This check does not read or hash the source file, so changes that leave every reported metadata field identical may still be indistinguishable.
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

Originals are stored in `.bm/recovery/` and verified with SHA-256. Known secret patterns (tokens, API keys, passwords, bearer headers, URL credentials) are masked with the same `redact()` used elsewhere before the file is written, so a recovered original shows `[REDACTED]` in their place. Files older than `contextOptimization.storage.recoveryRetentionDays` (default `7`) are removed during store cleanup; set it to `0` to keep them forever. `bm context stats` shows their size. Code blocks, commands, errors, stack traces, and diff-like lines are preserved. If compression is not smaller, input passes through unchanged.

### SQLite context pipeline

Context sources and checkpoints are stored per project in `.bm/context/context.sqlite`. The feature uses FTS5 and performs incremental retention cleanup when a session starts or ends; resumable, handoff-pending, quota-waiting, and pinned sessions are protected. An `ACTIVE` session that has not been used for `retentionDays` is treated as abandoned and removed, and statistics older than `statsRetentionDays` (30) are dropped. When the database exceeds `maxDbMiB`, the least recently used sources go first, only as many as needed.

The Claude hook does not open SQLite on every tool call. It leaves small records in `.bm/spool/`, and the next command, MCP call, or session end moves them into the database.

```sh
bm context session start --provider codex
bm context session list --limit 20
bm context session restore SESSION_ID
bm context session restore SESSION_ID --seq 1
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

Session listing shows the newest 20 by default (maximum 100), including each session’s latest saved checkpoint sequence when available. Session restore prints the saved checkpoint JSON, either the latest retained checkpoint or a selected sequence. These commands read local context metadata and saved state; they do not resume a provider conversation, submit a model request, or extend checkpoint retention.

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

The orchestrator keeps the existing Single mode and adds an explicit builder and reviewer run:

```sh
bm orchestrate create --goal "Task goal" --brain codex   # brain and muscle must use the same CLI
bm orchestrate list
bm orchestrate status <run-id>
bm orchestrate retry <run-id>   # after reset time and backoff have elapsed
bm orchestrate execute <run-id>
```

Role models come from `orchestrator.hosts.<cli>.brain|muscle`. When a run stops on quota it continues from the step that stopped instead of planning again.

- `resume.max_retries` (default `3`): how many times a live run resumes by itself. After that it stays `WAITING_QUOTA`.
- `retry.enabled` (default `false`): retries transient connection errors, only in the read-only review step.
- `orchestrator.fallback` (default off): continues with the next candidate model after confirmed quota exhaustion. A candidate from another CLI is used only when `handoff.cross_provider` is `true`.

```sh
bm config set orchestrator.fallback '{"enabled":true,"brain":[],"muscle":[{"model":"haiku"}]}'
```

Execution is provider-aware and uses the verified CLI flags available in the local probe. The executor uses the configured write policy, the reviewer is read-only, and review is optional. A quota retry job is scheduled only when the provider supplies a reset timestamp; with `resume.enabled=true`, a live orchestrator waits for reset plus the configured grace and resumes the same run, while `bm orchestrate retry` remains the explicit path when resume is off. `agy` is detected as unsupported when its CLI is absent; it is never guessed or silently substituted. Model lists and quota exhaustion remain unknown until the provider exposes authoritative evidence.

## Grill mode: grounded interviews without hallucinated questions

`bm-grill` turns vague plans into concise, decision-ready specs while filtering out speculative or repetitive questions.

```text
/bm:grill Add webhook retry idempotency   # Claude Code
/bm-grill Add webhook retry idempotency   # AGY; choose the bm-grill skill in Codex
```

CLI helpers:

```sh
bm grill init --goal "Task goal" --profile quick|standard|deep
bm grill filter --input questions.json    # rejects ungrounded, YAGNI, or duplicate questions
bm grill record --input round.json        # updates ambiguity score; stores long originals in .bm/recovery/
bm grill context                          # compact re-injection packet with byte/token savings metrics
bm grill export [--compact]               # writes docs/specs/grill-<id>.md
```

- **Weighted ambiguity gate:** `goal` (25%), `constraints` (20%), `success_criteria` (20%), `edge_cases` (20%), `non_goals` (15%). Stops when reaching the target (`<= 0.30` / `0.20` / `0.15`), `maxRounds`, or two low-delta rounds (`stalled`).
- **Safe by default:** `export` blocks paths outside the project root and applies `redact()` to mask known secret patterns.

## Benchmark

```sh
node benchmarks/bench.mjs --n 30 <package-path> [other-package-path]
```

With two paths it alternates samples between them and prints P50/P95/P99/max. It never calls a model. Results are in [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

## Support boundaries

Implemented locally:

- `bm` CLI, `.bm/` state, atomic JSON configuration, TUI/Skill schema parity
- explicit Orchestrator builder/reviewer path, same-CLI fallback, and quota resume (mock-verified; real quota exhaustion not observed)
- provider discovery and conservative state reporting
- recoverable context compression and SHA-256 restoration
- Claude `PostToolUse` response generation
- task attempts, parallel-task, and runtime guardrails
- setup preview, create-only Skill installation (`bm setup --apply`), backed-up updates (`bm setup --update`), and safe removal
- onboarding checklist (`bm start`), grouped help (`bm help`), integrated diagnostics (`bm doctor`), and typo suggestions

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
