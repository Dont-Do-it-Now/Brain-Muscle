import { describe, it, expect } from "@jest/globals";
import { getPolicy, isModelAllowed, parseMode, simpleModeToPolicy } from "../src/policy.js";

const MODELS = {
  haiku: "synthetic-haiku-model",
  sonnet: "synthetic-sonnet-model",
  opus: "synthetic-opus-model",
} as const;

describe("getPolicy", () => {
  it("모드 1 — Haiku 허용, Opus 금지", () => {
    expect(isModelAllowed(1, MODELS.haiku)).toBe(true);
    expect(isModelAllowed(1, MODELS.opus)).toBe(false);
  });

  it("모드 2 — Opus 금지", () => {
    expect(isModelAllowed(2, MODELS.opus)).toBe(false);
  });

  it("모드 3 — Haiku/Sonnet/Opus 모두 허용", () => {
    expect(isModelAllowed(3, MODELS.haiku)).toBe(true);
    expect(isModelAllowed(3, MODELS.sonnet)).toBe(true);
    expect(isModelAllowed(3, MODELS.opus)).toBe(true);
  });
});

describe("isModelAllowed", () => {
  it("모드 2에서 Opus 차단", () => {
    expect(isModelAllowed(2, MODELS.opus)).toBe(false);
  });

  it("모드 3에서 Sonnet 허용", () => {
    expect(isModelAllowed(3, MODELS.sonnet)).toBe(true);
  });

  it("모드 1에서 unknown 모델 차단", () => {
    expect(isModelAllowed(1, "unknown-model-xyz")).toBe(false);
  });
});

describe("parseMode", () => {
  it("유효 범위 1–5 파싱", () => {
    expect(parseMode("1")).toBe(1);
    expect(parseMode("5")).toBe(5);
  });

  it("범위 밖 → null", () => {
    expect(parseMode("0")).toBeNull();
    expect(parseMode("6")).toBeNull();
    expect(parseMode("abc")).toBeNull();
  });
});

describe("simpleModeToPolicy", () => {
  it("3단계 → 2/3/4 매핑", () => {
    expect(simpleModeToPolicy("low")).toBe(2);
    expect(simpleModeToPolicy("balanced")).toBe(3);
    expect(simpleModeToPolicy("high")).toBe(4);
  });
});
