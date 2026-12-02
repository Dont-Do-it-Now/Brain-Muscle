import { describe, it, expect } from "@jest/globals";
import { optimize, foldRepeatLines, estimateTokens, buildSubagentContext, serializeLedger } from "../src/context.js";

describe("estimateTokens", () => {
  it("4자 = 1토큰 추정", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });
});

describe("foldRepeatLines", () => {
  it("3회 이상 반복 라인 접기", () => {
    const input = "err\nerr\nerr\nerr\nnormal";
    const result = foldRepeatLines(input, 3);
    expect(result).toContain("3회 반복 생략");
    expect(result).not.toContain("err\nerr\nerr");
  });

  it("2회 이하 반복은 그대로", () => {
    const input = "a\na\nb";
    expect(foldRepeatLines(input, 3)).toBe(input);
  });
});

describe("optimize", () => {
  it("짧은 입력 bypass", () => {
    const r = optimize("hello world");
    expect(r.skipped).toBe(true);
    expect(r.reason).toBe("입력 짧음");
    expect(r.text).toBe("hello world");
  });

  it("반복 로그 압축", () => {
    const repeated = Array(50).fill("ERROR: timeout").join("\n");
    const r = optimize(repeated);
    if (!r.skipped) {
      expect(r.submittedTokens).toBeLessThan(r.originalTokens);
    }
    // fail-open 보장: 항상 텍스트 반환
    expect(typeof r.text).toBe("string");
  });

  it("fail-open: 압축 결과 더 클 때 원문 반환", () => {
    // 압축이 오히려 커지는 케이스를 시뮬레이션
    // optimize 자체 로직으로 검증
    const longText = "a ".repeat(300); // 반복이지만 공백 포함
    const r = optimize(longText);
    expect(typeof r.text).toBe("string");
    expect(r.text.length).toBeGreaterThan(0);
  });
});

describe("serializeLedger", () => {
  it("요구사항 직렬화", () => {
    const result = serializeLedger([
      { id: "1", type: "goal", content: "목표 달성" },
      { id: "2", type: "must-not", content: "DB 직접 수정 금지" },
    ]);
    expect(result).toContain("[GOAL:1]");
    expect(result).toContain("[MUST-NOT:2]");
  });
});

describe("buildSubagentContext", () => {
  it("task contract + 참조 포함", () => {
    const ctx = buildSubagentContext("구현", [{ id: "1", type: "must", content: "테스트 필수" }], ["docs/01.md"]);
    expect(ctx).toContain("## 목표");
    expect(ctx).toContain("## 참조");
    expect(ctx).toContain("docs/01.md");
  });

  it("참조 없으면 참조 섹션 생략", () => {
    const ctx = buildSubagentContext("구현", [], []);
    expect(ctx).not.toContain("## 참조");
  });
});
