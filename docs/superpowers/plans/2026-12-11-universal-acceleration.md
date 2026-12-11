# Brain-Muscle Universal Acceleration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or superpowers:subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `agy-fast`의 핵심 작업 가속 기능을 Brain-Muscle 공통 Core로 구현하고 AGY·Claude·Codex에 provider별 capability 경계와 설치 경로를 제공한다.

**Architecture:** 기존 provider-neutral Brain-Muscle Core에 로컬 파일 검색·부분 읽기·안전한 편집·검사 실행 계층을 추가한다. 세 host는 동일한 stdio MCP 계약을 얇은 adapter로 노출하고, 기존 hook은 snapshot·상태 기록에만 사용한다. 모델/effort/quota/resume/guardrail 정책은 기존 모듈이 계속 소유한다.

**Tech Stack:** Node.js ESM, 기존 `better-sqlite3`, Node 표준 `fs`, `path`, `child_process`, `readline`; 새 runtime dependency 없음.

**Spec:** `docs/superpowers/specs/2026-12-11-agy-fast-universal-acceleration-design.md`

## Global Constraints

- 현재 실행 환경에서 capability probe가 발견한 실제 provider/host 버전을 증거로 기록하며 버전을 하드코딩하지 않는다.
- 세 provider의 공통 계약을 목표로 하되 host가 지원하지 않는 기능은 `unsupported`로 명시한다.
- TCP 서버, 별도 GUI, 상주 daemon, 자동 로그인, 토큰 추출, 권한 승격을 추가하지 않는다.
- 기존 `src/adapters.mjs`, context-store, hook, orchestrator, guardrails의 의미를 깨지 않는다.
- workspace 밖 경로, symlink escape, `.git` 내부, secret-like 출력은 fail-closed한다.
- 도구 결과의 원문·추정 token·provider usage를 섞지 않는다.
- 검증 명령은 계획에 기록하지만 현재 작업에서는 실행하지 않는다.

## Review Focus

- Windows 경로 공백·UNC·상대 경로와 symlink가 workspace 경계를 우회하지 않는지 — Task 2 보안 테스트.
- CRLF/BOM/비 UTF-8/binary 파일이 손상되지 않는지 — Task 2 파일 보존 테스트.
- 여러 파일 편집 중 commit 실패가 부분 성공을 숨기지 않는지 — Task 2 rollback/error 테스트.
- Claude/Codex의 MCP 노출과 hook result 교체를 native로 과장하지 않는지 — Task 4 capability acceptance.
- snapshot과 도구 결과에 환경변수·토큰·대형 원문이 섞이지 않는지 — Task 3 redaction/size 테스트.

---

### Task 1: 공통 계약과 capability 모델

**Files:**
- Create: `src/acceleration-contract.mjs`
- Modify: `src/adapters.mjs`
- Modify: `capability-matrix.md`
- Test: `tests/acceleration-contract.test.mjs`

**Interfaces:**
- Produces `ACCELERATION_TOOLS`, `normalizeAccelerationRequest(tool, request)`, `capabilityStatus(value)`, and `providerAccelerationCapability(provider)`.
- `ACCELERATION_TOOLS` names are exactly `batch_search`, `quick_outline`, `read_slices`, `apply_edits`, `run_checks`.
- Provider capability result contains `provider`, `version`, `mcp`, `hooks`, `toolInjection`, `resultReplacement`, `status`, and `evidence`.

- [ ] **Step 1: Write contract tests** for exact tool names, required request fields, max item counts, output mode defaults, and `native/adapter/unsupported/unknown` status validation.
- [ ] **Step 2: Implement the contract module** with no filesystem or process side effects; reject malformed nested arrays and unsupported tool names.
- [ ] **Step 3: Extend `probeProvider`** so AGY remains unknown/unavailable when its executable cannot be found and acceleration capability is never inferred from installation alone.
- [ ] **Step 4: Run the focused contract test** with `node --test tests/acceleration-contract.test.mjs`; expected result is PASS.
- [ ] **Step 5: Update `capability-matrix.md`** with the new fields and explicit evidence/provenance rules.

### Task 2: Local Core for search, outline, slices, edits, and checks

**Files:**
- Create: `src/acceleration-core.mjs`
- Create: `src/acceleration-files.mjs`
- Create: `src/acceleration-process.mjs`
- Test: `tests/acceleration-core.test.mjs`

**Interfaces:**
- `createAccelerationCore({ cwd, signal, limits })` returns `batchSearch`, `quickOutline`, `readSlices`, `applyEdits`, and `runChecks`.
- `applyEdits({ cwd, edits, dryRun, bestEffort, verify })` returns `{ status, changedFiles, failedFiles, diff, verification }`.
- `runChecks({ cwd, commands, concurrency, timeoutSec, signal })` returns `{ status, results, failures }`.

- [ ] **Step 1: Write tests** for path normalization, workspace boundary, `.git` blocking, symlink escape, glob/text/regex search, line-range reads, and output byte caps.
- [ ] **Step 2: Implement path and content primitives** in `src/acceleration-files.mjs`; preserve CRLF, UTF-8 BOM, file mode, binary detection, and reject lossy decoding.
- [ ] **Step 3: Implement `batchSearch`, `quickOutline`, and `readSlices`** in `src/acceleration-core.mjs`; use `rg` only through argv when available and a Node fallback otherwise.
- [ ] **Step 4: Write edit tests** for overlapping hunks, missing targets, dry-run, multi-file preflight failure, temporary-file cleanup, and explicit `bestEffort` behavior.
- [ ] **Step 5: Implement `applyEdits`** with preflight-all validation, temporary files, tracked commit/rollback status, and no claim of OS-level cross-file atomicity.
- [ ] **Step 6: Write process tests** for argv execution, bounded concurrency, timeout, cancellation, redacted stderr, and non-zero exit classification.
- [ ] **Step 7: Implement `runChecks`** in `src/acceleration-process.mjs` using `spawn` with inherited permission boundary and no shell-string interpolation.
- [ ] **Step 8: Run focused core tests** with `node --test tests/acceleration-core.test.mjs`; expected result is PASS.

### Task 3: Session snapshot, MCP stdio server, and tool routing rules

**Files:**
- Create: `src/acceleration-mcp.mjs`
- Create: `src/acceleration-snapshot.mjs`
- Create: `skills/bm-config/references/acceleration-routing.md`
- Modify: `scripts/codex-session-hook.mjs`
- Modify: `scripts/claude-session-hook.mjs`
- Test: `tests/acceleration-mcp.test.mjs`

**Interfaces:**
- `createMcpServer({ coreFactory, provider, cwd })` exposes the five contract tools over stdio without listening on a socket.
- `createSessionSnapshot({ cwd, maxBytes = 1536 })` returns redacted UTF-8 text plus `{ bytes, skipped, evidence }`.
- Routing rules state when to prefer native tools, when to batch, and that tool use is recommended rather than guaranteed.

- [ ] **Step 1: Write snapshot tests** for 1.5 KB cap, secret-like key/value removal, no environment values, ignored directories, and empty/invalid cwd.
- [ ] **Step 2: Implement snapshot generation** from bounded directory/git/script metadata only; do not read arbitrary file bodies.
- [ ] **Step 3: Write MCP protocol tests** for initialize, tools/list, valid tool call, malformed request, output cap, and clean EOF.
- [ ] **Step 4: Implement the stdio MCP server** using only the local Core and JSON-RPC framing; ensure child exit closes without a background process.
- [ ] **Step 5: Add provider-neutral routing guidance** as a skill reference and connect existing SessionStart hooks to the snapshot path without changing existing state recording.
- [ ] **Step 6: Run focused MCP tests** with `node --test tests/acceleration-mcp.test.mjs`; expected result is PASS.

### Task 4: Codex, Claude, and AGY provider adapters

**Files:**
- Modify: `.codex-plugin/plugin.json`
- Create: `.codex.mcp.json`
- Modify: `.claude-plugin/plugin.json`
- Create: `.claude.mcp.json`
- Create: `plugin.json`
- Create: `mcp_config.json`
- Create: `hooks.json`
- Modify: `src/adapters.mjs`
- Test: `tests/provider-acceleration.test.mjs`

**Interfaces:**
- Each manifest points to the same local stdio MCP entry and does not embed a network URL or updater.
- `probeProvider(provider)` reports adapter-specific evidence and does not mark tool result replacement as supported unless observed.
- Existing `buildRunArgs` behavior for Codex and Claude remains unchanged.

- [ ] **Step 1: Write manifest and probe tests** for path resolution, provider-specific names, no network endpoints, missing executable, and unknown host capability.
- [ ] **Step 2: Add Codex and Claude MCP declarations** using the repository's existing plugin roots and preserve all existing hooks/skills.
- [ ] **Step 3: Add AGY plugin metadata and MCP config** modeled only on the documented standard format; point it to Brain-Muscle's local entry, not upstream `agy-fast`.
- [ ] **Step 4: Extend provider probing** with `mcp`, `hooks`, `toolInjection`, and `resultReplacement` evidence fields.
- [ ] **Step 5: Run focused provider tests** with `node --test tests/provider-acceleration.test.mjs`; expected result is PASS without paid model calls.

### Task 5: Routing, metrics, and documentation integration

**Files:**
- Modify: `src/routing.mjs`
- Modify: `src/context-store.mjs`
- Modify: `src/cli.mjs`
- Modify: `README.md`
- Modify: `docs/00_CAPABILITY_SPIKE.md`
- Modify: `PROGRESS.md`
- Test: `tests/acceleration-integration.test.mjs`

**Interfaces:**
- Routing returns an acceleration recommendation separate from provider/model/effort selection.
- Context store records tool name, input/output bytes, duration, status, and source without confusing estimates with provider usage.
- CLI exposes a read-only capability/status view; no automatic installation or updater is added.

- [ ] **Step 1: Write integration tests** for native-tool preference, batch recommendation thresholds, provider capability states, metrics separation, and disabled/unknown behavior.
- [ ] **Step 2: Add acceleration recommendation** to `resolveRouting` using task shape and existing mode/guardrail limits; never alter selected provider/model.
- [ ] **Step 3: Add a bounded acceleration event record** to `ContextStore` and record only observed bytes/duration/status plus optional provider usage.
- [ ] **Step 4: Add read-only CLI output** for acceleration capability and recent metrics.
- [ ] **Step 5: Update README, capability spike, and PROGRESS** with install paths, limitations, host evidence requirements, and explicit unverified items.
- [ ] **Step 6: Run focused integration tests** with `node --test tests/acceleration-integration.test.mjs`; expected result is PASS.

### Task 6: Final acceptance and handoff

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-agy-fast-universal-acceleration-design.md`
- Modify: `capability-matrix.md`
- Modify: `PROGRESS.md`
- Test: all existing and new tests

- [ ] **Step 1: Run the full test command** `npm test` and record the exact result; do not claim runtime acceptance from unit tests alone.
- [ ] **Step 2: Run `npm run build` and package dry-run** and record artifacts without changing user settings.
- [ ] **Step 3: Perform approved host smoke tests** for current Codex, Claude, and AGY environments; record tool listing, one read-only search, one dry-run edit, and one failed/unsupported capability path.
- [ ] **Step 4: Compare equivalent native/accelerated tasks** and record actual usage separately from estimated tokens and local bytes.
- [ ] **Step 5: Update the capability matrix and `PROGRESS.md`** so every unsupported or unverified item remains explicit.
- [ ] **Step 6: Review changed files against the spec** for no daemon/network updater/permission escalation and hand off the remaining user-run checks.
