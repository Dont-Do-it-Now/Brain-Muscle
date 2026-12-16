# Settings TUI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign the settings TUI around presets, categories, and detailed descriptions.

**Architecture:** 기존 `runTui`의 draft/changed/save 흐름을 유지하고, 렌더링 모델과 설명 메타데이터만 확장한다. provider 감지는 한 번 수행해 화면 설명에 사용한다.

**Tech Stack:** Node.js ESM, readline raw keypress, ANSI terminal output.

**Spec:** `docs/11_TUI_SETTINGS_DESIGN.md`

## Global Constraints

- 기존 JSON 설정 스키마와 저장 범위를 유지한다.
- AGY의 미검증 capability를 실행 가능하다고 표시하지 않는다.
- 검증 명령은 실행하지 않는다.
- 요청하지 않은 provider adapter와 실행 로직은 수정하지 않는다.

## Review Focus

- 좁은 터미널에서도 설명과 조작법이 잘리지 않는지 확인한다.
- provider 감지 실패나 `unknown` 상태를 설치됨으로 오표시하지 않는지 확인한다.
- 프리셋 적용이 저장 전 초안에만 반영되는지 확인한다.
- 기존 검색·저장·취소 키가 유지되는지 확인한다.

### Task 1: 설정 TUI 정보 구조 개편

**Files:**
- Modify: `src/tui.mjs`

- [ ] 설명 메타데이터와 provider 상태 포맷터를 추가한다.
- [ ] 프리셋 선택, 카테고리 목록, 상세 패널 렌더링을 추가한다.
- [ ] 기존 field 편집·검색·저장·취소 동작을 새 화면에 연결한다.
- [ ] provider 선택 목록을 `codex`, `claude`, `agy`로 확장하고 unavailable 상태를 표시한다.

### Task 2: 작업 기록 정리

**Files:**
- Modify: `PROGRESS.md` (프로젝트에 존재하는 경우에만)

- [ ] 변경 파일과 검증하지 않은 범위를 기록한다.
