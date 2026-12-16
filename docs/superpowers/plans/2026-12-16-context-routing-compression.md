# Context Routing and Compression Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect Brain & Muscle's existing SQLite and acceleration components to a real, observable tool-output compression path with provider-specific replacement boundaries and reliable token-savings reporting.

**Architecture:** Add a bounded compression pipeline and command router around the existing acceleration core. Store original content, compressed content, recovery references, and measured metrics in the existing `.bm` storage. Claude may return a shape-preserving `PostToolUse` replacement; Codex uses the explicit wrapper/MCP route and remains record-only at the unsupported hook boundary; AGY remains capability-gated.

**Tech Stack:** Node.js 18+ ESM, better-sqlite3, existing JSON hooks, stdio MCP, SHA-256 recovery storage.

**Spec:** `docs/superpowers/specs/2026-12-16-context-routing-compression-design.md`

## Global Constraints

- Preserve original content and make every lossy result recoverable.
- Fail open for unsupported, malformed, ambiguous, or host-rejected tool results.
- Never claim provider token savings unless the compressed result was provider-visible.
- Keep protected errors, warnings, failures, diffs, stack traces, commands, and nearby context.
- Keep hook work bounded; no workspace scan or SQLite maintenance on the provider hook critical path.
- Do not add a daemon, GUI, server, silent provider switch, or new runtime dependency.
- No build or test commands until every implementation task is complete; run only the final requested build/check sequence.
- Git commits and documentation use English text, author/committer `Reizeo <lugway@gmail.com>`, and no co-author or sponsor attribution.

## Review Focus

- Malformed or oversized hook payloads must fail open without timeout or corrupting state.
- Protected failure output and diffs must remain intact while ordinary repetition is compressed.
- A result that is not smaller must pass through unchanged and must not count as savings.
- Claude structured content arrays must preserve non-text blocks and replacement shape.
- Codex and AGY unsupported replacement paths must be labeled rather than counted as savings.

### Task 1: Bounded compression pipeline

**Files:**
- Create: `src/tool-compressor.mjs`
- Modify: `src/context.mjs`

**Interfaces:**
- Produce `compressToolOutput(input, options) -> { output, changed, originalBytes, outputBytes, estimatedOriginalTokens, estimatedOutputTokens, savedEstimatedTokens, recoveryRequired, protectedReasons }`.
- Preserve `compressAndStore` as the recovery-compatible public entry point.

- [ ] **Step 1:** Add deterministic normalization, protected-line detection, command processors, and bounded output clipping to `src/tool-compressor.mjs`.
- [ ] **Step 2:** Reuse the compressor from `src/context.mjs` without changing existing stdin compression behavior.
- [ ] **Step 3:** Ensure unchanged, protected, malformed, and over-limit inputs return the original output with zero savings.

### Task 2: SQLite compression metrics and retrieval records

**Files:**
- Modify: `src/context-store.mjs`

**Interfaces:**
- Add `compression_events` storage with provider, session/run, tool, command, original/output bytes, estimated tokens, status, replacement acceptance, recovery reference, and timestamp.
- Produce `recordCompression(event)`, `compressionStats(filters)`, and `indexCompressedSource(...)` methods.

- [ ] **Step 1:** Extend the existing schema with additive tables/indexes and preserve existing databases.
- [ ] **Step 2:** Record compression events separately from provider usage and acceleration events.
- [ ] **Step 3:** Add per-tool/provider/session aggregation with saved bytes and estimated tokens.
- [ ] **Step 4:** Keep original content in the recovery store and index omitted content for later `context search` retrieval.

### Task 3: Command classification and local routing

**Files:**
- Create: `src/tool-router.mjs`
- Modify: `src/acceleration-core.mjs`
- Modify: `src/acceleration-mcp.mjs`

**Interfaces:**
- Produce `classifyToolRequest(request) -> { kind, command, supported, reason }`.
- Produce `routeToolRequest(request, options) -> { result, compression, route }`.
- Expose MCP tools `ctx_execute`, `ctx_batch_execute`, `ctx_index`, `ctx_search`, and `ctx_stats` with bounded result compression.

- [ ] **Step 1:** Classify read-only shell, git, test, build, package, directory, and file-read requests while rejecting writes and ambiguous commands.
- [ ] **Step 2:** Execute supported requests through the existing acceleration core and pass results through the compressor.
- [ ] **Step 3:** Return a recovery reference and explicit `replacementAccepted`/`providerVisible` flags in the MCP envelope.
- [ ] **Step 4:** Record metrics without blocking the response path and preserve redaction limits.

### Task 4: Provider hook boundaries and timeout fix

**Files:**
- Modify: `scripts/native-hook.mjs`
- Modify: `scripts/codex-session-hook.mjs`
- Modify: `scripts/claude-session-hook.mjs`
- Modify: `plugins/brain-muscle/hooks/hooks.json`
- Modify: `plugins/brain-muscle/hooks/claude-hooks.json`

**Interfaces:**
- Produce provider hook responses that are bounded, fail-open, and shape-preserving.
- Claude `PostToolUse`: compress supported text fields and mark provider-visible replacement.
- Codex `PostToolUse`: record-only with explicit unsupported replacement status.
- Session hooks: write minimal state and avoid synchronous workspace scans.

- [ ] **Step 1:** Remove workspace snapshot generation from the five-second session hook path and move it behind explicit MCP/CLI access.
- [ ] **Step 2:** Add payload size/time guards and make all hook error paths return promptly.
- [ ] **Step 3:** Route Claude tool output through the shared compressor and record accepted replacement metrics.
- [ ] **Step 4:** Record Codex/AGY unsupported replacement events without reporting savings.

### Task 5: CLI benchmark and operational reporting

**Files:**
- Modify: `src/benchmark.mjs`
- Modify: `src/cli.mjs`
- Modify: `README.md`

**Interfaces:**
- `bm context benchmark report` must distinguish `provider`, `local-estimate`, `replacement-unsupported`, and `not-measured` sources.
- `bm acceleration status` and `bm context stats` must expose compression counts and estimated savings.

- [ ] **Step 1:** Connect benchmark records to compression events and provider usage instead of accepting unverified numbers as provider savings.
- [ ] **Step 2:** Add report fields for route, provider visibility, recovery, saved tokens, and confidence.
- [ ] **Step 3:** Document equivalent baseline/BM runs and unsupported provider boundaries in English.

### Task 6: Final acceptance, packaging, and provider updates

**Files:**
- Modify: `PROGRESS.md`
- Modify: `capability-matrix.md`
- Modify: `docs/00_CAPABILITY_SPIKE.md`

- [ ] **Step 1:** Review all changed source and generated docs for unsupported claims and English Git-facing content.
- [ ] **Step 2:** Run the final build/check sequence only after all implementation is complete.
- [ ] **Step 3:** Fix final-build failures, then rerun the final build/check sequence once.
- [ ] **Step 4:** Commit only the intended implementation, docs, and benchmark artifacts with an English Conventional Commit and the required author identity.
- [ ] **Step 5:** Push the final branch to `origin/master`.
- [ ] **Step 6:** Update the locally installed Codex and Claude integrations and refresh the AGY plugin from the pushed repository; report any host acceptance limitation separately.
