import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildGrillContext,
  computeAmbiguity,
  exportGrillSpec,
  filterQuestions,
  finishGrill,
  initGrill,
  listGrills,
  readGrillStatus,
  recordGrillRound,
} from "../src/grill.mjs";
import { recover } from "../src/context.mjs";

const CLI_PATH = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "bm-grill-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("computeAmbiguity: 가중 합산과 0~1 클램프가 정확하다", () => {
  const res = computeAmbiguity({
    goal: 1.4,
    constraints: 1,
    success_criteria: 0.5,
    edge_cases: 0,
    non_goals: -0.5,
  });
  assert.equal(res.scores.goal, 1);
  assert.equal(res.scores.non_goals, 0);
  // 0.25*1 + 0.20*1 + 0.20*0.5 + 0.20*0 + 0.15*0 = 0.55
  assert.equal(res.clarity, 0.55);
  assert.equal(res.ambiguity, 0.45);
});

test("filterQuestions: 근거 부족·YAGNI 헛소리·중복·추천 누락을 차단하고 low two-way door는 자동 기본값 처리한다", () => {
  const state = {
    goal: "로컬 CLI 캐시 파일 TTL 정리 기능 추가",
    profile: "quick",
    askedQuestions: ["기존 캐시 파일 저장 경로를 그대로 유지할까요?"],
    decisions: [],
  };
  const result = filterQuestions(state, [
    {
      dimension: "constraints",
      question: "근거 없는 일반 질문인데 괜찮을까요?",
      evidence: "",
      groundedBy: "file",
      recommended: "예",
      impact: "high",
      door: "one_way",
    },
    {
      dimension: "constraints",
      question: "추후 Kubernetes 멀티리전 샤딩 배포를 고려해 인터페이스를 나눌까요?",
      evidence: "src/cache.mjs 파일의 로컬 TTL 함수",
      groundedBy: "file",
      recommended: "아니오, 로컬 단일 프로세스로 제한",
      impact: "high",
      door: "one_way",
    },
    {
      dimension: "constraints",
      question: "기존 캐시 파일 저장 경로를 그대로 유지할까요?",
      evidence: "src/cache.mjs:12",
      groundedBy: "file",
      recommended: "기존 .bm/cache 유지",
      impact: "medium",
      door: "two_way",
    },
    {
      dimension: "edge_cases",
      question: "손상된 JSON 캐시 파일을 만났을 때 무시하고 재생성할까요?",
      evidence: "src/cache.mjs:25 JSON.parse 호출",
      groundedBy: "file",
      recommended: "무시하고 재생성",
      impact: "high",
      door: "one_way",
    },
    {
      dimension: "goal",
      question: "로그 출력 색상을 기본 터미널 스타일로 둘까요?",
      evidence: "src/cli.mjs 출력 패턴",
      groundedBy: "file",
      recommended: "기본 스타일 유지",
      impact: "low",
      door: "two_way",
    },
    {
      dimension: "success_criteria",
      question: "만료된 캐시 항목이 0개 남는 것을 테스트 기준으로 삼을까요?",
      evidence: "요구사항: TTL 정리",
      groundedBy: "requirement",
      recommended: "",
      impact: "high",
      door: "two_way",
    },
  ]);

  assert.equal(result.accepted.length, 1);
  assert.match(result.accepted[0].question, /손상된 JSON/);
  assert.equal(result.autoDefaults.length, 1);
  assert.equal(result.autoDefaults[0].reason, "low_impact_two_way_door");
  assert.equal(result.parkedCandidates.length, 1);
  const reasons = result.rejected.map((r) => r.reason).sort();
  assert.deepEqual(reasons, [
    "duplicate_question",
    "missing_evidence",
    "missing_recommendation",
    "speculative_overengineering",
  ]);
});

test("filterQuestions: 우선순위 정렬(one_way/high 우선) 및 라운드당 상한 적용", () => {
  const state = { goal: "새 CLI 명령 추가", profile: "quick", askedQuestions: [], decisions: [] };
  const questions = [
    "출력 포맷을 기본 JSON으로 고정할까요?",
    "상세 로그 출력 시 stderr와 stdout을 분리할까요?",
    "이전 버전 옵션명 별칭을 잠시 유지할까요?",
    "기존 설정 파일 스키마를 하위 호환 없이 변경할까요?",
  ];
  const candidates = questions.map((question, i) => ({
    dimension: "goal",
    question,
    evidence: `src/cli.mjs:${(i + 1) * 10}`,
    groundedBy: "file",
    recommended: "기본값 사용",
    impact: i === 3 ? "high" : "medium",
    door: i === 3 ? "one_way" : "two_way",
  }));
  const result = filterQuestions(state, candidates);
  assert.equal(result.accepted.length, 3);
  assert.equal(result.deferred.length, 1);
  assert.match(result.accepted[0].question, /하위 호환/);
});

test("initGrill -> recordGrillRound -> ready_to_handoff -> exportGrillSpec 전체 흐름", () => {
  withTempDir((dir) => {
    const init = initGrill(dir, { goal: "문맥 검색 정확도 개선", profile: "standard", id: "demo-1" });
    assert.equal(init.state.status, "in_progress");
    assert.equal(init.state.id, "demo-1");

    const r1 = recordGrillRound(dir, {
      scores: { goal: 0.9, constraints: 0.85, success_criteria: 0.8, edge_cases: 0.75, non_goals: 0.8 },
      questions: ["기존 FTS5 인덱스를 유지할까요?"],
      decisions: [{ topic: "인덱스", decision: "기존 FTS5 유지", evidence: "src/context-store.mjs" }],
      nonGoals: ["외부 벡터 DB 도입 제외"],
      openRisks: ["한글 2글자 토큰 재현율 확인 필요"],
      parkedIdeas: [{ idea: "다중 언어 형태소 분석기", reason: "YAGNI" }],
      note: "1라운드 완료",
    }, "demo-1");

    assert.equal(r1.state.status, "ready_to_handoff");
    assert.equal(r1.shouldContinue, false);
    assert.ok(r1.state.ambiguity <= 0.2);

    const status = readGrillStatus(dir, "demo-1");
    assert.equal(status.counts.decisions, 1);
    assert.equal(status.counts.nonGoals, 1);

    const exported = exportGrillSpec(dir, { id: "demo-1" });
    const md = readFileSync(exported.path, "utf8");
    assert.match(md, /Grill 스펙: 문맥 검색 정확도 개선/);
    assert.match(md, /기존 FTS5 유지/);
    assert.match(md, /외부 벡터 DB 도입 제외/);
    assert.match(md, /YAGNI/);

    const finished = finishGrill(dir, { id: "demo-1", status: "completed" });
    assert.equal(finished.state.status, "completed");
    assert.equal(listGrills(dir).length, 1);
  });
});

test("recordGrillRound: 연속 2회 저진전 시 stalled 서킷 브레이커가 동작한다", () => {
  withTempDir((dir) => {
    initGrill(dir, { goal: "모호한 목표", profile: "deep", id: "stall-1" });
    const r1 = recordGrillRound(dir, { scores: { goal: 0.2 }, note: "진전 없음 1" }, "stall-1");
    assert.equal(r1.state.status, "in_progress");
    assert.equal(r1.state.noProgressStreak, 1);
    const r2 = recordGrillRound(dir, { scores: { goal: 0.21 }, note: "진전 없음 2" }, "stall-1");
    assert.equal(r2.state.status, "stalled");
    assert.equal(r2.shouldContinue, false);
  });
});

test("filterQuestions: association 같은 영문 단어 안의 sso 부분문자열을 오탐하지 않고, 합의된 키워드는 허용한다", () => {
  const state = {
    goal: "팀 워크스페이스 기능 설계",
    profile: "standard",
    askedQuestions: [],
    decisions: [{ topic: "인증", decision: "기존 SSO 연동 유지", evidence: "docs/auth.md" }],
  };
  const result = filterQuestions(state, [
    {
      dimension: "edge_cases",
      question: "user association 레코드가 고아 상태가 되면 자동 삭제할까요?",
      evidence: "src/db/schema.sql:42",
      groundedBy: "file",
      recommended: "cascade 대신 soft unlink",
      impact: "high",
      door: "one_way",
    },
    {
      dimension: "constraints",
      question: "기존 SSO 토큰 만료 시 재인증 화면으로 즉시 리다이렉트할까요?",
      evidence: "src/auth.mjs:18",
      groundedBy: "file",
      recommended: "리다이렉트",
      impact: "medium",
      door: "two_way",
    },
  ]);
  assert.equal(result.accepted.length, 2);
  assert.equal(result.rejected.length, 0);
});

test("buildGrillContext & recordGrillRound: 긴 텍스트를 .bm/recovery로 압축 저장하고 추정 토큰 절감량을 계산한다", () => {
  withTempDir((dir) => {
    initGrill(dir, { goal: "대규모 로그 파서 리팩토링", profile: "standard", id: "ctx-1" });
    const longNote = "배경 설명 ".repeat(120);
    const longDecision = "기존 스트림 인터페이스를 유지하고 메모리 버퍼 상한을 1MB로 고정한다. ".repeat(15);

    const r1 = recordGrillRound(dir, {
      scores: { goal: 0.7, constraints: 0.5, success_criteria: 0.4, edge_cases: 0.3, non_goals: 0.5 },
      questions: ["기존 스트림 인터페이스를 유지할까요?", "버퍼 상한을 얼마로 둘까요?"],
      decisions: [{ topic: "버퍼", decision: longDecision, evidence: "src/parser.mjs:10" }],
      nonGoals: ["외부 큐 브로커 도입 제외"],
      openRisks: ["멀티라인 스택트레이스 잘림 여부 확인 필요"],
      note: longNote,
    }, "ctx-1");

    const refs = r1.state.history[0].recoveryRefs || [];
    assert.ok(refs.length >= 1, "긴 입력의 원문이 .bm/recovery에 저장되어야 한다");
    assert.equal(recover(refs[0], dir), longDecision.trim());

    const ctx = buildGrillContext(dir, { id: "ctx-1" });
    assert.match(ctx.compactText, /\[BM Grill Compact\]/);
    assert.match(ctx.compactText, /대규모 로그 파서 리팩토링/);
    assert.ok(ctx.metrics.savedBytes > 0, "압축 후 bytes가 줄어야 한다");
    assert.ok(ctx.metrics.savedEstimatedTokens > 0, "추정 절감 토큰이 양수여야 한다");
    assert.ok(ctx.metrics.byteReduction > 0.3, "압축률이 30% 이상이어야 한다");
    assert.ok(ctx.recoveryRef?.startsWith("sha256:"));

    const fullExp = exportGrillSpec(dir, { id: "ctx-1" });
    const compactExp = exportGrillSpec(dir, { id: "ctx-1", compact: true });
    assert.ok(compactExp.bytes < fullExp.bytes, "compact export가 full export보다 작아야 한다");
    assert.ok(compactExp.savedBytes > 0);
  });
});

test("보안: exportGrillSpec는 프로젝트 외부 경로를 거부하고, record/export 시 비밀값을 마스킹한다", () => {
  withTempDir((dir) => {
    initGrill(dir, { goal: "보안 점검 테스트", profile: "quick", id: "sec-1" });
    const fakeKey = "sk-proj1234567890abcdef1234567890";
    const r1 = recordGrillRound(dir, {
      scores: { goal: 0.9, constraints: 0.9, success_criteria: 0.9, edge_cases: 0.9, non_goals: 0.9 },
      decisions: [{ topic: "키", decision: `API_KEY=${fakeKey} 로 호출하지 않는다`, evidence: "docs/env.md" }],
      note: "비밀값 마스킹 확인",
    }, "sec-1");
    assert.ok(!r1.state.decisions[0].decision.includes(fakeKey));
    assert.match(r1.state.decisions[0].decision, /\[REDACTED\]/);

    const exported = exportGrillSpec(dir, { id: "sec-1" });
    const md = readFileSync(exported.path, "utf8");
    assert.ok(!md.includes(fakeKey));
    assert.match(md, /\[REDACTED\]/);

    assert.throws(() => exportGrillSpec(dir, { id: "sec-1", out: "../outside-escape.md" }), /프로젝트 내부/);
  });
});

test("CLI smoke: bm grill init/filter/record/status/export", () => {
  withTempDir((dir) => {
    const run = (args, stdin = undefined) => execFileSync(process.execPath, [CLI_PATH, ...args], {
      cwd: dir,
      input: stdin,
      encoding: "utf8",
    });

    const initOut = JSON.parse(run(["grill", "init", "--goal", "CLI 스모크 테스트", "--profile", "quick", "--id", "cli-1"]));
    assert.equal(initOut.state.id, "cli-1");

    const filterInput = JSON.stringify([
      {
        dimension: "goal",
        question: "빈 입력 시 exit code 1을 반환하는 동작을 유지할까요?",
        evidence: "src/cli.mjs 에러 처리",
        groundedBy: "file",
        recommended: "유지",
        impact: "high",
        door: "one_way",
      },
      {
        dimension: "constraints",
        question: "블록체인 기반 감사 로그를 연동할까요?",
        evidence: "로컬 파일 저장소",
        groundedBy: "file",
        recommended: "불필요",
        impact: "high",
        door: "one_way",
      },
    ]);
    const filterPath = join(dir, "filter.json");
    writeFileSync(filterPath, filterInput, "utf8");
    const filterOut = JSON.parse(run(["grill", "filter", "--input", filterPath, "--id", "cli-1"]));
    assert.equal(filterOut.accepted.length, 1);
    assert.equal(filterOut.rejected[0].reason, "speculative_overengineering");

    const statusOut = JSON.parse(run(["grill", "status", "--id", "cli-1"]));
    assert.equal(statusOut.status, "in_progress");

    const exportOut = JSON.parse(run(["grill", "export", "--id", "cli-1"]));
    assert.ok(readFileSync(exportOut.path, "utf8").includes("CLI 스모크 테스트"));
  });
});
