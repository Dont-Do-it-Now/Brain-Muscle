# Context Routing and Compression Design

## Goal

Make Brain & Muscle reduce provider context through an observable, recoverable
tool-output pipeline instead of only storing context in SQLite. The system must
record actual original/compressed sizes and must never claim provider savings
when the host did not receive the compressed result.

## Reference behavior

The reference implementations use a routing boundary before tool execution,
execute commands through a local sandbox, compress output before returning it to
the model, retain omitted content in a searchable SQLite store, and expose
session-level savings statistics. Compression is layered: deterministic cleanup,
tool-specific filtering, then session-aware relevance filtering. Errors, diffs,
stack traces, and requested detail remain protected.

## Architecture

```text
provider tool request
  -> provider adapter / hook router
  -> command classifier
  -> local executor
  -> compressor
  -> recovery + SQLite index
  -> provider-compatible compressed result
```

The existing `acceleration-core.mjs` remains the safe local executor. A new
routing/compression boundary will call it for supported read-only commands and
will fail open for unsupported or ambiguous commands. The existing
`ContextStore` will record the original bytes, returned bytes, estimated tokens,
provider, tool, session/run, and whether the result was actually replaced.

## Provider boundaries

- Claude: use `PostToolUse.updatedToolOutput` only when the incoming and outgoing
  shape is preserved; otherwise return the original result.
- Codex: keep the existing hook record-only boundary because its current hook
  contract does not authorize replacing the original tool result. Use the
  provider wrapper/MCP routing path for measurable compression and report hook
  limitations explicitly.
- AGY: remain unknown until actual host tool selection and returned-result
  acceptance are observed.

## Compression policy

1. Deterministic normalization: ANSI/control cleanup, carriage-return progress
   removal, trailing whitespace, and duplicate blank-line collapse.
2. Tool processors: bounded processors for git, tests, package managers, builds,
   directory listings, and generic command output.
3. Session-aware filtering: retain errors, warnings, failures, diffs, stack
   traces, requested paths, and nearby context; index omitted content for later
   retrieval.

No lossy compression is applied when the result is not smaller, the command is
ambiguous, the output contains protected failure material, or the host cannot
accept the replacement shape.

## Timeout policy

Hooks must perform only bounded, fail-open work. Workspace scanning and SQLite
maintenance must not run synchronously on the provider's five-second hook path.
The hook should return a valid no-op response quickly and defer non-critical
metrics/index maintenance to the MCP/CLI process.

## Measurement contract

Every compression event records:

- original and returned bytes;
- estimated original, returned, and saved tokens;
- provider, session/run, command/tool, status, and replacement acceptance;
- recovery reference when content was omitted.

Provider-reported usage is recorded separately. A benchmark is valid only when
the same task, prompt, model, and provider are compared and the compressed
result was confirmed as accepted by the host. Otherwise the report is labeled
local estimate or unsupported.

## Non-goals

- No background daemon or separate GUI.
- No silent provider/model switching.
- No deletion of original recoverable content.
- No claim that Codex hook replacement works without host evidence.

## Acceptance criteria

- A supported command returns a smaller provider-visible result and preserves a
  recovery handle.
- Protected errors/diffs/stack traces remain intact.
- SQLite statistics show per-event and cumulative estimated savings.
- Hook timeout paths complete within the configured budget or fail open.
- Baseline and BM reports distinguish provider usage, local estimates, and
  unsupported replacement paths.
