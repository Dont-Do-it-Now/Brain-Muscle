# 2026-12-10 Runtime Acceptance Plan

## Goal

Verify the actual Codex/Claude host boundaries separately from the local implementation boundaries, and make minimal changes where evidence is insufficient.

## Sequence

1. Verify CLI authentication, version, help, and execution arguments without exposing secrets.
2. Check the Codex/Claude plugin manifests and hooks at their installed paths, and observe dispatch through `bm setup --apply` and host launch where possible.
3. Run a minimal read-only model smoke test for each provider and record the exit code, stream envelope, session ID, usage, and model/effort application.
4. When actual usage is exposed, add or complete an equivalent original/compressed input comparison. Record input tokens, output tokens, compression cost, latency, and recovery accuracy separately.
5. Verify quota/reset auto-resume only when the provider exposes actual reset information; otherwise keep automatic resume at `NEEDS_USER`.
6. Verify live session resume, TUI resize/Korean width, and the better-sqlite3 Windows runtime with separate commands.
7. Record verification results and unsupported boundaries in `PROGRESS.md`, capability documents, and delivery documents.

## Change Principles

- Do not claim support for prompt/tool-output replacement that the actual host does not support.
- If a provider does not expose usage, quota, or reset data, do not infer it; keep the state as `unknown` or `NEEDS_USER`.
- Make code changes only after confirming a reproducible failure or missing measurement, and keep them minimal.
