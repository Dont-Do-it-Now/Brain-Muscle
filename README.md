# Brain & Muscle

Brain & Muscle is a local-first `bm` CLI for Codex CLI, Claude Code, and Antigravity (AGY). It uses recoverable context handling, explicit provider state, shared JSON settings, and local execution guardrails.

## Install

The package is not published to npm yet. Install from the repository and verify a local package tarball:

```sh
git clone https://github.com/Dont-Do-it-Now/Brain-Muscle
cd Brain-Muscle
npm install
npm pack
npm exec --package ./brain-muscle-cli-0.1.0.tgz -- bm --help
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

The installation provides the `bm-config` Skill, the `brain-muscle-acceleration` MCP server, and the `brain-muscle-snapshot` SessionStart hook. To update to the latest remote branch, reinstall the plugin:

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

Brain & Muscle exposes a context-mode-style local routing boundary through stdio MCP. `ctx_execute` runs an allowlisted read-only command, compresses its output, stores omitted content for recovery/search, and returns only the bounded result. `ctx_index`, `ctx_search`, and `ctx_stats` expose the searchable context and compression metrics. Existing batch/search/edit tools remain available.

```sh
bm acceleration status
```

This command reports provider capability, observed routing metrics, provider-visible replacements, and estimated savings. Host discovery and model tool selection remain separate acceptance checks; unsupported provider boundaries are not counted as savings.

## Context recovery

Explicit stdin compression keeps the original when the result is smaller:

```sh
some-command | bm compress
bm recover sha256:<hash>
```

Original bytes are stored in `.bm/recovery/` and verified with SHA-256. Code blocks, commands, errors, stack traces, and diff-like lines are preserved. If compression is not smaller, input passes through unchanged.

### SQLite context pipeline

Context sources and checkpoints are stored per project in `.bm/context/context.sqlite`. The feature uses FTS5 and performs incremental retention cleanup when a session starts or ends; active, resumable, handoff-pending, quota-waiting, and pinned sessions are protected.

```sh
bm context session start --provider codex
some-command | bm context index SESSION_ID --kind tool-output --label build-log
bm context search "error code" --session SESSION_ID
bm context benchmark record sample --mode baseline --provider codex --source provider --provider-visible true --input 12000 --output 500
bm context benchmark record sample --mode bm --provider codex --source provider --provider-visible true --input 8400 --output 500
bm context benchmark report sample --task "동일 작업 비교"
bm context stats
bm context gc
bm context doctor
```

Provider-visible savings require an accepted replacement or an MCP route that the host actually used. Hook-only records, local estimates, and unsupported Codex/AGY replacement paths are reported separately.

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
bm orchestrate create --goal "작업 목표" --brain codex --muscle claude
bm orchestrate status <run-id>
bm orchestrate retry <run-id>   # reset 시각과 backoff 도래 후
bm orchestrate execute <run-id>
```

Execution is provider-aware and uses the verified CLI flags available in the local probe. The planner is read-only, the executor uses the configured write policy, and review is optional. A quota retry job is scheduled only when the provider supplies a reset timestamp; with `resume.enabled=true`, a live orchestrator waits for reset plus the configured grace and resumes the same run, while `bm orchestrate retry` remains the explicit path when resume is off. `agy` is detected as unsupported when its CLI is absent; it is never guessed or silently substituted. Model lists and quota exhaustion remain unknown until the provider exposes authoritative evidence.

## Support boundaries

Implemented locally:

- `bm` CLI, `.bm/` state, atomic JSON configuration, TUI/Skill schema parity
- explicit Orchestrator Planner/Executor cross-provider execution path (mock-verified; real provider call not claimed)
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
